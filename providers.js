import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { creationSpecOf } from './specs.js'
import { annotationText, makePriceCard } from './pricing.js'
import { MAIYI_VIDEO_MODELS, MAIYI_VIDEO_IDS } from './maiyi-video-models.js'
export { MAIYI_VIDEO_MODELS, MAIYI_VIDEO_IDS }

// Provider adapters own the provider-specific contract. Senjix keeps its existing
// tool bridge; adapters here call a vendor's documented HTTP API directly and return
// the same normalized creation/status/download shapes to the Creation Center.
export const MAIYI_ORIGIN = 'https://api.maiyiapi.com'
export const MAIYI_API_BASE = `${MAIYI_ORIGIN}/v1`
export const MAIYI_DOC_URL = 'https://api.maiyiapi.com/docs?model=doubao-seedance-2-5&endpoint=video'
export const MAIYI_PORTAL_MODELS_URL = `${MAIYI_ORIGIN}/api/maiyi/portal/models`
export const MAIYI_MODEL_ID = 'doubao-seedance-2-5'
export const MAIYI_REFERENCE_LIMITS = Object.freeze({
  image: Object.freeze({ maxBytes: 10 * 1024 * 1024, mimes: Object.freeze(['image/png', 'image/jpeg']) }),
  video: Object.freeze({ maxBytes: 200 * 1024 * 1024, mimes: Object.freeze(['video/mp4', 'video/quicktime']) }),
  audio: Object.freeze({ maxBytes: 20 * 1024 * 1024, mimes: Object.freeze(['audio/mpeg', 'audio/wav']) }),
})

// 全部 14 个官方 published 视频型号均由公开官方资料
// https://api.maiyiapi.com/api/maiyi/portal/models 与各型号 docs 页面核对后
// 规范化到 maiyi-video-models.js。documented 的 durations 只是表单快捷选项；
// 官方页面实际校验按 duration_min..duration_max 整秒，故不收缩为枚举。
export const API_VERIFICATION = Object.freeze(MAIYI_VIDEO_IDS.map(id => Object.freeze({
  provider: 'maiyi', kind: 'video', id, source: MAIYI_VIDEO_MODELS[id].docsUrl, checkedAt: '2026-12-27',
})))

const OUTPUT_FIELDS = ['duration', 'ratio', 'resolution', 'generate_audio', 'watermark']
const KNOWN_OPTIONS = new Set([
  'prompt', 'duration', 'seconds', 'resolution', 'ratio', 'generate_audio', 'audio', 'watermark',
  'images', 'videos', 'audios', 'start_image_url', 'end_image_url',
  // Native MaiYi aliases. They are accepted only as aliases and never sent alongside
  // the canonical fields.
  'reference_images', 'reference_videos', 'reference_audios', 'first_frame', 'last_frame',
])

function getConfigValue(config, key) {
  const value = config?.[key]
  return typeof value?.get === 'function' ? value.get() : value
}

function noUndefined(object) {
  return Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined))
}

function normalizeError(error) {
  if (!error) return undefined
  if (typeof error === 'string') return { message: error }
  if (typeof error === 'object') {
    const allowed = {}
    for (const key of ['code', 'message', 'type', 'param', 'hint_code']) {
      if (typeof error[key] === 'string' && error[key]) allowed[key] = error[key]
    }
    return Object.keys(allowed).length ? allowed : { message: JSON.stringify(error).slice(0, 2000) }
  }
  return { message: String(error) }
}

function requestIdFrom(response, body) {
  return response?.headers?.get?.('x-oneapi-request-id')
    || body?.meta?.request_id || body?.request_id || body?.requestId || ''
}

function errorFromResponse(response, body, text) {
  const message = body?.error?.message || body?.message || body?.error || (text || '').slice(0, 500) || response.statusText
  const error = new Error(`HTTP ${response.status}: ${typeof message === 'string' ? message : JSON.stringify(message)}`)
  error.httpStatus = response.status
  error.providerCode = String(body?.error?.code || body?.code || '')
  error.requestId = requestIdFrom(response, body)
  error.responseBody = body
  return error
}

async function requestJson(url, { method = 'GET', headers = {}, body, signal, timeoutMs = 30000, maxBytes = 12 * 1024 * 1024 } = {}) {
  const timeout = AbortSignal.timeout(timeoutMs)
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout
  const response = await fetch(url, {
    method,
    headers,
    body,
    signal: requestSignal,
    redirect: 'error',
    cache: 'no-store',
  })
  const text = await response.text()
  if (Buffer.byteLength(text, 'utf8') > maxBytes) throw new Error('supplier response exceeds size limit')
  let parsed = null
  try { parsed = JSON.parse(text) } catch {}
  if (!response.ok) throw errorFromResponse(response, parsed, text)
  if (!parsed || typeof parsed !== 'object') {
    const error = new Error('供应商返回了无法解析的 JSON。')
    error.code = 'INVALID_JSON'
    error.requestId = requestIdFrom(response, null)
    throw error
  }
  return { body: parsed, response }
}

// The official docs data endpoint is a public, read-only GET. Network/TLS resets
// before any request reaches its application are transient here; a small bounded
// retry is safe. Never extend this to upload or creation requests: those may
// change provider state or cause a second charge.
const READ_RETRY_DELAYS = [300, 800, 1500]
function isRetryableReadFailure(error) {
  if (!error) return false
  if (error.httpStatus !== undefined) return [408, 425, 429, 500, 502, 503, 504].includes(error.httpStatus)
  if (error.code === 'INVALID_JSON' || error.name === 'TimeoutError') return true
  const code = error.cause?.code || error.code
  return error.name === 'TypeError' && /fetch failed/i.test(error.message)
    || ['ECONNRESET', 'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'EPIPE',
      'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT'].includes(code)
}
// A failed TCP/TLS handshake happens before any HTTP request bytes exist. Only
// these pre-send failures are safe to retry for a paid POST: the provider cannot
// have received the request, so a new connection cannot create a duplicate task.
// Timeouts after a connection exists, resets after TLS, and any HTTP response are
// deliberately excluded and handled as an uncertain submission instead.
const CREATE_CONNECT_RETRY_DELAYS = [300, 800, 1500]
const SAFE_UNSENT_CODES = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT'])
function transportFailure(error) {
  const causes = Array.isArray(error?.cause?.errors) && error.cause.errors.length ? error.cause.errors : [error?.cause]
  const parts = causes.filter(Boolean).map(cause => {
    const code = cause?.code || error?.code || ''
    const message = cause?.message || ''
    return [code, message].filter(Boolean).join(': ')
  }).filter(Boolean)
  const causeCode = causes.find(cause => typeof cause?.code === 'string')?.code || error?.code || ''
  return { code: String(causeCode || ''), message: parts.join('; ') || error?.message || '未知网络错误' }
}
function isDefinitelyUnsent(error) {
  if (!error || error.httpStatus !== undefined || error.name === 'AbortError' || error.name === 'TimeoutError') return false
  const causes = Array.isArray(error.cause?.errors) && error.cause.errors.length ? error.cause.errors : [error.cause]
  if (!causes.length || causes.some(cause => !cause)) return false
  return causes.every(cause => {
    const code = cause?.code
    if (SAFE_UNSENT_CODES.has(code)) return true
    return code === 'ECONNRESET'
      && /before (?:the )?(?:secure )?TLS (?:connection|handshake) (?:was|is) established|TLS handshake/i.test(String(cause?.message || ''))
  })
}
function waitForReadRetry(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason || new DOMException('The operation was aborted', 'AbortError'))
    const onAbort = () => { clearTimeout(timer); reject(signal.reason || new DOMException('The operation was aborted', 'AbortError')) }
    const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve() }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}
function quoteSourceFailure(error, attempts) {
  const detail = [error?.message, error?.cause?.code || error?.cause?.message].filter(Boolean).join(' / ')
  const failure = new Error(`麦亿官方报价资料暂时无法读取（只读尝试 ${attempts} 次）：${detail || '未知网络错误'}。未提交生成，也未扣费。`)
  failure.code = 'MAIYI_QUOTE_SOURCE_UNAVAILABLE'
  failure.attempts = attempts
  failure.cause = error
  return failure
}

function providerOrigin(provider) {
  const raw = typeof provider?.apiURL === 'string' && provider.apiURL.trim() ? provider.apiURL.trim() : MAIYI_ORIGIN
  let parsed
  try { parsed = new URL(raw) } catch { throw new Error('麦亿 provider 的 apiURL 无效。') }
  const allowedBase = parsed.href.replace(/\/+$/, '')
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash
    || parsed.hostname !== 'api.maiyiapi.com' || allowedBase !== MAIYI_API_BASE) {
    throw new Error('麦亿 provider 的 apiURL 必须填写官方文档给出的 SDK Base URL：https://api.maiyiapi.com/v1（不能只填主机名）。')
  }
  return MAIYI_ORIGIN
}

async function resolveMaiyiKey(ctx, provider, signal) {
  const name = typeof provider?.apiKeyRef === 'string' && provider.apiKeyRef.trim() ? provider.apiKeyRef.trim() : 'MAIYI_API_KEY'
  let hit
  try { hit = await ctx.credentials.resolve(credentialRef(name)) } catch { throw new Error('麦亿 API 凭据不可用。') }
  const value = hit?.value?.trim()
  if (!value || /[^\x21-\x7e]/.test(value)) throw new Error('麦亿 API 凭据未配置或格式无效。')
  signal?.throwIfAborted?.()
  return value
}

async function authHeaders(ctx, provider, signal) {
  const key = await resolveMaiyiKey(ctx, provider, signal)
  return { Authorization: `Bearer ${key}` }
}

async function readPortal(signal) {
  const attemptsAllowed = READ_RETRY_DELAYS.length + 1
  let lastError
  for (let attempt = 1; attempt <= attemptsAllowed; attempt += 1) {
    signal?.throwIfAborted?.()
    try {
      const { body } = await requestJson(MAIYI_PORTAL_MODELS_URL, { signal, timeoutMs: 20000, maxBytes: 8 * 1024 * 1024 })
      const items = body?.data?.items
      if (!Array.isArray(items) || !items.length) throw new Error('麦亿官方文档模型目录为空或格式无效。')
      return items
    } catch (error) {
      lastError = error
      if (signal?.aborted || !isRetryableReadFailure(error)) throw error
      if (attempt < attemptsAllowed) await waitForReadRetry(READ_RETRY_DELAYS[attempt - 1], signal)
    }
  }
  throw quoteSourceFailure(lastError, attemptsAllowed)
}

function portalTier(item) {
  const tiers = Array.isArray(item?.tier_prices) ? item.tier_prices : []
  return tiers.find(tier => tier?.is_default === true)
    || tiers.find(tier => tier?.tier_code === 'enterprise')
    || tiers[0]
    || null
}

function publicPriceText(item) {
  const tier = portalTier(item)
  const allowed = new Set((MAIYI_VIDEO_MODELS[item?.model_name]?.resolutions || []).map(value => value.toUpperCase()))
  const priced = maiyiPricedSpecs(item, allowed).map(entry => Number(entry.price_cny))
  const price = priced.length ? Math.min(...priced) : Number(item?.model_price)
  const unit = String(item?.billing_unit || '').replace(/^元\//, '')
  const discount = tier?.discount_label ? `（${tier.discount_label}）` : ''
  if (Number.isFinite(price) && unit) return `¥${price}/${unit}${priced.length ? '起' : ''}${discount}`
  if (tier?.billing_unit || unit) return `按${String(tier?.billing_unit || item?.billing_unit || '').replace(/^元\//, '').replace(/^按/, '')}计价`
  return ''
}

function maiyiPricedSpecs(item, allowed) {
  const tier = portalTier(item)
  return (Array.isArray(tier?.spec_prices) ? tier.spec_prices : [])
    .filter(entry => {
      const resolution = String(entry?.spec || '').toUpperCase().split('_')[0]
      return (!allowed || !allowed.size || allowed.has(resolution)) && Number.isFinite(Number(entry?.price_cny)) && Number(entry.price_cny) > 0
    })
}

function maiyiSpecLabel(raw) {
  const input = annotationText(String(raw || ''), 96)
  const match = /^([^_]+)(?:_(.+))?$/.exec(input)
  if (!match) return input
  const resolution = match[1].toUpperCase()
  const reference = match[2] === 'with_video' ? '含参考视频' : match[2] === 'no_video' ? '无参考视频' : match[2] || ''
  return [resolution, reference].filter(Boolean).join(' · ')
}

/** Normalize the public portal's selected tier into the same display shape used by every adapter. */
export function publicPriceCard(item) {
  const summary = publicPriceText(item)
  if (!summary) return {}
  const tier = portalTier(item)
  const allowed = new Set((MAIYI_VIDEO_MODELS[item?.model_name]?.resolutions || []).map(value => value.toUpperCase()))
  const details = maiyiPricedSpecs(item, allowed).map(entry => {
    const unit = String(entry?.unit || item?.billing_unit || '').replace(/^元\//, '').trim()
    return { label: maiyiSpecLabel(entry?.spec), value: `¥${Number(entry.price_cny)}${unit ? `/${unit}` : ''}` }
  })
  if (!details.length) {
    const price = Number(item?.model_price)
    const unit = String(item?.billing_unit || tier?.billing_unit || '').replace(/^元\//, '').trim()
    if (Number.isFinite(price) && price >= 0 && unit) details.push({ label: tier?.discount_label ? `默认档 · ${tier.discount_label}` : '默认档', value: `¥${price}/${unit}` })
  }
  const notes = [annotationText(item?.official_price_desc, 8192)].filter(Boolean)
  return makePriceCard({ summary, kind: details.length ? 'from' : 'listed', details, notes })
}

function sniffMaiyiMime(bytes) {
  if (!Buffer.isBuffer(bytes)) return ''
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WAVE') return 'audio/wav'
  if (bytes.length >= 12 && bytes.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = bytes.subarray(8, 12).toString('ascii')
    if (brand === 'qt  ') return 'video/quicktime'
    if (brand.startsWith('M4A')) return 'audio/mp4'
    return 'video/mp4'
  }
  if (bytes.length >= 3 && bytes.subarray(0, 3).toString('ascii') === 'ID3') return 'audio/mpeg'
  if (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) return 'audio/mpeg'
  return ''
}

function dataUrlByteLength(value) {
  const comma = typeof value === 'string' ? value.indexOf(',') : -1
  if (comma < 0) return NaN
  const raw = value.slice(comma + 1).replace(/\s+/g, '')
  if (!raw || !/^[A-Za-z0-9+/]*={0,2}$/.test(raw)) return NaN
  const padding = raw.endsWith('==') ? 2 : raw.endsWith('=') ? 1 : 0
  return Math.floor(raw.length * 3 / 4) - padding
}

function classifyMaiyiReference(value, kind) {
  if (typeof value !== 'string') return { invalid: true }
  const text = value.trim()
  if (!text) return { invalid: true }
  if (/^https?:\/\//i.test(text)) {
    if (text.length > 4096) return { invalid: true }
    try {
      const url = new URL(text)
      return url.hostname && ['http:', 'https:'].includes(url.protocol) ? { form: 'url', value: text } : { invalid: true }
    } catch { return { invalid: true } }
  }
  if (/^data:/i.test(text)) {
    const prefix = new RegExp(`^data:${kind}\\/[A-Za-z0-9.+-]+;base64,`, 'i')
    return prefix.test(text) && Number.isFinite(dataUrlByteLength(text)) ? { form: 'data', value: text } : { invalid: true }
  }
  if (/^file_[A-Za-z0-9_-]+$/.test(text) || /^asset:\/\/\S+$/i.test(text)) return { form: 'uploaded', value: text }
  if (text.length <= 1024 && path.isAbsolute(text) && !/[\0\r\n]/.test(text)) return { form: 'local', value: text }
  return { invalid: true }
}

const REFERENCE_POLICY = {
  images: { kind: 'image' },
  videos: { kind: 'video' },
  audios: { kind: 'audio' },
  start_image_url: { kind: 'image', single: true },
  end_image_url: { kind: 'image', single: true },
}

function validMaiyiReferenceSize(value, kind) {
  const maxBytes = MAIYI_REFERENCE_LIMITS[kind].maxBytes
  if (value.startsWith('data:')) {
    const bytes = dataUrlByteLength(value)
    return bytes > 0 && bytes <= maxBytes
  }
  return true
}

const MAIYI_MIME_EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'audio/mpeg': 'mp3', 'audio/wav': 'wav' }

async function uploadMaiyiReference(ctx, provider, origin, kind, buffer, mime, signal) {
  const key = await resolveMaiyiKey(ctx, provider, signal)
  const form = new FormData()
  form.append('purpose', 'reference')
  form.append('media_type', kind)
  form.append('file', new Blob([buffer], { type: mime }), `reference.${MAIYI_MIME_EXT[mime] || 'bin'}`)
  const timeout = AbortSignal.timeout(300000)
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout
  let response
  try {
    response = await fetch(`${origin}/v1/files`, { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form, redirect: 'error', cache: 'no-store', signal: requestSignal })
  } catch (error) {
    if (signal?.aborted) throw signal.reason ?? error
    throw new Error(`麦亿参考素材上传失败：${String(error?.message || error)}。未提交生成。`)
  }
  const text = await response.text()
  let body = null
  try { body = JSON.parse(text) } catch {}
  if (!response.ok) {
    const error = errorFromResponse(response, body, text)
    error.message = `麦亿参考素材上传失败：${error.message}。未提交生成。`
    throw error
  }
  const data = body?.data && typeof body.data === 'object' ? body.data : body
  const id = typeof data?.id === 'string' ? data.id : ''
  if (!id || !/^(?:file_|asset:\/\/)[A-Za-z0-9_.:-]+$/.test(id)) throw new Error('麦亿参考素材上传未返回可用的素材 ID。未提交生成。')
  const state = String(data?.status || '').toLowerCase()
  if (state && state !== 'processed') throw new Error(`麦亿参考素材尚未 processed（当前 ${state}）。未提交生成。`)
  return id
}

async function materializeMaiyiMedia(ctx, provider, def, args, signal) {
  const origin = providerOrigin(provider)
  const prepared = { ...args }
  for (const [field, policy] of Object.entries(REFERENCE_POLICY)) {
    const single = Boolean(policy.single)
    const values = single ? (args[field] === undefined ? [] : [args[field]]) : (Array.isArray(args[field]) ? args[field] : [])
    if (!values.length) continue
    const out = []
    for (const value of values) {
      const ref = classifyMaiyiReference(value, policy.kind)
      if (ref.invalid) throw new Error(`${field} 参考素材格式不受麦亿支持：每项必须是 http(s) URL、Base64 Data URL、本机绝对文件路径或已上传的 file_/asset:// 素材 ID。未提交生成。`)
      if (ref.form === 'url' || ref.form === 'uploaded') { out.push(ref.value); continue }
      let buffer, mime, declared
      if (ref.form === 'data') {
        declared = /^data:([^;,]+);base64,/i.exec(ref.value)?.[1]?.toLowerCase() || ''
        const raw = ref.value.slice(ref.value.indexOf(',') + 1).replace(/\s+/g, '')
        buffer = Buffer.from(raw, 'base64')
        mime = sniffMaiyiMime(buffer)
      } else {
        let stat
        try { stat = await fs.stat(ref.value) } catch { throw new Error(`${field} 本机参考文件不存在或不可读：${ref.value}。未提交生成。`) }
        if (!stat.isFile()) throw new Error(`${field} 本机参考路径不是文件：${ref.value}。未提交生成。`)
        if (stat.size <= 0) throw new Error(`${field} 本机参考文件为空：${ref.value}。未提交生成。`)
        if (stat.size > MAIYI_REFERENCE_LIMITS[policy.kind].maxBytes) throw new Error(`${field} 本机参考文件超过麦亿的 ${MAIYI_REFERENCE_LIMITS[policy.kind].maxBytes / 1024 / 1024} MB 上限。未提交生成。`)
        buffer = await fs.readFile(ref.value)
        mime = sniffMaiyiMime(buffer)
      }
      const limit = MAIYI_REFERENCE_LIMITS[policy.kind]
      if (!buffer.length) throw new Error(`${field} 参考素材内容为空。未提交生成。`)
      if (buffer.length > limit.maxBytes) throw new Error(`${field} 参考素材超过麦亿的 ${limit.maxBytes / 1024 / 1024} MB 上限。未提交生成。`)
      if (!mime) throw new Error(`${field} 参考素材无法识别为麦亿支持的文件格式。未提交生成。`)
      if (!limit.mimes.includes(mime)) throw new Error(`${field} 的 ${mime} 格式不在麦亿文档允许范围（${limit.mimes.join(' / ')}）内。未提交生成。`)
      if (ref.form === 'data' && declared && declared !== mime) throw new Error(`${field} 的 Data URL 声明类型 ${declared} 与实际内容 ${mime} 不一致。未提交生成。`)
      if (!validMaiyiReferenceSize(ref.value, policy.kind)) throw new Error(`${field} 的 Base64 参考素材超过麦亿尺寸上限。未提交生成。`)
      out.push(await uploadMaiyiReference(ctx, provider, origin, policy.kind, buffer, mime, signal))
    }
    if (single) prepared[field] = out[0]
    else prepared[field] = out
  }
  return prepared
}

const maiyiAdapter = {
  id: 'maiyi',
  label: '麦亿 API',
  origin: MAIYI_ORIGIN,
  kinds: ['video'],
  models: MAIYI_VIDEO_MODELS,

  acceptsProvider(provider) {
    try { providerOrigin(provider); return true } catch { return false }
  },

  supports(kind, model) {
    return kind === 'video' && Object.hasOwn(MAIYI_VIDEO_MODELS, model)
  },

  async discover(ctx, config, request, signal) {
    const provider = getConfigValue(config, 'providers')?.[request.provider]
    if (!provider || !this.acceptsProvider(provider)) throw new Error('麦亿 provider 未配置或地址未核对。')
    const items = await readPortal(signal)
    const rows = []
    for (const item of items) {
      const id = item?.model_name
      const kind = item?.category
      if (typeof id !== 'string' || !id || !['image', 'video', 'audio'].includes(kind) || item?.catalog_status !== 'published') continue
      const verified = this.supports(kind, id) && MAIYI_VIDEO_MODELS[id]?.docsUrl
      const display = String(item.display_name || id).replace(/[\u0000-\u001f\u007f]/g, ' ').trim() || id
      const price = publicPriceText(item)
      rows.push({
        id,
        name: `${kind} · ${display}${price ? `\n[${price}]` : ''}${verified ? '' : '\ncatalog-only'}`,
        priceText: price,
        priceSource: price ? MAIYI_PORTAL_MODELS_URL : '',
        priceCard: publicPriceCard(item),
        description: annotationText(item?.description),
        verification: verified ? 'verified' : 'unverified',
        verificationSource: verified ? MAIYI_VIDEO_MODELS[id].docsUrl : '',
      })
    }
    if (!rows.length) throw new Error('empty_catalog')
    return rows
  },

  resolveSpec(config, project, provider, kind, model, options) {
    const def = this.supports(kind, model) ? MAIYI_VIDEO_MODELS[model] : null
    if (!def) return { args: { ...options }, errors: { model: '该麦亿型号尚未接入生成协议' }, spec: {}, inherited: false, sourceTaskId: '', specUpdatedAt: 0 }
    const lastSpecs = getConfigValue(config, 'lastSpecs') || {}
    const candidates = Object.values(lastSpecs).filter(s => s.project === project && s.provider === provider && s.kind === kind)
    const previous = candidates.sort((a, b) => b.updatedAt - a.updatedAt)[0]
    const inherited = creationSpecOf(previous?.spec, 'video')
    const explicit = { ...options }
    const errors = {}
    for (const key of Object.keys(explicit)) if (explicit[key] === undefined) delete explicit[key]
    for (const field of OUTPUT_FIELDS) if (Object.hasOwn(explicit, field) && explicit[field] === null) {
      delete explicit[field]
      delete inherited[field]
    }
    for (const key of ['prompt', 'images', 'videos', 'audios', 'start_image_url', 'end_image_url']) {
      if (Object.hasOwn(explicit, key) && explicit[key] === null) delete explicit[key]
    }
    if (Object.hasOwn(explicit, 'seconds')) {
      if (Object.hasOwn(explicit, 'duration') && explicit.seconds !== explicit.duration) errors.duration = 'seconds 与 duration 不一致'
      if (explicit.seconds !== null) explicit.duration = explicit.seconds
      delete explicit.seconds
    }
    if (Object.hasOwn(explicit, 'audio')) {
      if (Object.hasOwn(explicit, 'generate_audio') && explicit.audio !== explicit.generate_audio) errors.generate_audio = 'audio 与 generate_audio 不一致'
      if (explicit.audio !== null) explicit.generate_audio = explicit.audio
      delete explicit.audio
    }
    for (const [native, canonical] of [['reference_images', 'images'], ['reference_videos', 'videos'], ['reference_audios', 'audios'], ['first_frame', 'start_image_url'], ['last_frame', 'end_image_url']]) {
      if (!Object.hasOwn(explicit, native)) continue
      if (explicit[native] !== null) {
        if (Object.hasOwn(explicit, canonical) && JSON.stringify(explicit[canonical]) !== JSON.stringify(explicit[native])) errors[canonical] = `${canonical} 与 ${native} 不一致`
        else explicit[canonical] = explicit[native]
      }
      delete explicit[native]
    }
    for (const key of Object.keys(explicit)) if (!KNOWN_OPTIONS.has(key)) errors[key] = '该麦亿型号不支持此参数或尚无官方核对依据'
    const defaults = {
      duration: def.defaultDuration, resolution: def.defaultResolution, ratio: def.defaultRatio, generate_audio: false,
    }
    const args = { ...defaults, ...inherited, ...explicit }
    const hasFrames = args.start_image_url !== undefined || args.end_image_url !== undefined
    if (def.frameRatioRule === 'adaptive' && hasFrames && !Object.hasOwn(explicit, 'ratio')) args.ratio = 'adaptive'
    if (typeof args.resolution === 'string') args.resolution = def.resolutions.find(r => r.toLowerCase() === args.resolution.toLowerCase()) || args.resolution
    if (!Number.isInteger(args.duration) || args.duration < def.minDuration || args.duration > def.maxDuration) errors.duration = `${def.minDuration}–${def.maxDuration} 整秒`
    if (!def.resolutions.includes(args.resolution)) errors.resolution = def.resolutions.join(' / ')
    if (!def.ratios.includes(args.ratio)) errors.ratio = def.ratios.join(' / ')
    if (def.frameRatioRule === 'adaptive' && hasFrames && args.ratio !== 'adaptive') errors.ratio = '使用首帧或尾帧时必须为 adaptive'
    if (args.start_image_url !== undefined && !def.supportsFirstFrame) errors.start_image_url = '该型号不支持指定首帧'
    if (args.end_image_url !== undefined && !def.supportsLastFrame) errors.end_image_url = '该型号不支持指定尾帧'
    if (typeof args.generate_audio !== 'boolean') errors.generate_audio = '必须是布尔值'
    else if (args.generate_audio === true && !def.supportsGenerateAudio) errors.generate_audio = '该型号的官方输出未列出音频轨道支持'
    if (args.watermark !== undefined && typeof args.watermark !== 'boolean') errors.watermark = '必须是布尔值'
    // A quote must not require creative content: users need a price before writing
    // the final prompt. Creation-center still enforces a non-empty prompt before
    // any paid create call; resolveSpec merely rejects a malformed supplied value.
    if (args.prompt !== undefined && typeof args.prompt !== 'string') errors.prompt = 'prompt 必须是字符串'
    const referenceShape = '每项必须是 http(s) URL、Base64 Data URL、本机绝对文件路径或已上传的 file_/asset:// 素材 ID'
    let totalRefs = 0
    for (const [key, limit, mediaKind] of [['images', def.maxRefs.images, 'image'], ['videos', def.maxRefs.videos, 'video'], ['audios', def.maxRefs.audios, 'audio']]) {
      if (args[key] === undefined) continue
      const values = args[key]
      if (!Array.isArray(values)) errors[key] = '必须是字符串数组'
      else if (values.length > limit) errors[key] = `最多 ${limit} 个`
      else {
        let invalid = ''
        for (const item of values) {
          const ref = classifyMaiyiReference(item, mediaKind)
          if (ref.invalid) { invalid = referenceShape; break }
          if (!validMaiyiReferenceSize(ref.value, mediaKind)) { invalid = `单个 ${mediaKind === 'image' ? '图片' : mediaKind === 'video' ? '视频' : '音频'}不能超过 ${MAIYI_REFERENCE_LIMITS[mediaKind].maxBytes / 1024 / 1024} MB`; break }
        }
        if (invalid) errors[key] = invalid
        else totalRefs += values.length
      }
    }
    if (totalRefs > def.maxRefs.total) errors.media_total = `参考素材合计最多 ${def.maxRefs.total} 个`
    if (def.frameReferenceExclusive && hasFrames && totalRefs > 0) errors.media_mode = '该型号首尾帧模式与参考素材模式互斥，不能同时提供'
    for (const field of ['start_image_url', 'end_image_url']) {
      if (args[field] === undefined) continue
      const ref = classifyMaiyiReference(args[field], 'image')
      if (ref.invalid) errors[field] = referenceShape
      else if (!validMaiyiReferenceSize(ref.value, 'image')) errors[field] = `单个图片不能超过 ${MAIYI_REFERENCE_LIMITS.image.maxBytes / 1024 / 1024} MB`
    }
    const spec = creationSpecOf(args, 'video')
    const used = Object.keys(inherited).length > 0
    return { args, errors, spec, inherited: used, sourceTaskId: used ? previous.sourceTaskId : '', specUpdatedAt: used ? previous.updatedAt : 0 }
  },

  async quote(ctx, config, providerId, { model, args }, signal) {
    const provider = getConfigValue(config, 'providers')?.[providerId]
    providerOrigin(provider)
    const def = this.supports('video', model) ? MAIYI_VIDEO_MODELS[model] : null
    if (!def) throw new Error('该麦亿型号未核对官方文档，不能报价。')
    const items = await readPortal(signal)
    const item = items.find(entry => entry?.model_name === model)
    if (!item) throw new Error('麦亿官方文档当前未列出该模型。')
    const tier = portalTier(item)
    const res = String(args.resolution || def.defaultResolution).toUpperCase()
    const withReferenceVideo = Array.isArray(args.videos) && args.videos.length > 0
    const mode = String(item.billing_mode
      || (/token/i.test(String(item.billing_unit || '')) ? 'token' : /秒/.test(String(item.billing_unit || '')) ? 'per_sec' : '')).toLowerCase()
    const specs = Array.isArray(tier?.spec_prices) ? tier.spec_prices : []
    let priceSpec
    if (mode === 'token') {
      const variant = withReferenceVideo ? 'WITH_VIDEO' : 'NO_VIDEO'
      priceSpec = specs.find(entry => String(entry?.spec || '').toUpperCase() === `${res}_${variant}`)
    } else if (mode === 'per_sec') {
      priceSpec = specs.find(entry => String(entry?.spec || '').toUpperCase() === res)
    }
    let rate = Number(priceSpec?.price_cny)
    let basis = priceSpec ? 'tier-spec' : ''
    // A few per-second listings have a single documented flat model_price and
    // an empty spec_prices list (e.g. sd-2.0-mini in the default tier). Only
    // that explicit official base price is used as a fallback, never guessed.
    if (!Number.isFinite(rate) && mode === 'per_sec' && specs.length === 0) {
      rate = Number(item.model_price)
      basis = 'model-price'
    }
    if (!Number.isFinite(rate) || rate <= 0) {
      const error = new Error(`麦亿官方目录当前未给出 ${def.id} 在 ${res} 的明确折后单价，不能猜测报价；未提交生成。`)
      error.code = 'MAIYI_RATE_UNAVAILABLE'
      throw error
    }
    const label = tier?.discount_label ? `，${tier.discount_label}` : ''
    if (mode === 'per_sec') {
      const note = def.billingNote ? `；${def.billingNote}` : ''
      const flat = basis === 'model-price' ? '低价线统一价；' : ''
      const text = `¥${rate}/秒（${flat}${res.toLowerCase()}${label}${note}；按实际计费秒数结算）`
      return { text, source: MAIYI_PORTAL_MODELS_URL, details: text, unitRate: rate, unit: 'CNY/秒' }
    }
    const text = `¥${rate}/百万 Token（${res.toLowerCase()}，${withReferenceVideo ? '含参考视频' : '无参考视频'}${label}；按任务实际 Token 用量结算，提交前无固定总价）`
    return { text, source: MAIYI_PORTAL_MODELS_URL, details: text, unitRate: rate, unit: 'CNY/百万 Token' }
  },

  async create(ctx, config, providerId, { model, args }, signal) {
    const provider = getConfigValue(config, 'providers')?.[providerId]
    const origin = providerOrigin(provider)
    const def = this.supports('video', model) ? MAIYI_VIDEO_MODELS[model] : null
    if (!def) throw new Error('该麦亿型号未接入生成协议。')
    if (typeof args.prompt !== 'string' || !args.prompt.trim()) throw new Error('麦亿视频生成需要非空 prompt；本次未提交。')
    const preparedArgs = await materializeMaiyiMedia(ctx, provider, def, args, signal)
    const headers = { ...(await authHeaders(ctx, provider, signal)), 'Content-Type': 'application/json' }
    const payload = {
      model, prompt: preparedArgs.prompt, seconds: preparedArgs.duration, resolution: preparedArgs.resolution, ratio: preparedArgs.ratio,
    }
    if (def.supportsGenerateAudio) payload.generate_audio = preparedArgs.generate_audio === true
    if (typeof preparedArgs.watermark === 'boolean') payload.watermark = preparedArgs.watermark
    if (Array.isArray(preparedArgs.images) && preparedArgs.images.length) payload.reference_images = preparedArgs.images
    if (Array.isArray(preparedArgs.videos) && preparedArgs.videos.length) payload.reference_videos = preparedArgs.videos
    if (Array.isArray(preparedArgs.audios) && preparedArgs.audios.length) payload.reference_audios = preparedArgs.audios
    if (preparedArgs.start_image_url) payload.first_frame = preparedArgs.start_image_url
    if (preparedArgs.end_image_url) payload.last_frame = preparedArgs.end_image_url
    const createStartedAt = Date.now()
    let created
    for (let attempt = 1; attempt <= CREATE_CONNECT_RETRY_DELAYS.length + 1; attempt += 1) {
      try {
        created = await requestJson(`${origin}${def.endpoint}`, {
          method: 'POST', headers, body: JSON.stringify(payload), signal, timeoutMs: 300000,
        })
        break
      } catch (error) {
        if (signal?.aborted) throw signal.reason ?? error
        const unsent = isDefinitelyUnsent(error)
        if (unsent && attempt <= CREATE_CONNECT_RETRY_DELAYS.length) {
          await waitForReadRetry(CREATE_CONNECT_RETRY_DELAYS[attempt - 1], signal)
          continue
        }
        const detail = transportFailure(error)
        if (unsent) {
          // Every attempt failed before a TCP/TLS connection existed, so none
          // of them could have transmitted the HTTP request.
          const failure = new Error(`麦亿视频创建请求在建立 TLS 连接前失败（连接尝试 ${attempt} 次：${detail.message}）。请求未发出，未创建任务，也未扣费。`)
          failure.code = 'MAIYI_CREATE_NOT_SENT'
          failure.causeCode = detail.code
          failure.attempts = attempt
          failure.cause = error
          throw failure
        }
        if (Number.isInteger(error.httpStatus) && error.httpStatus >= 400 && error.httpStatus < 500 && ![408, 425].includes(error.httpStatus)) {
          throw error
        }
        // No response headers (socket reset/timeout), a 408/425/5xx response,
        // or an unreadable 2xx body: the provider may have accepted the paid
        // request. Never classify this as a confirmed failure and never POST
        // it again. The supervisor reconciles account billing by original time.
        const causeCode = detail.code || (Number.isInteger(error.httpStatus) ? `HTTP_${error.httpStatus}` : 'NETWORK_UNCERTAIN')
        const failure = new Error(`麦亿视频创建请求未收到可确认响应（${detail.message || '未知网络错误'}）。提交结果未知：供应商可能已受理，不能当作失败或未创建，也未自动重试；系统只会读取官方账单核对，若找到原任务再继续跟踪与下载。`)
        failure.code = 'MAIYI_CREATE_UNCERTAIN'
        failure.uncertain = true
        failure.requestStartedAt = createStartedAt
        failure.requestId = error.requestId || ''
        failure.causeCode = causeCode
        failure.attempts = attempt
        failure.cause = error
        if (Number.isInteger(error.httpStatus)) failure.httpStatus = error.httpStatus
        throw failure
      }
    }
    const { body, response } = created
    const data = body?.data && typeof body.data === 'object' && (body.data.id || body.data.task_id || body.data.status)
      ? body.data : body
    const taskId = typeof data?.id === 'string' ? data.id : typeof data?.task_id === 'string' ? data.task_id : ''
    const status = String(data?.status || 'queued').toLowerCase()
    const requestId = requestIdFrom(response, body)
    const result = {
      action: 'create', model, task_id: taskId, status, request_id: requestId,
      message: taskId ? '麦亿视频任务已创建，后台将继续查询至终态。' : '麦亿提交结果未知：没有拿到任务号，请保留请求号核对，勿自动重发。',
    }
    if (normalizeError(data?.error)) result.error = normalizeError(data.error)
    return result
  },

  // Read-only reconciliation for a create POST whose outcome is unknown. The
  // official provider gives no idempotency key, so the supervisor must NEVER
  // resend it. Instead this lists only this key's billing records from a small
  // window around the original POST and returns candidates; the supervisor
  // adopts a task only when exactly one new task_id matches.
  async reconcile(ctx, config, providerId, { model, since, excludeTaskIds = [] }, signal) {
    const provider = getConfigValue(config, 'providers')?.[providerId]
    const headers = await authHeaders(ctx, provider, signal)
    const started = Number.isFinite(since) && since > 0 ? since : Date.now()
    const startSeconds = Math.max(0, Math.floor(started / 1000) - 300)
    const endSeconds = Math.floor(Date.now() / 1000) + 300
    const query = new URLSearchParams({
      page: '1', page_size: '100', model, start_timestamp: String(startSeconds), end_timestamp: String(endSeconds),
    })
    const { body } = await requestJson(`${MAIYI_ORIGIN}/v1/billing/records?${query}`, { headers, signal, timeoutMs: 30000, maxBytes: 4 * 1024 * 1024 })
    const items = Array.isArray(body?.data) ? body.data : []
    if (Number(body?.total) > items.length) {
      const error = new Error('麦亿账单匹配窗口超过一页，无法安全认定本次提交归属；不会自动选择或重发。')
      error.code = 'MAIYI_RECONCILE_TRUNCATED'
      throw error
    }
    const known = new Set(Array.isArray(excludeTaskIds) ? excludeTaskIds.filter(Boolean) : [])
    const history = getConfigValue(config, 'history')
    if (Array.isArray(history)) for (const row of history) if (row?.taskId) known.add(row.taskId)
    const targetModel = String(model || '').toLowerCase()
    const byTask = new Map()
    for (const record of items) {
      if (!record || typeof record.task_id !== 'string' || !record.task_id || known.has(record.task_id)) continue
      if (String(record.model || '').toLowerCase() !== targetModel) continue
      const createdAt = Number(record.created_at)
      if (!Number.isFinite(createdAt) || createdAt < startSeconds) continue
      byTask.set(record.task_id, {
        taskId: record.task_id,
        requestId: typeof record.request_id === 'string' ? record.request_id : '',
        status: typeof record.status === 'string' ? record.status : '',
        createdAt,
      })
    }
    return [...byTask.values()]
  },

  async _videoData(ctx, config, providerId, taskId, signal) {
    const provider = getConfigValue(config, 'providers')?.[providerId]
    const origin = providerOrigin(provider)
    const headers = await authHeaders(ctx, provider, signal)
    const { body } = await requestJson(`${origin}/v1/videos/${encodeURIComponent(taskId)}`, { headers, signal, timeoutMs: 30000 })
    return body?.data && typeof body.data === 'object' && (body.data.id || body.data.status) ? body.data : body
  },

  async _billing(ctx, config, providerId, taskId, signal) {
    const provider = getConfigValue(config, 'providers')?.[providerId]
    const headers = await authHeaders(ctx, provider, signal)
    const query = new URLSearchParams({ page: '1', page_size: '20', task_id: taskId })
    const { body } = await requestJson(`${MAIYI_ORIGIN}/v1/billing/records?${query}`, { headers, signal, timeoutMs: 30000 })
    const records = Array.isArray(body?.data) ? body.data : []
    const record = records.find(row => row?.task_id === taskId) || records[0]
    if (record?.settlement_status) return {
      state: String(record.settlement_status),
      ...(Number.isFinite(Number(record.cost_cny)) ? { charged_cny: Number(record.cost_cny) } : {}),
      ...(Number.isFinite(Number(record.cost_quota)) ? { charged_quota: Number(record.cost_quota) } : {}),
      ...(Number.isFinite(Number(body?.quota_per_unit)) ? { quota_per_unit: Number(body.quota_per_unit) } : {}),
      ...(record.status ? { record_status: String(record.status) } : {}),
    }
    return { state: 'pending' }
  },

  async status(ctx, config, providerId, { model, taskId }, signal) {
    const data = await this._videoData(ctx, config, providerId, taskId, signal)
    const state = String(data?.status || 'unknown').toLowerCase()
    const returnedTaskId = typeof data?.id === 'string' ? data.id : typeof data?.task_id === 'string' ? data.task_id : taskId
    const out = { action: 'status', model, task_id: returnedTaskId, status: state, message: `麦亿视频任务状态: ${state}` }
    if (Number.isInteger(data?.progress)) out.progress = data.progress
    if (Number.isFinite(Number(data?.duration))) out.duration = Number(data.duration)
    if (typeof data?.resolution === 'string') out.resolution = data.resolution
    if (typeof data?.refunded === 'boolean') out.refunded = data.refunded
    if (data?.usage && typeof data.usage === 'object') out.usage = data.usage
    const error = normalizeError(data?.error)
    if (error) out.error = error
    if (['completed', 'success', 'succeeded'].includes(state)) {
      if (data?.refunded === true) out.billing = { state: 'refunded', refunded: true }
      else {
        try { out.billing = await this._billing(ctx, config, providerId, out.task_id, signal) }
        catch (error) {
          out.billing = { state: 'pending', lookup_error: String(error?.message || error).slice(0, 200) }
        }
      }
    } else if (data?.refunded === true) out.billing = { state: 'refunded', refunded: true }
    return out
  },

  async lookup(ctx, config, providerId, { model, requestId }, signal) {
    const provider = getConfigValue(config, 'providers')?.[providerId]
    const headers = await authHeaders(ctx, provider, signal)
    const query = new URLSearchParams({ page: '1', page_size: '20', request_id: requestId })
    const { body } = await requestJson(`${MAIYI_ORIGIN}/v1/billing/records?${query}`, { headers, signal, timeoutMs: 30000 })
    const rows = Array.isArray(body?.data) ? body.data : []
    const rowsForRequest = rows.filter(row => row?.request_id === requestId && typeof row.task_id === 'string' && row.task_id)
    if (!rowsForRequest.length) {
      return { action: 'status', model, status: 'unknown', message: '尚未从原请求号关联到麦亿任务，继续核对，不重新提交。' }
    }
    const row = rowsForRequest.find(entry => entry.task_id) || rowsForRequest[0]
    const status = await this.status(ctx, config, providerId, { model, taskId: row.task_id }, signal)
    return { ...status, request_id: requestId }
  },

  async _downloadStream(url, key, signal, destination) {
    let current = new URL(url)
    for (let redirect = 0; redirect <= 5; redirect += 1) {
      if (current.protocol !== 'https:') throw new Error('麦亿成品下载地址必须是 HTTPS。')
      const headers = current.origin === MAIYI_ORIGIN && key ? { Authorization: `Bearer ${key}` } : {}
      const timeout = AbortSignal.timeout(300000)
      const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout
      const response = await fetch(current.href, { method: 'GET', headers, redirect: 'manual', signal: requestSignal })
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get('location')
        await response.body?.cancel?.().catch?.(() => {})
        if (!location) throw new Error('麦亿成品下载发生无地址的跳转。')
        current = new URL(location, current)
        continue
      }
      if (!response.ok) throw new Error(`麦亿成品下载失败：HTTP ${response.status}`)
      const type = (response.headers.get('content-type') || '').toLowerCase()
      if (type.includes('text/html') || type.includes('application/json')) throw new Error('麦亿成品下载返回网页或 JSON，而不是视频文件。')
      const file = await fs.open(destination, 'wx')
      let total = 0
      try {
        for await (const chunk of response.body) {
          const data = Buffer.from(chunk)
          total += data.length
          if (total > 2 * 1024 * 1024 * 1024) throw new Error('麦亿成品文件超过本地保护上限 2 GiB。')
          await file.write(data)
        }
        if (!total) throw new Error('麦亿成品下载为空文件。')
        await file.sync()
      } finally { await file.close() }
      return total
    }
    throw new Error('麦亿成品下载重定向次数超过限制。')
  },

  async download(ctx, config, providerId, { model, taskId, artifactDir }, signal) {
    const status = await this.status(ctx, config, providerId, { model, taskId }, signal)
    const state = String(status.status || '').toLowerCase()
    if (!['completed', 'success', 'succeeded'].includes(state)) {
      const error = new Error(`麦亿任务 ${taskId} 当前状态为 ${state || 'unknown'}，尚未完成；只能查询原任务。`)
      error.code = 'TASK_NOT_COMPLETED'
      error.taskStatus = status
      throw error
    }
    if (status.billing?.state && status.billing.state !== 'settled') {
      const error = new Error(`麦亿任务 ${taskId} 已完成，但结算状态为 ${status.billing.state}，尚未 settled；稍后重试原任务下载，不要重新生成。`)
      error.code = 'TASK_NOT_SETTLED'
      error.taskStatus = status
      throw error
    }
    if (!artifactDir) throw new Error('未配置麦亿成品保存目录。')
    const provider = getConfigValue(config, 'providers')?.[providerId]
    const key = await resolveMaiyiKey(ctx, provider, signal)
    const data = await this._videoData(ctx, config, providerId, taskId, signal)
    const rawUrl = typeof data?.url === 'string' && data.url ? data.url : typeof data?.playback_url === 'string' ? data.playback_url : ''
    let target
    if (rawUrl) {
      try {
        const candidate = new URL(rawUrl, MAIYI_ORIGIN)
        target = candidate.origin === MAIYI_ORIGIN
          ? `${MAIYI_ORIGIN}/v1/videos/${encodeURIComponent(taskId)}/content.mp4`
          : candidate.href
      } catch {}
    }
    if (!target) target = `${MAIYI_ORIGIN}/v1/videos/${encodeURIComponent(taskId)}/content.mp4`
    const safe = value => String(value).replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 140) || 'artifact'
    const directory = path.join(artifactDir, 'maiyi', safe(model))
    await fs.mkdir(directory, { recursive: true })
    const file = path.join(directory, `${safe(taskId)}.mp4`)
    try {
      const stat = await fs.stat(file)
      if (stat.isFile() && stat.size > 0) return { files: [file], action: 'download', model, message: '视频已保存。' }
    } catch (error) { if (error?.code !== 'ENOENT') throw error }
    const temp = `${file}.${process.pid}.${randomUUID()}.part`
    try {
      await this._downloadStream(target, target.startsWith(`${MAIYI_ORIGIN}/`) ? key : '', signal, temp)
      await fs.rename(temp, file)
    } catch (error) {
      await fs.unlink(temp).catch(() => {})
      throw error
    }
    return { files: [file], action: 'download', model, message: '视频已保存。' }
  },
}

const adapters = new Map([[maiyiAdapter.id, maiyiAdapter]])

export function adapterFor(providerId) {
  return adapters.get(providerId) || null
}

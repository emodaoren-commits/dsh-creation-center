import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { createHash } from 'node:crypto'
import { hostRows, hostSource, adapterFor } from './providers.js'
import { annotationText, makePriceCard, packDiscoveryAnnotations } from './pricing.js'

export const PRICE_URL = hostSource

const groups = { image: '图片生成', video: '视频生成', audio: '音频生成' }
const apiVerification = new Map()

export function apiVerificationOf(provider, kind, id) {
  return apiVerification.get(`${provider}:${kind}:${id}`) || null
}

export function apiVerificationRecords() {
  return [...apiVerification.values()].map(entry => ({ ...entry }))
}
const units = {
  image_count: '/张', requests: '/次', task_count: '/次', seconds: '/秒', songs: '/首', batches: '/批',
  ref_seconds: '/参考秒', reference_seconds: '/参考秒', input_images: '/输入图', extra_input_images: '/额外输入图',
  images_up_to_2k: '/张 (≤2K)', images_above_2k: '/张 (>2K)',
  images_up_to_1_5k: '/张 (≤1.5K)', images_above_1_5k: '/张 (>1.5K)',
  images_low: '/张 (低)', images_medium: '/张 (中)', images_high: '/张 (高)',
}
const tierNames = new Map([['base', ''], ['image', ''], ['request', ''], ['song', ''], ['standard', '标准'], ['max', 'MAX'], ['layers', '分层']])

// Recognize complete rates only. Never evaluate remote expressions or drop a surcharge.
function rate(body, label, multiplier) {
  const fixed = /^fixed\((\d+(?:\.\d+)?)\)$/.exec(body)
  if (fixed && label === 'request' && !multiplier) return `¥${fixed[1]}/次`
  if (fixed && label === 'image' && multiplier) return `¥${fixed[1]}/张`
  if (multiplier) return ''
  const combined = /^\(u\("seconds"\) \+ u\("(?:ref|reference)_seconds"\)\) \* (\d+(?:\.\d+)?)$/.exec(body)
  if (combined) return `¥${combined[1]}/秒（含参考时长）`
  const parts = body.split(/\s*\+\s*/).map(term => {
    const hit = /^u\("(\w+)"\)\s*\*\s*(\d+(?:\.\d+)?)(\s*\/\s*1000000)?$/.exec(term)
    if (!hit) return ''
    const [, unit, amount, million] = hit
    if (million) return unit === 'tokens' ? `¥${amount}/百万 token` : ''
    return Object.hasOwn(units, unit) ? `¥${amount}${units[unit]}` : ''
  })
  if (parts.some(x => !x)) return ''
  if (parts.length === 2 && parts[1] === parts[0].replace('/秒', '/参考秒') && parts[0].endsWith('/秒')) return `${parts[0]}（含参考时长）`
  if (parts.length > 1 && parts[0].includes('/张 (')) {
    return parts.map((part, i) => i ? `${part.includes('/张 (') ? ' / ' : ' + '}${part}` : part).join('')
  }
  return parts.join(' + ')
}

export function billingLabel(expr) {
  if (typeof expr !== 'string' || expr.length > 8192) return ''
  const labels = []
  // Only the supplier's known tier grammar is accepted. Unsupported arithmetic stays blank.
  const residual = expr.replace(/tier\("([\w.\-]+)",\s*((?:[^()]|\((?:[^()]|\([^()]*\))*\))+)\)(\s*\*\s*image_count)?/g,
    (_, name, body, multiplier) => {
      const summary = rate(body.trim(), name, multiplier)
      const label = tierNames.get(name) ?? name.replace(/_video$/, ' 有视频').replace(/_plain$/, ' 无视频')
      labels.push(summary ? [label, summary].filter(Boolean).join(' ') : '')
      return '#'
    })
  const layout = residual.replace(/u\("(?:resolution|duration_tier|video_input|generation_mode|layer_decomposition)"\)\s*==\s*(?:"[\w.\-]+"|true)\s*\?/g, '?')
  if (!labels.length || labels.some(x => !x) || /[^#?():\s0]/.test(layout)) return ''
  return labels.join('；')
}

export function endpoint(raw) {
  let url
  try { url = new URL(raw) } catch { throw new Error('invalid_url') }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || /[?#]/.test(raw)) throw new Error('invalid_url')
  const base = url.href.replace(/\/+$/, '')
  return base.endsWith('/models') ? base : `${base}/models`
}

function clean(value) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim() : ''
}

function explicitPrice(model) {
  const p = model.pricing ?? model.price
  const amount = typeof p === 'object' && p !== null ? p.amount ?? p.price : p
  const currency = clean(p?.currency || model.currency).toUpperCase()
  const unit = clean(p?.unit || model.price_unit || model.unit)
  const displayUnit = new Map([['image', '张'], ['second', '秒'], ['request', '次'], ['batch', '批'], ['song', '首'], ['video', '条']]).get(unit) || unit
  if (/^\d+(?:\.\d+)?$/.test(String(amount)) && /^[A-Z]{3}$/.test(currency) && /^[\p{L}\d _-]{1,36}$/u.test(displayUnit)) {
    const symbol = currency === 'CNY' ? '¥' : currency === 'USD' ? 'US$' : `${currency} `
    return `${symbol}${amount}/${displayUnit}`
  }
  const label = clean(model.priceText || model.price_text || model.pricing_details || p)
  return /^(?:¥|￥|\$|€|USD |CNY |US\$)\s*\d+(?:\.\d+)?\s*\/\s*[\p{L}\d _-]{1,36}$/u.test(label) ? label : ''
}

function category(row) {
  const outputs = row.output_modalities ?? row.architecture?.output_modalities
  const type = clean(row.kind || row.modality || row.type).toLowerCase()
  const tags = (Array.isArray(outputs) ? outputs : [type]).map(v => clean(v).toLowerCase())
  const kinds = Object.keys(groups).filter(k => tags.some(tag => tag === k || tag.startsWith(`${k}_`) || tag.endsWith(`-${k}`)))
  if (kinds.length === 1) return kinds[0]
  if (tags.includes('music') || tags.includes('tts')) return 'audio'
  if (tags.some(tag => ['text', 'chat', 'embedding', 'embeddings', 'llm'].includes(tag))) return null
  return 'unknown'
}

export function modelsFrom(payload, official) {
  const rows = Array.isArray(payload) ? payload : payload?.data ?? payload?.models
  if (!Array.isArray(rows) || rows.length > 10000) throw new Error('invalid_catalog')
  const seen = new Set()
  const models = []
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue
    const id = official ? row.model_name : row.id ?? row.model_name ?? row.name
    if (typeof id !== 'string' || !id || id !== clean(id) || id.length > 512 || seen.has(id)) continue
    const kind = official ? Object.keys(groups).find(k => Object.hasOwn(row.group_pricing || {}, groups[k])) : category(row)
    if (!kind) continue
    const name = clean(row.display_name || row.displayName || row.name) || id
    if (name.length > 1024) continue
    const priceText = official ? billingLabel(row.group_pricing[groups[kind]]?.billing_expr) : explicitPrice(row)
    seen.add(id)
    const verificationSource = official ? apiVerificationOf('host-tools', kind, id)?.source || '' : ''
    const priceCard = priceText ? makePriceCard({ summary: priceText, kind: 'listed' }) : {}
    models.push({ id, name, kind, priceText, priceSource: official && priceText ? PRICE_URL : '', priceCard,
      description: annotationText(row.description),
      verification: verificationSource ? 'verified' : 'unverified', verificationSource })
  }
  if (!models.length) throw new Error('empty_catalog')
  return models
}

async function readCatalog(url, key, signal) {
  const request = { method: 'GET', redirect: 'error', cache: 'no-store', signal,
    headers: key ? { Authorization: `Bearer ${key}` } : {} }
  let response
  try { response = await fetch(url, request) } catch { throw new Error(signal.aborted ? 'timeout' : 'network') }
  if (!response.ok) {
    const retry = response.headers.get('retry-after')?.trim() || ''
    const until = /^\d+$/.test(retry) ? Date.now()+Number(retry)*1000 : Date.parse(retry)
    const error = new Error(`HTTP ${response.status}`)
    if (Number.isFinite(until) && until>Date.now()) error.retryAt = until
    await response.body?.cancel().catch(()=>{})
    throw error
  }
  const chunks = []
  let size = 0
  try {
    for await (const chunk of response.body) {
      size += chunk.byteLength
      if (size > 12 * 1024 * 1024) throw new Error()
      chunks.push(chunk)
    }
    const raw = Buffer.concat(chunks).toString('utf8')
    if (key && raw.includes(key)) throw new Error()
    return JSON.parse(raw)
  } catch { throw new Error(signal.aborted ? 'timeout' : 'invalid_catalog') }
}

export function fallbackInfo(rows) {
  const hit=/\nlocal:(HTTP \d{3}|network|timeout|invalid_catalog|empty_catalog):(\d+)$/.exec(rows?.[0]?.name || '')
  return hit ? {reason:hit[1],retryAt:Number(hit[2])} : null
}

// Optional explicit lookup of one already-saved model. No client-supplied URL or
// credential reference can override this binding. Never probe a generation URL.
export async function verifyManual(ctx,provider,id,signal) {
  const model=provider?.models?.[0]
  if (!provider?.manual || !/^provider-manual-[0-9a-f-]+$/.test(id) || provider.models.length!==1 ||
      !model?.id || !Object.hasOwn(groups,model.kind) || ['.','..'].includes(model.id)) throw Error('manual_endpoint')
  let endpointURL
  try { endpointURL=new URL(provider.apiURL) } catch { throw Error('invalid_url') }
  if (endpointURL.protocol!=='https:' || endpointURL.username || endpointURL.password || /[?#]/.test(endpointURL.href) ||
      endpointURL.href!==provider.keyURL || !/^\/v\d+(?:beta\d*)?\/?$/.test(endpointURL.pathname)) throw Error('manual_endpoint')
  const scope=createHash('sha256').update(JSON.stringify([endpointURL.href,model.kind,model.id])).digest('hex').slice(0,32).toUpperCase()
  const prefix=`DSH_CC_${id.replaceAll('-','_').toUpperCase()}_${scope}_`
  if (!provider.apiKeyRef?.startsWith(prefix) || !/^[A-F0-9]{32}$/.test(provider.apiKeyRef.slice(prefix.length))) throw Error('key_required')
  const target=`${endpointURL.href.replace(/\/$/,'')}/models/${encodeURIComponent(model.id)}`
  let key
  try { key=(await ctx.credentials.resolve(credentialRef(provider.apiKeyRef)))?.value?.trim() } catch { throw Error('key_required') }
  if (!key || /[^\x21-\x7e]/.test(key)) throw Error('key_required')
  const limit=AbortSignal.timeout(15000)
  const body=await readCatalog(target,key,signal?AbortSignal.any([signal,limit]):limit)
  const row=body?.data?.id ? body.data : body
  if (row?.id!==model.id) throw Error('model_mismatch')
  const kind=category(row)
  if (kind!=='unknown' && kind!==model.kind) throw Error('kind_mismatch')
  const price=explicitPrice(row)
  if(price.includes(key)) throw Error('invalid_catalog')
  return [{id:model.id,name:`${model.kind} · ${model.id}${price ? `\n[${price}]` : ''}\ncatalog-only`}]
}

export async function discover(ctx, config, request, signal) {
  if(request.provider==='host-tools')return hostRows(ctx)
  const official = false
  const provider = config.providers.get()[request.provider]
  if (provider?.manual || request.provider?.startsWith('provider-manual-')) {
    if (request.api!=='creation-manual-check' || request.baseURL!==provider?.apiURL || request.apiKey) throw Error('manual_endpoint')
    return verifyManual(ctx,provider,request.provider,signal)
  }
  const adapter = adapterFor(provider?.adapter)
  if (adapter?.discover) {
    if (!adapter.acceptsProvider(provider)) throw Error('provider_endpoint')
    return adapter.discover(ctx, config, request, signal)
  }
  const url = official ? PRICE_URL : endpoint(request.baseURL)
  let key = official ? '' : request.apiKey?.trim() || ''
  if (!official && !key && provider?.apiKeyRef && endpoint(provider.apiURL) === url) {
    // Both the saved connection and our own credential namespace must match.
    if (!/^provider-[a-z0-9-]+$/.test(request.provider) || !provider.keyURL || endpoint(provider.keyURL) !== url) throw new Error('key_required')
    const scope = createHash('sha256').update(url).digest('hex').slice(0,32).toUpperCase()
    const prefix = `DSH_CC_${request.provider.replaceAll('-', '_').toUpperCase()}_${scope}_`
    if (!provider.apiKeyRef.startsWith(prefix) || !/^[A-F0-9]{32}$/.test(provider.apiKeyRef.slice(prefix.length))) throw new Error('key_required')
    try { key = (await ctx.credentials.resolve(credentialRef(provider.apiKeyRef)))?.value?.trim() } catch { throw new Error('key_required') }
    if (!key) throw new Error('key_required')
  }
  if (key && /[^\x21-\x7e]/.test(key)) throw new Error('invalid_key')
  let rows
  const supported = new Map()
  {

    const deadline = AbortSignal.timeout(15000)
    const abort = signal ? AbortSignal.any([signal, deadline]) : deadline
    const body=await readCatalog(url,key,abort)
    rows=modelsFrom(body,false)
    if (key && JSON.stringify(rows).includes(key)) throw new Error('invalid_catalog')
  }
  return rows.map(({id, name, kind, priceText, priceCard, description, verification, verificationSource}) => ({
    // DSH discovery forwards only id and name for media. Keep the real ID intact.
    id, name: `${kind} · ${name}${priceText ? `\n[${priceText}]` : ''}${supported.get(kind)?.has(id) ? '' : '\ncatalog-only'}`,
    priceText, priceSource: priceText ? (official ? PRICE_URL : url) : '', priceCard, description, verification, verificationSource,
  }))
}

/**
 * RPC-facing discovery result. DSH forwards only id/name for media rows, so
 * preserve the adapter-owned fields in a versioned final name line. The Client
 * parses and removes it; the `creation_models` tool continues to return the
 * structured fields directly from discover().
 */
export function packDiscoveredRows(rows) {
  return (Array.isArray(rows) ? rows : []).map(packDiscoveryAnnotations)
}

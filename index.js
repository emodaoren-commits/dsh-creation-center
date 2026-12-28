import z from '@deepseek-ai/schemastery'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { createHash, randomUUID } from 'node:crypto'
import { stat } from 'node:fs/promises'
import path from 'node:path'
import { discover, packDiscoveredRows, officialModels, fallbackInfo, PRICE_URL, SENJIX } from './catalog.js'
import { creationSpecOf, lastSpecKey, resolveSpec, isUpscaleModel } from './specs.js'
import { TaskSupervisor, defaultJobLedgerPath, isTerminalPhase } from './jobs.js'
import { adapterFor } from './providers.js'

const PACKAGE_ID = 'dsh-creation-center'
const tools = { image: 'senjix_image', video: 'senjix_video', audio: 'senjix_music' }
const actions = { image: ['quote','generate','edit'], video: ['quote','create','status','download'], audio: ['quote','generate','status','download'] }
export const inject = ['tools', 'sessions', 'credentials', 'llm']

const str = () => z.string().default('')
export const Config = z.object({
  enabled: z.boolean().default(false).volatile(),
  projects: z.dict(z.object({ image: str(), video: str(), audio: str() })).default({}).volatile(),
  favorites: z.array(z.string()).default([]).volatile(),
  history: z.array(z.object({
    id: str(), kind: str(), action: str(), model: str(), provider: str(), project: str(),
    status: str(), taskId: str(), createdAt: z.number(), spec: z.dict(z.any()).default({}),
    specInherited: z.boolean().default(false), specSourceTaskId: str(), specUpdatedAt: z.number().default(0),
    submissionId: str(), completed: z.boolean().default(false),
  })).default([]).volatile(),
  prices: z.dict(z.object({text: str(), source: str(), updatedAt: z.number()})).default({}).volatile(),
  approvals: z.dict(z.object({
    kind: str(), action: str(), model: str(), priceText: str(), approvedAt: z.number(),
  })).default({}).volatile(),
  lastSpecs: z.dict(z.object({
    project: str(), kind: str(), provider: str(), model: str(), spec: z.dict(z.any()).default({}),
    sourceTaskId: str(), updatedAt: z.number(),
  })).default({}).volatile(),
  providers: z.dict(z.object({
    displayName: str(), apiURL: str(), apiKeyRef: str(), enabled: z.boolean().default(true),
    keyURL: str(), manual:z.boolean().default(false), adapter:str(),
    syncedAt: z.number().default(0),
    models: z.array(z.object({
      kind: str(), id: str(), name: str(), feature: str(), enabled: z.boolean().default(false),
      priceText: str(), priceSource: str(), updatedAt: z.number().default(0),
       catalogOnly: z.boolean().default(false), missing: z.boolean().default(false),
        verification: str(), verificationSource: str(),
        // Adapter-normalized public price annotation. Display-only metadata;
        // never used as delivery proof or as a substitute for a request quote.
        priceCard: z.dict(z.any()).default({}), description: str(), priceState: str(),
      // Host-owned proof of a real delivered result. These fields are never inferred
      // from an official-API check or from a submitted status. The identity snapshot
      // makes an old proof inert if the API/model/credential binding changes.
      runVerifiedAt: z.number().default(0),
      runVerifiedEvidence: str(),
      runVerifiedProvider: str(), runVerifiedKind: str(), runVerifiedModel: str(),
      runVerifiedAPIURL: str(), runVerifiedAdapter: str(), runVerifiedKeyRef: str(),
    })).default([]),
  })).default({}).volatile(),
  // One-time conversion of audited pre-proof successful runs. Never re-applied
  // after a user edits or removes the verified API.
  runVerificationMigration: z.number().default(0).volatile(),
  // Legacy flag is retained for loading 1.1.0 profiles, never polled.
  refreshRequestedAt: z.number().default(0).volatile(),
  // Optional override for the host-owned durable background-task journal.
  jobLedgerPath: str(),
  artifactDir: str(),
})

function failure(status, reason, extra = {}) { return { status, reason, ...extra } }
function hardCreationError(model, result, cause) {
  const detail = result?.message || result?.reason || cause?.message || '供应商未返回可用的失败原因。'
  const error = new Error(`创作任务已失败，已停止，不会自动换模型、换服务商、改规格或重发：${model}：${detail}`)
  error.code = 'CREATION_FAILED_STOP'
  error.stopCreation = true
  error.model = model
  error.result = result
  error.cause = cause
  return error
}
function uncertainCreationError(model, result, cause) {
  const detail = result?.message || cause?.message || '提交结果未知。'
  const error = new Error(`创作任务提交结果未知，不能当作失败或未创建，也绝不自动重发：${model}：${detail}`)
  error.code = 'CREATION_OUTCOME_UNKNOWN'
  error.stopCreation = true
  error.model = model
  error.result = result
  error.cause = cause
  return error
}
function failedResult(result) {
  return Boolean(result && (['failed','error','cancelled','canceled','rejected'].includes(String(result.status || '').toLowerCase()) || result.error))
}
function resultFromExecutionError(error) {
  if (error?.uncertain === true) {
    const detail = {
      code: error.code || 'SUBMISSION_UNCERTAIN',
      message: error.message || '提交结果未知。',
      ...(error.causeCode ? { causeCode: error.causeCode } : {}),
      ...(Number.isInteger(error.attempts) ? { attempts: error.attempts } : {}),
      ...(Number.isInteger(error.httpStatus) ? { httpStatus: error.httpStatus } : {}),
      ...(error.requestId ? { requestId: error.requestId } : {}),
    }
    return {
      status: 'unknown', message: error.message || '提交结果未知。',
      request_id: error.requestId || '', error: detail,
      submission_uncertain: true,
      request_started_at: Number.isFinite(error.requestStartedAt) ? error.requestStartedAt : Date.now(),
    }
  }
  return { status: 'failed', message: error?.message || '底层创作工具执行失败。' }
}
function projectKeyOf(ctx, exec) {
  return exec?.agent?.session?.header?.cwd || ctx?.sessions?.get?.(exec?.agent?.id)?.header?.cwd || 'default'
}
function selectionOf(config, project, kind) {
  const raw = config.projects.get()[project]?.[kind] || ''
  const qualified = /^([a-z][a-z0-9-]*)::(.+)$/s.exec(raw)
  return { raw, provider: raw ? (qualified?.[1] || 'senjix') : '', model: qualified?.[2] || raw }
}
export function guardDirectMediaCall(ctx, config, execution) {
  if (!config.enabled.get()) return undefined
  const kind = Object.keys(tools).find(k => tools[k] === execution?.name)
  if (!kind) return undefined
  const args = execution?.arguments && typeof execution.arguments === 'object' ? execution.arguments : {}
  if (args.action === 'status' || args.action === 'download' || args.action === 'lookup') return undefined
  const project = projectKeyOf(ctx, execution)
  const selected = config.projects.get()[project]?.[kind] || ''
  return {
    reason: selected
      ? `创作中心（恶魔刀）已启用并锁定本项目 ${kind} 模型为「${selected}」；它是生成请求的唯一控制面。请改用 creation_center 执行，禁止直接调用 ${execution.name} 绕过项目选择，也不要擅自推荐或切换其他模型。`
      : `创作中心（恶魔刀）已启用，是本项目 ${kind} 生成请求的控制面；本项目该类型尚未选择模型。请改用 creation_center（按其报价/确认/创建流程并使用它返回的当前选择），禁止直接调用 ${execution.name}。`,
  }
}
function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue)
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(k => [k,stableValue(value[k])]))
  return value
}


export { creationSpecOf, lastSpecKey, resolveSpec }

async function save(ctx, change) {
  const editor = ctx.get('configEditor')
  const entry = ctx.fiber?.entry
  if (!editor || !entry) {
    ctx.logger?.warn?.('creation-center: 配置写入不可用（缺少 configEditor 或当前插件条目）')
    return false
  }
  try { await editor.edit(entry, change); return true } catch (error) {
    ctx.logger?.warn?.(`creation-center: 配置写入未成功：${error?.message || error}`)
    return false
  }
}

const supervisors = new WeakMap()
/** Test/operations hook: the supervisor created for this plugin context. */
export function getTaskSupervisor(ctx) { return supervisors.get(ctx) }

function configText(config, key) {
  const value = config?.[key]
  return typeof value === 'string' ? value : (typeof value?.get === 'function' ? value.get() || '' : '')
}

function jobLedgerPathOf(config) {
  return configText(config, 'jobLedgerPath') || defaultJobLedgerPath()
}

function artifactDirOf(config) {
  return configText(config, 'artifactDir') || path.join(path.dirname(jobLedgerPathOf(config)), 'artifacts')
}

// The proof is stored beside the model, but only the Host writes it. It names the
// exact request identity that produced a real result, never the provider's label.
const RUN_PROOF_FIELDS = [
  'runVerifiedAt', 'runVerifiedEvidence', 'runVerifiedProvider', 'runVerifiedKind', 'runVerifiedModel',
  'runVerifiedAPIURL', 'runVerifiedAdapter', 'runVerifiedKeyRef',
]

/**
 * The non-secret identity of a route at the moment a job is reserved. Credential
 * references are identifiers only; API-key values never enter the ledger.
 */
export function executionIdentity(config, providerId, kind, modelId) {
  const all = config.providers.get()
  const saved = Object.hasOwn(all, providerId) ? all[providerId] : undefined
  if (!saved && providerId !== 'senjix') return null
  const provider = saved || { apiURL: SENJIX, adapter: 'senjix', apiKeyRef: '' }
  return {
    provider: providerId, kind, model: modelId,
    apiURL: String(provider.apiURL || ''),
    adapter: String(provider.adapter || (providerId === 'senjix' ? 'senjix' : '')),
    apiKeyRef: String(provider.apiKeyRef || ''),
  }
}

function sameExecutionIdentity(left, right) {
  return Boolean(left && right) && ['provider', 'kind', 'model', 'apiURL', 'adapter', 'apiKeyRef'].every(key => left[key] === right[key])
}

function snapshotExecutionIdentity(value) {
  if (!value || typeof value !== 'object') return null
  const keys = ['provider', 'kind', 'model', 'apiURL', 'adapter', 'apiKeyRef']
  if (!keys.every(key => typeof value[key] === 'string')) return null
  return Object.fromEntries(keys.map(key => [key, value[key]]))
}

function validProofOnRow(row, identity) {
  return Boolean(row) && Number.isFinite(row.runVerifiedAt) && row.runVerifiedAt > 0
    && typeof row.runVerifiedEvidence === 'string' && row.runVerifiedEvidence.length > 0
    && row.runVerifiedProvider === identity.provider && row.runVerifiedKind === identity.kind
    && row.runVerifiedModel === identity.model && row.runVerifiedAPIURL === identity.apiURL
    && row.runVerifiedAdapter === identity.adapter && row.runVerifiedKeyRef === identity.apiKeyRef
}

async function stampRunProof(ctx, config, { identity, evidence, at }) {
  if (!identity) return 'unavailable'
  let outcome = 'unavailable'
  const saved = await save(ctx, cur => {
    const provider = cur.providers?.[identity.provider]
    if (!provider) return cur
    const current = executionIdentity({ providers: { get: () => cur.providers || {} } }, identity.provider, identity.kind, identity.model)
    if (!sameExecutionIdentity(current, identity)) return cur
    const row = provider.models?.find(m => m.kind === identity.kind && m.id === identity.model)
    if (!row) return cur
    if (validProofOnRow(row, identity)) { outcome = 'unchanged'; return cur }
    const proof = {
      runVerifiedAt: Number.isFinite(at) && at > 0 ? at : Date.now(),
      runVerifiedEvidence: evidence,
      runVerifiedProvider: identity.provider, runVerifiedKind: identity.kind, runVerifiedModel: identity.model,
      runVerifiedAPIURL: identity.apiURL, runVerifiedAdapter: identity.adapter, runVerifiedKeyRef: identity.apiKeyRef,
    }
    outcome = 'saved'
    return {
      ...cur,
      providers: {
        ...cur.providers,
        [identity.provider]: {
          ...provider,
          models: provider.models.map(m => m === row ? { ...m, ...proof } : m),
        },
      },
    }
  })
  return saved ? outcome : 'unavailable'
}

/**
 * Called only after the supervisor has durably reached done. Re-check the local
 * artifacts (except during recovery of an already-done ledger entry) and make
 * sure the API is still the exact one that ran before stamping its model row.
 */
export async function recordVerifiedRun(ctx, config, job, { recover = false } = {}) {
  const identity = snapshotExecutionIdentity(job?.apiIdentity)
  if (!identity || job?.phase !== 'done' || !Array.isArray(job.files) || !job.files.length) return false
  if (!recover) {
    try {
      for (const file of job.files) {
        if (typeof file !== 'string' || !file) return false
        const info = await stat(file)
        if (!info.isFile() || info.size <= 0) return false
      }
    } catch { return false }
  }
  const current = executionIdentity(config, identity.provider, identity.kind, identity.model)
  if (!sameExecutionIdentity(current, identity)) return false
  const outcome = await stampRunProof(ctx, config, {
    identity, evidence: `job:${job.id}`, at: Number.isFinite(job.updatedAt) ? job.updatedAt : Date.now(),
  })
  return outcome === 'saved' || outcome === 'unchanged'
}

// These are the only pre-proof runs audited as genuine delivered results in this
// profile. Historical `completed:true` alone is NOT sufficient: older versions
// propagated it to failed downloads as well. Each seed below was checked against
// an actually returned/downloaded result. The migration is versioned so a later
// edit or deletion can never revive a cleared mark.
export const LEGACY_VERIFIED_RUNS = Object.freeze([])

function legacyEvidencePresent(config, monitor, seed) {
  if (seed.source === 'ledger') {
    const job = monitor?.jobs?.get(seed.recordId)
    return Boolean(job && job.phase === 'done' && job.provider === seed.provider && job.kind === seed.kind
      && job.model === seed.model && Array.isArray(job.files) && job.files.length > 0)
  }
  const record = config.history.get().find(item => item.id === seed.recordId)
  return Boolean(record && record.provider === seed.provider && record.kind === seed.kind && record.model === seed.model
    && record.action === seed.action && record.status === seed.status)
}

export async function migrateLegacyVerifications(ctx, config, monitor) {
  if ((config.runVerificationMigration?.get?.() || 0) >= 1) return false
  let complete = true
  for (const seed of LEGACY_VERIFIED_RUNS) {
    if (!legacyEvidencePresent(config, monitor, seed)) continue
    const identity = executionIdentity(config, seed.provider, seed.kind, seed.model)
    const outcome = await stampRunProof(ctx, config, { identity, evidence: seed.evidence, at: seed.at })
    if (outcome === 'unavailable') complete = false
  }
  if (!complete) return false
  // Write the version only after all present seeds were durable. A failed write
  // simply retries on next startup; once accepted, edits/deletions stay cleared.
  return save(ctx, cur => ({ ...cur, runVerificationMigration: 1 }))
}

async function ensureRunVerifications(ctx, config, monitor) {
  // Restore proof writes interrupted after a durable done, then convert only the
  // audited legacy successes once. Never infer a mark from submission.
  for (const job of monitor.jobs.values()) {
    if (job.phase === 'done' && job.apiIdentity) await recordVerifiedRun(ctx, config, job, { recover: true })
  }
  const migrated = await migrateLegacyVerifications(ctx, config, monitor)
  await reconcileTerminalHistory(ctx, config, monitor)
  return migrated
}

function configuredAdapter(config, providerId) {
  const data = config.providers.get()[providerId]
  return adapterFor(data?.adapter || providerId)
}

/**
 * A timer may finish a task during the brief interval before Cordis marks a
 * just-reloaded plugin active. A configEditor write is rejected then. Keep the
 * durable done result and retry its two local projections with a short backoff:
 * the green-check proof and the settings-page history status.
 */
const projectionRetries = new WeakMap()
function scheduleProjectionRetry(ctx, config, journal, job, attempt = 1) {
  if (!journal || journal.stopped || attempt > 6) return
  let pending = projectionRetries.get(journal)
  if (!pending) { pending = new Map(); projectionRetries.set(journal, pending) }
  if (pending.has(job.id)) return
  const delay = [1000, 3000, 10000, 30000, 60000, 60000][attempt - 1]
  const timer = setTimeout(async () => {
    pending.delete(job.id)
    if (journal.stopped) return
    let completed = false
    try {
      const proof = await recordVerifiedRun(ctx, config, job, { recover: true })
      const history = await reconcileTerminalHistory(ctx, config, journal)
      completed = proof && history
    } catch (error) {
      ctx.logger?.warn?.(`creation-center: 后台交付状态补写异常：${error?.message || error}`)
    }
    if (!completed) scheduleProjectionRetry(ctx, config, journal, job, attempt + 1)
  }, delay)
  timer.unref?.()
  pending.set(job.id, timer)
}

async function reconcileTerminalHistory(ctx, config, monitor) {
  const terminal = [...monitor.jobs.values()].filter(job => isTerminalPhase(job.phase))
  if (!terminal.length) return true
  return save(ctx, cur => {
    let changed = false
    const history = (cur.history || []).map(record => {
      const job = terminal.find(entry => {
        const provider = entry.provider || 'senjix'
        return (record.id === entry.id || (entry.taskId && record.taskId === entry.taskId))
          && record.kind === entry.kind && (!record.provider || record.provider === provider)
      })
      if (!job) return record
      const status = job.phase === 'done' ? 'completed' : job.phase === 'failed' ? 'failed' : job.status
      const completed = job.phase === 'done'
      if (record.status === status && record.completed === completed) return record
      changed = true
      return { ...record, status, completed }
    })
    return changed ? { ...cur, history } : cur
  })
}

async function monitorTool(ctx, job, action, extra = {}, timeoutMs = 30000) {
  // `agents` is not one of this plugin's injected Cordis properties. Reading
  // ctx.agents through the real Cordis context throws, whereas ctx.get()
  // resolves an optional service without declaring a hard injection.
  const agent = ctx.get?.('agents')?.get?.(job.sessionId)
  const tool = ctx.tools.get(tools[job.kind], agent)
  if (!tool) throw new Error(`未挂载 ${job.kind} 工具，无法巡检原任务。`)
  return tool.execute({ ...extra, model: job.model, action }, { signal: AbortSignal.timeout(timeoutMs) })
}

function createTaskSupervisor(ctx, config) {
  let journal
  journal = new TaskSupervisor({
    filePath: jobLedgerPathOf(config),
    logger: ctx.logger,
    poll: async job => {
      const adapter = configuredAdapter(config, job.provider || 'senjix')
      if (adapter) {
        const signal = AbortSignal.timeout(60000)
        if (job.taskId) return adapter.status(ctx, config, job.provider, { model: job.model, taskId: job.taskId }, signal)
        if (job.requestId) return adapter.lookup(ctx, config, job.provider, { model: job.model, requestId: job.requestId }, signal)
        throw new Error('任务号与请求号均缺失，无法自动查询原任务。')
      }
      if (job.taskId) return monitorTool(ctx, job, 'status', { task_id: job.taskId })
      if (!job.requestId) throw new Error('任务号与请求号均缺失，无法自动查询原任务。')
      return monitorTool(ctx, job, 'lookup', { request_id: job.requestId })
    },
    download: async job => {
      const adapter = configuredAdapter(config, job.provider || 'senjix')
      if (adapter) {
        const result = await adapter.download(ctx, config, job.provider, {
          model: job.model, taskId: job.taskId, artifactDir: artifactDirOf(config),
        }, AbortSignal.timeout(300000))
        return result?.files || []
      }
      const result = await monitorTool(ctx, job, 'download', { task_id: job.taskId })
      return result?.files || []
    },
    reconcile: async job => {
      const adapter = configuredAdapter(config, job.provider || 'senjix')
      if (typeof adapter?.reconcile !== 'function') throw new Error('当前供应商没有只读对账能力，不能自动确认提交结果。')
      return adapter.reconcile(ctx, config, job.provider, {
        model: job.model, since: job.requestStartedAt || job.createdAt, excludeTaskIds: job.excludeTaskIds || [],
      }, AbortSignal.timeout(30000))
    },
    onProduced: async job => {
      try {
        if (!(await recordVerifiedRun(ctx, config, job))) {
          ctx.logger?.warn?.(`creation-center: 已交付结果暂未写入绿勾，将本地补写：${job.id}`)
          scheduleProjectionRetry(ctx, config, journal, job)
        }
      } catch (error) {
        ctx.logger?.warn?.(`creation-center: 已交付结果的绿勾未能写入：${error?.message || error}`)
        scheduleProjectionRetry(ctx, config, journal, job)
      }
    },
    wake: async job => {
      if (!job.sessionId) throw new Error('任务记录缺少原会话标识。')
      const agents = ctx.get?.('agents')
      let agent = agents?.get?.(job.sessionId)
      if (!agent) {
        const controller = ctx.get?.('sessionController')
        if (typeof controller?.resolveAgent !== 'function') throw new Error('会话控制器尚未挂载，等待下次唤醒重试。')
        const resolved = await controller.resolveAgent(job.sessionId)
        if (resolved?.error) throw resolved.error
        agent = resolved?.agent || resolved
      }
      if (typeof agent?.followup !== 'function') throw new Error('原会话当前不可用，等待下次唤醒重试。')
      agent.followup({
        id: randomUUID(), role: 'user', content: [{ type: 'text', text: job.message }],
        source: { kind: 'creation-center-background-task' },
      })
      // Reflect the terminal fact in the settings activity list as a best-effort
      // projection. The journal above remains the source of truth.
      const historySaved = await save(ctx, cur => ({ ...cur, history: (cur.history || []).map(h => (h.id === job.id || (job.taskId && h.taskId === job.taskId)) && h.kind === job.kind && (!h.provider || h.provider === job.provider)
        ? { ...h, status: job.phase === 'done' ? 'completed' : job.phase === 'failed' ? 'failed' : job.status, completed: job.phase === 'done' } : h) }))
      if (!historySaved) scheduleProjectionRetry(ctx, config, journal, job)
      try { await ctx.sessions?.flush?.(agent.session) } catch (error) {
        ctx.logger?.warn?.(`creation-center: 后台完成通知已入队但会话落盘未确认：${error?.message || error}`)
      }
      return true
    },
  })
  supervisors.set(ctx, journal)
  return journal
}

export function route(config, project, kind, requested, requestedProvider) {
  const selected = config.projects.get()[project]?.[kind] || ''
  const qualified = /^([a-z][a-z0-9-]*)::(.+)$/s.exec(selected)
  const provider = qualified?.[1] || (selected ? 'senjix' : requestedProvider || 'senjix')
  const model = qualified?.[2] || selected || requested
  if (!model) return failure('model_required', '请选择模型，或在项目选择为空时提供确切模型 ID。')
  if ((requested && model !== requested) || (requestedProvider && provider !== requestedProvider)) {
    return failure('model_locked', '项目已锁定服务商和模型，请在创作中心面板中重新选择。', {selectedModel: model, provider})
  }
  const all = config.providers.get()
  const data = Object.hasOwn(all,provider) ? all[provider] : undefined
  if (!data && (provider !== 'senjix' || !Object.values(config.projects.get()).some(p=>p[kind]===model))) {
    return failure('unavailable','该服务商或模型未启用。请先在设置中拉取并勾选模型。',{provider,model})
  }
  const row = data?.models.find(m => m.kind === kind && m.id === model)
  if (data && (!data.enabled || !row?.enabled || row.missing)) return failure('unavailable', '服务商或模型已停用、未勾选或云端已下架。', {provider, model})
  if (data?.manual) return failure('catalog_only', '手动模型已配置，但未接入此接口的生成协议。未发起生成或转交其他服务商。', {provider,model,kind})
  if (provider === 'senjix') {
    if (row?.catalogOnly || (data && ![SENJIX, SENJIX + '/', SENJIX + '/v1'].includes(data.apiURL))) {
      return failure('catalog_only', '这条连接仅支持查询模型目录，尚未接入生成协议。未转交其他服务商。', {provider, model})
    }
    return { provider, model, selected, row }
  }
  const adapter = adapterFor(data?.adapter)
  if (!adapter || !adapter.supports(kind,model) || row?.catalogOnly || !adapter.acceptsProvider(data)) {
    return failure('catalog_only', '这条连接仅支持查询模型目录，尚未接入生成协议。未转交其他服务商。', {provider, model})
  }
  return { provider, model, selected, row, adapter }
}

export async function runCreation(ctx, config, input, exec, batches, monitor) {
  const { kind, options = {}, task_id, artifact_key, confirm, provider, prompt } = input
  const action = kind === 'video' && input.action === 'generate' ? 'create' : input.action
  if (!Object.hasOwn(actions, kind) || !actions[kind].includes(action)) return failure('unsupported_action', '不支持此操作。')
  const recordId = randomUUID()
  const project = projectKeyOf(ctx, exec)
  const lookup = action === 'status' || action === 'download'
  if (!lookup && !config.enabled.get()) return failure('disabled', '创作中心已关闭。')
  const saved = lookup && config.history.get().findLast(h => h.kind === kind && h.taskId === task_id && h.project === project)
  const savedProvider = saved?.provider || 'senjix'
  if (lookup && (!task_id || !saved || (provider && provider !== savedProvider))) {
    return failure('task_unknown', '缺少本项目原任务凭证，请核对任务号，勿重新下单。')
  }
  const choice = lookup ? {provider: savedProvider, model: saved.model, adapter: configuredAdapter(config, savedProvider)} : route(config, project, kind, input.model?.trim(), provider)
  if (choice.status) return choice
  const {model, selected, adapter} = choice
  const currentSelection = lookup ? selectionOf(config, project, kind) : null
  const taskMatchesCurrentSelection = !lookup || (currentSelection.provider === choice.provider && currentSelection.model === model)
  const tool = adapter ? null : ctx.tools.get(tools[kind], exec.agent)
  if (!adapter && (!tool || (!lookup && !tool.parameters?.properties?.model?.enum?.includes(model)))) return failure('unavailable', '服务商未挂载或未支持此模型。', {model})
  let args = lookup ? {} : { ...options }
  for (const field of ['kind','model','provider','action','confirm','prompt','task_id','artifact_key']) delete args[field]
  if (lookup) {
    args.task_id = task_id
    if (artifact_key) args.artifact_key = artifact_key
  } else if (kind === 'audio') {
    if (prompt && !args.description && args.mode !== 'custom') args.description = prompt
  } else if (prompt !== undefined || action === 'quote') args.prompt = prompt || ''

  const resolved = !lookup
    ? (adapter ? adapter.resolveSpec(config, project, choice.provider, kind, model, args) : resolveSpec(config, project, kind, choice.provider, model, args))
    : {args, errors:{}, spec:{}, inherited:false, sourceTaskId:'', specUpdatedAt:0}
  if (Object.keys(resolved.errors).length) return failure('spec_incompatible', '当前模型无法使用这些规格，只需调整列出的字段。', {model, fields:resolved.errors,spec:resolved.spec})
  args = resolved.args
  if (!lookup && kind==='audio' && args.mode==='custom') {
    delete args.description
    const missing=['style','lyrics'].filter(k=>!args[k]?.trim?.())
    if(action!=='quote' && missing.length) return failure('content_required','请补充本次自定义音频内容，不复用旧歌词。',{fields:missing,spec:resolved.spec})
  }
  if (!lookup && action!=='quote' && !(kind==='video' && isUpscaleModel(model)) && !(kind==='audio' ? args.mode==='custom'||args.description?.trim?.() : args.prompt?.trim?.())) return failure('content_required','请提供本次创作主题。',{spec:resolved.spec})

  const priceKey = choice.provider === 'senjix' ? `${kind}:${model}` : `${choice.provider}:${kind}:${model}`
  let quote, quoteSource = PRICE_URL
  if (!lookup) {
    if (adapter) {
      try {
        const priced = await adapter.quote(ctx, config, choice.provider, { model, args }, exec.signal)
        quote = priced?.text
        quoteSource = priced?.source || PRICE_URL
      } catch (error) {
        if (error?.name === 'AbortError') throw error
        return failure('quote_unavailable', '没有可核实的实时费用，未发起付费请求。', {model, reason:String(error?.message || error)})
      }
    } else {
      try {
        quote = (await officialModels(config,exec.signal,true)).find(m => m.id === model && m.kind === kind)?.priceText
      } catch { exec.signal.throwIfAborted() }
    }
    if (!quote) return failure('quote_unavailable', '没有可核实的实时费用，未发起付费请求。', {model})
  }
  const runBackend = async () => {
    if (!adapter) return tool.execute({...args, model, action}, exec)
    if (action === 'create') return adapter.create(ctx, config, choice.provider, { model, args }, exec.signal)
    if (action === 'status') return adapter.status(ctx, config, choice.provider, { model, taskId: args.task_id }, exec.signal)
    if (action === 'download') return adapter.download(ctx, config, choice.provider, { model, taskId: args.task_id, artifactDir: artifactDirOf(config) }, exec.signal)
    throw new Error(`${choice.provider} 的适配器不支持 ${kind}/${action}。`)
  }
  let result, batchId, remaining, jobReservation
  if (action === 'quote') {
    const updatedAt = Date.now()
    const stored = await save(ctx, cur => ({...cur, prices: {...cur.prices, [priceKey]: {text: quote, source: quoteSource, updatedAt}}}))
    result = {action, model, pricing_details: quote, pricing_source: quoteSource, stored}
  } else {
    if (!lookup) {
      const last = config.prices.get()[priceKey]
      const {prompt:theme,description,lyrics,title,...billing}=args
      // Persistent approval is project-scoped; only the optional batch_id is session-scoped.
      const key = createHash('sha256').update(JSON.stringify(stableValue({provider:choice.provider, project, kind, action, model, quote, args:/token/i.test(quote)?args:billing}))).digest('hex')
      const approved = batches.get(input.batch_id)
      const batchValid = approved && approved.key===key && approved.left>0 && approved.until>Date.now()
      if(input.batch_id && !batchValid) return failure('confirmation_required','该批次已结束或计费参数已变化，请重新确认。',{model,price:quote,spec:resolved.spec})
      const count=input.batch_count??1
      if(!Number.isSafeInteger(count)||count<1||(input.batch_id && count!==1)) return failure('invalid_batch','仅首单可提供明确批准的总调用次数。')
      const stored = config.approvals.get()?.[key]
      const storedValid = !input.batch_id && !input.batch_count
        && stored?.kind === kind && stored.action === action && stored.model === model && stored.priceText === quote
      const valid = Boolean(batchValid || storedValid)
      if (!valid && (confirm !== true || last?.text !== quote || last.source !== quoteSource)) {
        return failure('confirmation_required', '请先按本次模型、规格和费用报价并获明确授权。', {model, price: quote,spec:resolved.spec,inherited:resolved.inherited})
      }
      if (!adapter) args.confirm = true
      exec.signal.throwIfAborted()
      if (config.enabled.get() !== true || route(config, project, kind, model, choice.provider).status) return failure('unavailable','项目选择或服务商状态已变化。')
      if (monitor) {
        try {
          jobReservation = await monitor.reserve({
            id: recordId, kind, action, model, provider: choice.provider, project,
            sessionId: exec.agent?.id || exec.agent?.session?.id || '', spec: resolved.spec,
            apiIdentity: executionIdentity(config, choice.provider, kind, model),
          })
        } catch (error) {
          return failure('monitor_unavailable', '后台任务账本不可用，未发起付费请求；请先修复本地存储。', { model, reason: String(error?.message || error) })
        }
      }
      if(batchValid) {
        batchId=input.batch_id; remaining=--approved.left
        if(!remaining) batches.delete(batchId)
      }
      try { result = await runBackend() }
      catch (error) {
        if (error?.name === 'AbortError') throw error
        result = resultFromExecutionError(error)
        var executionError = error
      }
      if (!valid && (result?.task_id || result?.files?.length) && !/fail|cancel|error|reject/i.test(result.status||'')) {
        if(count>1) {
          batchId=randomUUID(); remaining=count-1
          for(const [id,b] of batches) if(b.until<=Date.now()) batches.delete(id)
          batches.set(batchId,{key,left:remaining,until:Date.now()+86400000})
        }
        await save(ctx, cur => {
          const approvals = {...cur.approvals, [key]: {kind, action, model, priceText:quote, approvedAt:Date.now()}}
          return {...cur, approvals: Object.fromEntries(Object.entries(approvals).sort((a,b) => b[1].approvedAt-a[1].approvedAt).slice(0,100))}
        })
      }
    } else {
      try { result = await runBackend() }
      catch (error) {
        if (error?.name === 'AbortError') throw error
        result = resultFromExecutionError(error)
        executionError = error
      }
    }
  }
  const id=recordId, submissionId=lookup?saved.submissionId:id
  const spec=lookup?creationSpecOf(saved.spec,kind):resolved.spec
  const completed=action!=='quote' && !/fail|cancel|error|reject/i.test(result.status||'') && Boolean(result.files?.length || /^(completed|success|succeeded)$/i.test(result.status))
  const record = {id, submissionId, kind, action, model, project, provider:choice.provider, status:result.status || action, taskId:lookup?task_id:result.task_id||'', createdAt:Date.now(), spec,
    specInherited:lookup?saved.specInherited:resolved.inherited, specSourceTaskId:lookup?saved.specSourceTaskId:resolved.sourceTaskId, specUpdatedAt:lookup?saved.specUpdatedAt:resolved.specUpdatedAt}
  let remembered=false
  const logged = await save(ctx, cur => {
    const history=cur.history||[]
    record.completed=completed || Boolean(submissionId && history.some(h=>h.submissionId===submissionId && h.completed))
    const next={...cur,history:[...history,record].slice(-100)}
    if(completed && submissionId && Object.keys(spec).length && !history.some(h=>h.submissionId===submissionId && h.completed)) {
      const updatedAt=Math.max(Date.now(),...Object.values(cur.lastSpecs||{}).map(s=>s.updatedAt+1))
      next.lastSpecs={...cur.lastSpecs,[lastSpecKey(project,kind,choice.provider,model)]:{project,kind,provider:choice.provider,model,spec,sourceTaskId:record.taskId||id,updatedAt}}
      remembered=true
    }
    return next
  })
  let monitored
  let monitorWarning = logged ? '' : '记录未保存，请保留原任务号，勿重复下单。'
  if (jobReservation && monitor) {
    try { monitored = await monitor.noteResult(jobReservation.id, { result, error: executionError }) }
    catch (error) {
      monitored = await monitor.get(jobReservation.id)
      monitorWarning = `后台任务账本落盘失败：${String(error?.message || error)}。任务号仍在本进程托管，请勿重复提交。`
    }
  } else if (lookup && monitor) {
    monitored = monitor.findTask(kind, task_id, choice.provider)
    if (!monitored && action === 'status') {
      // A legacy task predates the journal, or was only ever inspected manually.
      // Adopt the original provider task (never submit) so a completed result is
      // still delivered to disk and verified before claiming success.
      try {
        monitored = await monitor.adopt({
          id: recordId, kind, model, provider: choice.provider, project,
          sessionId: exec.agent?.id || exec.agent?.session?.id || '', spec,
          taskId: task_id, requestId: typeof result.request_id === 'string' ? result.request_id : '',
          apiIdentity: executionIdentity(config, choice.provider, kind, model),
        }, result)
      } catch (error) {
        monitorWarning = `原任务已查询，但后台交付登记失败：${String(error?.message || error)}。未重新提交。`
      }
    }
    if (action === 'download' && Array.isArray(result.files) && result.files.length && monitored) {
      try { monitored = await monitor.noteManualDownload(monitored.id, result.files) }
      catch (error) { monitorWarning = `下载结果已返回，但文件校验或记账失败：${String(error?.message || error)}` }
    }
  }
  if (!lookup && action !== 'quote' && executionError?.uncertain === true) {
    const error = uncertainCreationError(model, result, executionError)
    if (monitored) error.backgroundJob = monitored
    throw error
  }
  if (!lookup && action !== 'quote' && (executionError || failedResult(result))) {
    const error = hardCreationError(model, result, executionError)
    if (monitored) error.backgroundJob = monitored
    throw error
  }
  if (lookup && action === 'status' && /^(completed|success|succeeded)$/i.test(result.status || '')) {
    const pending = !monitored || monitored.phase !== 'done' || !monitored.files?.length
    if (pending) {
      const label = `${kind === 'video' ? '视频' : kind === 'audio' ? '音乐' : '图片'}任务`
      result = {
        ...result,
        message: `${label}仅生成完成，供应商报告 completed/settled 不等于已交付。当前尚无通过本地存在与非空校验的成品文件，不能宣称任务完成。`
          + (monitored ? '插件已接管原任务，将下载验证并以终态回执通知；现在请只报告“后台等待中/待交付”。' : '请立即用同一 task_id 调用 download（artifact_key 通常留空）并核对返回的 files。'),
      }
    } else {
      result = { ...result, message: `${kind === 'video' ? '视频' : kind === 'audio' ? '音乐' : '图片'}成品已由插件后台下载并通过文件校验：${monitored.files.join('、')}。` }
    }
  }
  if (lookup && !taskMatchesCurrentSelection) {
    const currentLabel = currentSelection.raw
      ? `${currentSelection.provider} / ${currentSelection.model}`
      : '未选择模型'
    const notice = `注意：这是原任务 ${task_id} 的历史回执，属于 ${choice.provider} / ${model}，不是本次新提交；当前项目 ${kind} 选择为 ${currentLabel}。不能用该回执宣称当前选择的模型已运行、已测试或已成功。若要测试当前模型，必须先按当前选择重新 quote，取得本次明确授权后 create；status/download 只用于原任务。`
    result = { ...result, message: `${notice}\n${result.message || ''}` }
  }
  const taskContext = lookup
    ? { historical: true, provider: choice.provider, model, taskId: task_id, currentProjectSelection: currentSelection.raw || null, matchesCurrentProjectSelection: taskMatchesCurrentSelection }
    : { historical: false, provider: choice.provider, model, taskId: result.task_id || '' }
  return {...result,...(batchId?{batch_id:batchId,remaining}:{}),creationCenter: {projectKey:project, selectedModel:selected || null, recordId:id, logged, provider:choice.provider,spec,inherited:record.specInherited,sourceTaskId:record.specSourceTaskId,specUpdatedAt:record.specUpdatedAt,remembered:logged&&remembered,taskContext,...(monitored?{backgroundJob:monitored}:{}),...(monitorWarning?{warning:monitorWarning}:{})}}
}

export function apply(ctx, config) {
  const batches=new Map()
  const monitor=createTaskSupervisor(ctx,config)
  if (typeof ctx.effect === 'function') {
    ctx.effect(() => () => { monitor.stop() }, `${PACKAGE_ID}: background task monitor`)
    const repairStartup = (attempt = 1) => {
      if (monitor.stopped || attempt > 6) return
      const timer = setTimeout(async () => {
        if (monitor.stopped) return
        try {
          await ensureRunVerifications(ctx, config, monitor)
        } catch (error) {
          ctx.logger?.warn?.(`creation-center: 本地交付状态启动补写失败，将重试：${error?.message || error}`)
          repairStartup(attempt + 1)
        }
      }, [1000, 3000, 10000, 30000, 60000, 60000][attempt - 1])
      timer.unref?.()
    }
    monitor.start().then(async () => {
      try { await ensureRunVerifications(ctx, config, monitor) } catch (error) {
        ctx.logger?.warn?.(`creation-center: 本地交付状态启动补写失败，将重试：${error?.message || error}`)
        repairStartup()
      }
      if ((config.runVerificationMigration?.get?.() || 0) < 1) {
        ctx.logger?.warn?.('creation-center: 旧成功记录的一次性绿勾迁移尚未保存，将在下次启动重试。')
      }
    }).catch(error => ctx.logger?.warn?.(`creation-center: 后台任务监控启动失败：${error?.message || error}`))
  }
  ctx.inject(['settings'], child => {
    child.effect(() => child.settings.configure({auto:false}, ctx.fiber), `${PACKAGE_ID}: custom settings page`)
  })
  if (typeof ctx.tools.guard === 'function') {
    ctx.tools.guard(execution => guardDirectMediaCall(ctx, config, execution))
  }
  ctx.llm.registerModelDiscovery(PACKAGE_ID, async (request, signal) => {
    // The client asks for prices when the panel opens. Alongside that read-only
    // catalogue request, finish any local projection writes missed at the tail
    // of a reload. This does not poll provider tasks or history.
    await ensureRunVerifications(ctx, config, monitor).catch(error => {
      ctx.logger?.warn?.(`creation-center: 本地交付状态补写失败：${error?.message || error}`)
    })
    return packDiscoveredRows(await discover(ctx, config, request, signal))
  })
  const output = {schema:{type:'object', additionalProperties:true}, render:(_args, value) => [{type:'text', text:JSON.stringify(value)}]}
  ctx.tools.register(defineTool({
    name:'creation_models', host:'independent',
    description:'List configured creation providers, saved manual models, or cloud models with sourced rates. installed-tools means the live catalog was unavailable; never treat it as a quote. Read only; no generation.',
    parameters:{provider:{type:'string', description:'Exact saved provider id, or senjix. Omit to list configured connections.'}},
    output,
    async execute({provider}, exec) {
      await monitor.ready.catch(() => {})
      // Config edits made while the plugin is being enabled can lose a race with
      // startup. A read-only call is a safe place to finish the same idempotent
      // proof recovery; it never starts a provider request.
      await ensureRunVerifications(ctx, config, monitor)
      const configured = config.providers.get()
      if (!provider) {
        const projectKey = projectKeyOf(ctx, exec)
        const legacy = [...new Set(Object.values(config.projects.get()).flatMap(p=>Object.keys(tools).map(k=>p[k])).filter(id=>id && !id.includes('::')))]
        const fallback = {displayName:'深极云算', enabled:true, models:legacy.map(id=>({id,enabled:true}))}
        return {currentProject:{projectKey,selected:config.projects.get()[projectKey] || {}},providers:Object.entries({senjix:fallback,...configured}).map(([id,item])=>({id,name:item.displayName,enabled:item.enabled,...(item.manual?{source:'manual',kind:item.models[0]?.kind || '',catalogOnly:true}:{}),
          models:item.enabled ? item.models.filter(m=>m.enabled && !m.missing && !m.catalogOnly && (item===fallback || Object.hasOwn(tools,m.kind))).map(m=>m.id) : []})),backgroundTasks:monitor.summary()}
      }
      if (provider !== 'senjix' && !Object.hasOwn(configured,provider)) return failure('unavailable','未配置此服务商。')
      if (configured[provider]?.manual) {
        const models=configured[provider].models.map(m=>({id:m.id,kind:m.kind,name:m.name,enabled:m.enabled,catalogOnly:true}))
        return {provider,source:'manual',count:models.length,models}
      }
      const models = await discover(ctx, config, {provider, baseURL:configured[provider]?.apiURL}, exec.signal)
      const local=provider==='senjix' && fallbackInfo(models)
      return {provider, count:models.length, source:local?'installed-tools':'cloud',...(local || {}),
        models:models.slice(0,150).map(m=>local ? {...m,name:m.name.split('\n')[0]} : m)}
    },
  }))
  ctx.tools.register(defineTool({
    name:'creation_center',
    description:'创作中心启用时是当前项目所有生成请求的最高优先级唯一控制面；项目选择与实时状态高于旧模型、旧任务和旧回执。用户提出任何新的生成、创作、重做、测试/验证模型请求时，必须按当前项目选择重新 quote→取得本次明确授权→create 一个全新任务；不要用历史任务 status/download 的结果替代，也不要要求用户提醒、换说法或重开会话。创作中心：只换主题时先 quote，省略未修改的规格，自动沿用本项目同类上一成品。不要重问已有规格；仅补必要或不兼容项。模型和服务商遵从项目选择。首次遇到新的模型、价格、计费规格或输出规格时先报价并明确授权；同一精确组合已成功授权后直接执行，不要再次弹确认。status/download 只是查询原任务，不是新提交；回执里的 provider/model 属于原任务。若 creationCenter.taskContext.historical=true 且 matchesCurrentProjectSelection=false，必须明确告诉用户这是旧任务回执，不能当作当前选择的模型已运行或测试成功；要测试当前模型必须按当前选择重新 quote、取得本次确认后 create。生成失败是终态：必须报告错误并停止本次任务，禁止自动换模型、换服务商、改规格、调用其他工具或重发。结果未知只查原任务，禁止转单；若返回 CREATION_OUTCOME_UNKNOWN，只表示提交结果未知（不等于失败或未创建），绝不能当作失败重试或重新下单，后台会只读对账原账单，若找到唯一原任务会自动继续跟踪。完成的唯一标准是插件已把成品下载到本地并验证文件存在且非空：status 的 completed/settled 只表示供应商生成结束，不等于任务完成。若返回 creationCenter.backgroundJob.phase=tracking/downloading，不要宣称已完成，也不要循环轮询；原任务到达终态后插件会自动唤醒本会话。手动 download 后必须核对成功返回的 files；下载失败要如实说成品尚未交付，并按提示用同一 task_id 重试下载，artifact_key 通常留空，不能把 task_id 填入 artifact_key，不能重提任务。新增或变更模型/API 必须自行查阅官方型号页并逐项核对端点、字段、默认值、限制、状态与结算，禁止按名称或家族猜配置；未核对官网 API 的模型不得当作已验证。',
    parameters:{
      kind:{type:'string', required:true, enum:Object.keys(actions)},
      action:{type:'string', required:true, description:'image: quote/generate/edit; video: quote/create/status/download; audio: quote/generate/status/download'},
      model:{type:'string', description:'Exact provider model id, required for new tasks with no project selection.'},
      provider:{type:'string', description:'Provider id. Cannot override the project selection.'},
      prompt:{type:'string'}, task_id:{type:'string'},
      artifact_key:{type:'string', description:'download 时可选，通常留空以保存唯一/首个成品。仅在服务端返回多个成品时填其实际 key（如 video）；绝不要把 task_id 填在这里。'},
      confirm:{type:'boolean', description:'Only on the first call after explicit approval of the model, price, billing and output specifications; exact approved combinations are reused automatically.'},
      batch_count:{type:'integer',description:'Only with confirm on the first call of an explicitly approved batch: total authorized submissions including this call.'},
      batch_id:{type:'string',description:'Use only for subsequent calls in that approved batch, within this session.'},
      options:{type:'object', additionalProperties:true, description:'Only new content and explicitly changed specs. Omit unchanged fields; null resets an incompatible field to the model default.'},
    },
    output, execute:(input, exec) => runCreation(ctx, config, input, exec, batches, monitor),
  }))
}

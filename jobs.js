import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

// The durable journal is intentionally separate from plugin settings. Settings belong
// to the UI, while this file is the host-side source of truth for unfinished work.
export const LEDGER_VERSION = 1
const ACTIVE_PHASES = new Set(['submitting', 'reconciling', 'tracking', 'downloading'])
const TERMINAL_PHASES = new Set(['done', 'failed', 'attention'])
const FAILED_STATES = new Set(['failed', 'error', 'cancelled', 'canceled', 'rejected', 'refunded'])
const DONE_STATES = new Set(['completed', 'success', 'succeeded'])

export function defaultJobLedgerPath(env = process.env) {
  const profile = env.DSH_PROFILE_DIR || (env.DSH_HOME
    ? path.join(env.DSH_HOME, 'profiles', env.DSH_PROFILE || 'desktop')
    : path.join(os.homedir(), '.dsh', 'profiles', 'desktop'))
  return path.join(profile, 'data', 'creation-center', 'jobs.json')
}

export function isTerminalPhase(phase) {
  return TERMINAL_PHASES.has(phase)
}

function errorView(error) {
  if (!error) return null
  if (typeof error === 'string') return { message: error.slice(0, 4000) }
  const out = {}
  for (const key of ['code', 'hint_code', 'message', 'type', 'httpStatus', 'providerCode', 'requestId', 'causeCode', 'stage']) {
    const value = error[key]
    if (typeof value === 'string' && value) out[key] = value.slice(0, 2000)
    else if (typeof value === 'number' && Number.isFinite(value)) out[key] = value
  }
  if (error.uncertain === true) out.uncertain = true
  if (!Object.keys(out).length) out.message = String(error).slice(0, 4000)
  return out
}

function billingView(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const out = {}
  for (const [key, raw] of Object.entries(value)) {
    if (typeof raw === 'string') out[key] = raw.slice(0, 500)
    else if (typeof raw === 'number' && Number.isFinite(raw)) out[key] = raw
    else if (typeof raw === 'boolean') out[key] = raw
  }
  return Object.keys(out).length ? out : null
}

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value))
}

function apiIdentityView(value) {
  if (!value || typeof value !== 'object') return null
  const keys = ['provider', 'kind', 'model', 'apiURL', 'adapter', 'apiKeyRef']
  if (!keys.every(key => typeof value[key] === 'string')) return null
  // Non-secret route identity: reference names only, never credential values.
  return Object.fromEntries(keys.map(key => [key, value[key]]))
}

/**
 * Public, JSON-safe view of a ledger entry. Do not add properties whose value may be
 * undefined: this object is returned through a DSH tool whose output must be lossless JSON.
 */
export function publicJob(job) {
  const out = {
    id: job.id,
    kind: job.kind,
    action: job.action,
    model: job.model,
    provider: job.provider || 'legacy-unbound',
    project: job.project || '',
    sessionId: job.sessionId || '',
    spec: clone(job.spec || {}),
    phase: job.phase,
    status: job.status,
    files: [...(job.files || [])],
    pollAttempts: job.pollAttempts || 0,
    pollFailures: job.pollFailures || 0,
    downloadAttempts: job.downloadAttempts || 0,
    downloadFailures: job.downloadFailures || 0,
    wakeAttempts: job.wakeAttempts || 0,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    notifiedAt: job.notifiedAt || 0,
  }
  if (job.taskId) out.taskId = job.taskId
  if (job.requestId) out.requestId = job.requestId
  if (Number.isInteger(job.progress)) out.progress = job.progress
  if (job.error) out.error = clone(job.error)
  if (job.billing) out.billing = clone(job.billing)
  if (job.requestStartedAt) out.requestStartedAt = job.requestStartedAt
  if (job.reconcileAttempts) out.reconcileAttempts = job.reconcileAttempts
  if (job.reconciledAt) out.reconciledAt = job.reconciledAt
  if (job.reconciledFrom) out.reconciledFrom = job.reconciledFrom
  if (job.reconcileCandidates?.length) out.reconcileCandidates = [...job.reconcileCandidates]
  if (job.lastReconcileError) out.lastReconcileError = clone(job.lastReconcileError)
  if (job.recordFile) out.recordFile = job.recordFile
  if (job.delivery) out.delivery = job.delivery
  if (job.lastPollError) out.lastPollError = clone(job.lastPollError)
  if (job.lastDownloadError) out.lastDownloadError = clone(job.lastDownloadError)
  if (job.wakeError) out.wakeError = clone(job.wakeError)
  if (job.nextCheckAt) out.nextCheckAt = job.nextCheckAt
  if (job.attentionReason) out.attentionReason = job.attentionReason
  if (apiIdentityView(job.apiIdentity)) out.apiIdentity = apiIdentityView(job.apiIdentity)
  return out
}

export function backgroundTaskMessage(job) {
  const label = `${job.kind}/${job.action}`
  const lines = [job.phase === 'done' ? '【创作中心后台任务已完成】' : job.phase === 'failed' ? '【创作中心后台任务失败】' : '【创作中心后台任务需要核对】',
    `后台记录：${job.id}`, `类型：${label}`, `模型：${job.model}`]
  if (job.taskId) lines.push(`原任务号：${job.taskId}`)
  if (job.requestId) lines.push(`请求号：${job.requestId}`)
  lines.push(`最终状态：${job.status}`)
  if (job.billing?.state) lines.push(`结算：${job.billing.state}`)
  if (job.phase === 'done') {
    lines.push('已由插件后台核验并下载成品：', ...(job.files || []).map(file => `- ${file}`), '此任务已经真正结束。请根据上面的文件向用户汇报结果，不要再次提交或重新生成。')
  } else if (job.phase === 'failed') {
    const reason = job.error?.message || job.error?.code || '供应商返回失败终态。'
    lines.push(`失败原因：${reason}`, '系统已按规则停止，未自动重试、换模型、换服务商或重发。请如实告知用户并保留原任务号；不要再次提交。')
  } else {
    lines.push(job.attentionReason || '提交结果或任务号尚未确认。', '系统不会自动重发。请先核对原任务、请求号和生成记录，再决定下一步。')
  }
  return lines.join('\n')
}

/**
 * Host-side task supervisor. Node timers and fetches keep running independently of
 * the model turn. Every mutation is persisted before the public method resolves.
 */
export class TaskSupervisor {
  constructor(options = {}) {
    this.options = options
    this.filePath = options.filePath || defaultJobLedgerPath()
    this.now = options.now || (() => Date.now())
    this.setTimer = options.setTimer || ((fn, ms) => { const timer = setTimeout(fn, ms); timer.unref?.(); return timer })
    this.clearTimer = options.clearTimer || clearTimeout
    this.baseDelayMs = options.baseDelayMs || 5000
    this.maxDelayMs = options.maxDelayMs || 60000
    this.reconcileWindowMs = options.reconcileWindowMs || 5 * 60 * 1000
    this.wakeRetryMs = options.wakeRetryMs || 5000
    this.maxWakeRetryMs = options.maxWakeRetryMs || 5 * 60 * 1000
    this.jobs = new Map()
    this.started = false
    this.stopped = false
    this.dirty = false
    this.timer = undefined
    this.tickRunning = false
    this.lastPersistError = ''
    this.loadWarning = ''
    this._tail = Promise.resolve()
    this.ready = this._load()
  }

  async _load() {
    let text
    try { text = await fs.readFile(this.filePath, 'utf8') } catch (error) {
      if (error?.code === 'ENOENT') return this
      throw error
    }
    try {
      const data = JSON.parse(text)
      if (!data || data.version !== LEDGER_VERSION || !data.jobs || typeof data.jobs !== 'object' || Array.isArray(data.jobs)) {
        throw new Error('任务账本格式不受支持。')
      }
      for (const [key, raw] of Object.entries(data.jobs)) {
        if (!raw || typeof raw !== 'object' || raw.id !== key || typeof raw.kind !== 'string' || typeof raw.phase !== 'string') {
          throw new Error(`任务账本记录无效：${key}`)
        }
        const job = clone(raw)
        for (const field of ['taskId', 'requestId', 'recordFile', 'lastCheckedAt', 'lastDownloadError', 'wakeError', 'attentionReason']) if (job[field] === undefined) job[field] = field === 'taskId' || field === 'requestId' || field === 'recordFile' || field === 'attentionReason' ? '' : null
        for (const field of ['files', 'billing', 'error']) if (job[field] === undefined) job[field] = field === 'files' ? [] : null
        for (const field of ['pollAttempts', 'pollFailures', 'downloadAttempts', 'downloadFailures', 'wakeAttempts', 'notifiedAt', 'nextCheckAt']) if (!Number.isFinite(job[field])) job[field] = 0
        for (const field of ['requestStartedAt', 'reconcileAttempts', 'reconciledAt']) if (!Number.isFinite(job[field])) job[field] = 0
        for (const field of ['lastReconcileError', 'reconcileCandidates']) if (job[field] === undefined) job[field] = field === 'reconcileCandidates' ? null : null
        if (job.reconciledFrom === undefined) job.reconciledFrom = ''
        this.jobs.set(key, job)
      }
    } catch (error) {
      // Never overwrite a damaged journal. Keep it for recovery and start with an empty in-memory table.
      const archived = `${this.filePath}.corrupt-${this.now()}`
      try { await fs.rename(this.filePath, archived) } catch {}
      this.loadWarning = `任务账本读取失败，原文件已另存为 ${archived}：${error?.message || error}`
      this.jobs = new Map()
      this.options.logger?.warn?.(this.loadWarning)
    }
    return this
  }

  _enqueue(work) {
    const run = this._tail.then(work)
    this._tail = run.catch(() => {})
    return run
  }

  async _persist() {
    const body = JSON.stringify({ version: LEDGER_VERSION, updatedAt: this.now(), jobs: Object.fromEntries(this.jobs) }, null, 2) + '\n'
    await fs.mkdir(path.dirname(this.filePath), { recursive: true })
    const temp = `${this.filePath}.${process.pid}.${randomUUID()}.tmp`
    let handle
    try {
      handle = await fs.open(temp, 'w')
      await handle.writeFile(body, 'utf8')
      await handle.sync()
      await handle.close()
      handle = undefined
      await fs.rename(temp, this.filePath)
      this.dirty = false
      this.lastPersistError = ''
    } catch (error) {
      this.dirty = true
      this.lastPersistError = String(error?.message || error)
      try { await handle?.close() } catch {}
      try { await fs.unlink(temp) } catch {}
      throw error
    }
  }

  async start() {
    await this.ready
    if (this.stopped) return
    this.started = true
    // A process that died mid-submit left a reservation. Mark it attention-only;
    // we must never misclassify it as failed or automatically submit again.
    await this._enqueue(async () => {
      let changed = false
      for (const job of this.jobs.values()) {
        if (job.phase === 'submitting') {
          job.phase = 'attention'
          job.status = 'unknown'
          job.attentionReason = '上次提交在收到任务号前中断；缺少可查询的任务号或请求号，未自动重发，请在生成记录中核对。'
          job.nextCheckAt = this.now()
          job.updatedAt = this.now()
          changed = true
        }
      }
      if (changed) await this._saveOrNote()
    })
    this._schedule()
  }

  stop() {
    this.stopped = true
    this.started = false
    if (this.timer !== undefined) this.clearTimer(this.timer)
    this.timer = undefined
  }

  async _saveOrNote() {
    try { await this._persist(); return true } catch (error) {
      this.options.logger?.warn?.(`creation-center 任务账本写入失败：${error?.message || error}`)
      return false
    }
  }

  _schedule() {
    if (!this.started || this.stopped) return
    if (this.timer !== undefined) this.clearTimer(this.timer)
    this.timer = undefined
    const now = this.now()
    let next = Infinity
    for (const job of this.jobs.values()) {
      if (job.phase === 'submitting') continue // The in-flight tool call owns this entry until noteResult().
      if (job.nextCheckAt && (ACTIVE_PHASES.has(job.phase) || (isTerminalPhase(job.phase) && !job.notifiedAt))) next = Math.min(next, job.nextCheckAt)
    }
    if (!Number.isFinite(next)) return
    this.timer = this.setTimer(() => {
      this.timer = undefined
      this.tick().catch(error => this.options.logger?.warn?.(`creation-center 后台巡检异常：${error?.message || error}`))
    }, Math.max(0, next - now))
  }

  async reserve(draft) {
    await this.ready
    if (this.stopped) throw new Error('后台任务监控已停止，未发起付费请求。')
    return this._enqueue(async () => {
      if (this.stopped) throw new Error('后台任务监控已停止，未发起付费请求。')
      const now = this.now()
      const job = {
        id: draft.id || randomUUID(), kind: draft.kind, action: draft.action, model: draft.model,
        provider: draft.provider || 'legacy-unbound', project: draft.project || '', sessionId: draft.sessionId || '',
        spec: clone(draft.spec || {}), phase: 'submitting', status: 'submitting',
        taskId: '', requestId: '', recordFile: '', files: [], error: null, billing: null,
        createdAt: now, updatedAt: now, nextCheckAt: now + this.baseDelayMs,
        pollAttempts: 0, pollFailures: 0, downloadAttempts: 0, downloadFailures: 0, wakeAttempts: 0,
        notifiedAt: 0, delivery: '', lastCheckedAt: null, lastPollError: null, lastDownloadError: null,
        wakeError: null, attentionReason: '', requestStartedAt: 0, reconcileAttempts: 0, reconciledAt: 0,
        reconciledFrom: '', reconcileCandidates: null, lastReconcileError: null,
      }
      const apiIdentity = apiIdentityView(draft.apiIdentity)
      if (apiIdentity) job.apiIdentity = apiIdentity
      if (this.jobs.has(job.id)) throw new Error('后台任务记录 ID 重复。')
      this.jobs.set(job.id, job)
      try { await this._persist() } catch (error) {
        this.jobs.delete(job.id)
        throw error
      }
      this._schedule()
      return publicJob(job)
    })
  }

  async noteResult(id, { result = {}, error } = {}) {
    await this.ready
    return this._enqueue(async () => {
      const job = this.jobs.get(id)
      if (!job) throw new Error(`后台任务记录不存在：${id}`)
      if (this.stopped) return publicJob(job)
      if (job.phase !== 'submitting') return publicJob(job)
      const now = this.now()
      job.updatedAt = now
      job.taskId = typeof result.task_id === 'string' ? result.task_id : ''
      job.requestId = typeof result.request_id === 'string' ? result.request_id : ''
      job.recordFile = typeof result.record_file === 'string' ? result.record_file : ''
      job.billing = billingView(result.billing)
      const state = String(result.status || '').toLowerCase()
      const files = Array.isArray(result.files) ? result.files.filter(file => typeof file === 'string' && file) : []
      if (!error && files.length && !FAILED_STATES.has(state)) {
        job.phase = 'done'
        job.status = state || 'completed'
        job.files = files
        job.notifiedAt = now
        job.delivery = 'inline'
        job.nextCheckAt = 0
      } else if (result.submission_uncertain === true || error?.uncertain === true) {
        // A transport interruption after a paid POST is not proof of failure.
        // Keep the original attempt alive for read-only billing reconciliation;
        // never resend it and never tell the user it definitely did not run.
        job.phase = job.requestId ? 'tracking' : 'reconciling'
        job.status = 'unknown'
        job.error = errorView(result.error || error || { message: result.message || '提交结果未知。' })
        job.requestStartedAt = Number.isFinite(result.request_started_at) ? result.request_started_at : now
        job.reconcileAttempts = 0
        job.lastReconcileError = null
        job.reconciledAt = 0
        job.reconciledFrom = ''
        job.reconcileCandidates = null
        job.nextCheckAt = job.requestId ? now : now + this.baseDelayMs
        job.attentionReason = job.requestId
          ? '提交结果未知，将用原请求号只读查询原任务，不会重新提交。'
          : '提交请求连接中断，供应商是否受理尚未确认；后台只读核对账单，不会重新提交。'
      } else if (error || FAILED_STATES.has(state)) {
        job.phase = 'failed'
        job.status = state || 'failed'
        job.error = errorView(result.error || error || { message: result.message || '创作失败。' })
        job.notifiedAt = now
        job.delivery = 'inline'
        job.nextCheckAt = 0
      } else if (job.taskId) {
        job.phase = 'tracking'
        job.status = state || 'queued'
        if (Number.isInteger(result.progress)) job.progress = result.progress
        job.error = null
        job.nextCheckAt = now + this.baseDelayMs
      } else if (job.requestId && (job.kind === 'video' || job.kind === 'audio')) {
        // The provider documented lookup by request ID for a missing task ID.
        job.phase = 'tracking'
        job.status = state || 'unknown'
        job.error = errorView(result.error)
        job.nextCheckAt = now
        job.attentionReason = '尚未确认任务号，将用原请求号查询，不会重新提交。'
      } else {
        job.phase = 'attention'
        job.status = state || 'unknown'
        job.error = errorView(result.error)
        job.attentionReason = '提交结果未知且没有可用的任务号或请求号，未自动重发，请在生成记录中核对。'
        job.nextCheckAt = now
      }
      await this._persist()
      if (job.phase === 'done') await this._notifyProduced(job)
      this._schedule()
      return publicJob(job)
    })
  }

  async _notifyProduced(job) {
    if (job?.phase !== 'done' || !Array.isArray(job.files) || !job.files.length) return
    if (typeof this.options.onProduced !== 'function') return
    try { await this.options.onProduced(publicJob(job)) }
    catch (error) { this.options.logger?.warn?.(`creation-center 已交付结果登记异常：${error?.message || error}`) }
  }

  async get(id) {
    await this.ready
    const job = this.jobs.get(id)
    return job ? publicJob(job) : undefined
  }

  findTask(kind, taskId, provider) {
    for (const job of this.jobs.values()) if (job.kind === kind && job.taskId === taskId && (!provider || job.provider === provider)) return publicJob(job)
    return undefined
  }

  /**
   * Start supervising an existing original task that was created before the
   * journal existed or was first seen through a manual status lookup. Never
   * creates provider work; only adopts a task ID already returned by the API.
   * A caller in the same turn may collect the files manually; the supervisor
   * then records that verified file delivery without sending a second wake-up.
   */
  async adopt(draft, status) {
    await this.ready
    return this._enqueue(async () => {
      const taskId = typeof draft.taskId === 'string' ? draft.taskId : ''
      const provider = draft.provider || 'legacy-unbound'
      const existing = this.findTask(draft.kind, taskId, provider)
      if (existing) return existing
      const state = String(status?.status || '').toLowerCase()
      if (!taskId || FAILED_STATES.has(state)) return undefined
      if (this.stopped) return undefined
      const now = this.now()
      const job = {
        id: draft.id || randomUUID(), kind: draft.kind, action: draft.action || 'recovered',
        model: draft.model, provider, project: draft.project || '', sessionId: draft.sessionId || '',
        spec: clone(draft.spec || {}), phase: 'tracking', status: state || 'unknown', taskId,
        requestId: draft.requestId || '', recordFile: '', files: [], error: errorView(status?.error),
        billing: billingView(status?.billing), createdAt: now, updatedAt: now, nextCheckAt: now,
        pollAttempts: 0, pollFailures: 0, downloadAttempts: 0, downloadFailures: 0, wakeAttempts: 0,
        notifiedAt: 0, delivery: '', lastCheckedAt: now, lastPollError: null, lastDownloadError: null,
        wakeError: null, attentionReason: '',
      }
      const apiIdentity = apiIdentityView(draft.apiIdentity)
      if (apiIdentity) job.apiIdentity = apiIdentity
      if (Number.isInteger(status?.progress)) job.progress = status.progress
      if (DONE_STATES.has(state)) {
        job.status = 'completed'
        if (job.billing?.state && job.billing.state !== 'settled') {
          // Completed but not settled: keep polling the original task.
          job.nextCheckAt = now + this._delayFor(0, 1)
        } else {
          job.phase = 'downloading'
          job.nextCheckAt = now
        }
      } else {
        job.error = null
        job.nextCheckAt = now + this._delayFor(0, 1)
      }
      this.jobs.set(job.id, job)
      try { await this._persist() } catch (error) {
        this.jobs.delete(job.id)
        throw error
      }
      this._schedule()
      return publicJob(job)
    })
  }

  /**
   * A manual download returned saved files. Validate they really exist and are
   * non-empty before declaring the adopted task delivered inline.
   */
  async noteManualDownload(id, files) {
    await this.ready
    return this._enqueue(async () => {
      const job = this.jobs.get(id)
      if (!job || !['tracking', 'downloading'].includes(job.phase)) return job ? publicJob(job) : undefined
      const paths = (Array.isArray(files) ? files : []).filter(file => typeof file === 'string' && file)
      if (!paths.length) return publicJob(job)
      for (const file of paths) {
        const stat = await fs.stat(file)
        if (!stat.isFile() || stat.size <= 0) throw new Error(`成品文件为空或不是普通文件：${file}`)
      }
      if (this.stopped) return publicJob(job)
      const now = this.now()
      job.files = paths
      job.phase = 'done'
      job.status = 'completed'
      job.progress = 100
      job.error = null
      job.lastDownloadError = null
      job.notifiedAt = now
      job.delivery = 'inline'
      job.nextCheckAt = 0
      job.updatedAt = now
      await this._persist()
      await this._notifyProduced(job)
      this._schedule()
      return publicJob(job)
    })
  }

  summary({ recent = 20 } = {}) {
    const all = [...this.jobs.values()].sort((a, b) => b.updatedAt - a.updatedAt)
    const active = all.filter(job => ACTIVE_PHASES.has(job.phase))
    const awaiting = all.filter(job => isTerminalPhase(job.phase) && !job.notifiedAt)
    return {
      active: active.length, awaitingDelivery: awaiting.length,
      tracked: active.map(job => ({ ...publicJob(job), nextCheckAt: job.nextCheckAt || 0 })),
      recent: all.slice(0, recent).map(job => ({ ...publicJob(job), notified: Boolean(job.notifiedAt) })),
      ...(this.loadWarning ? { warning: this.loadWarning } : {}),
      ...(this.lastPersistError ? { persistError: this.lastPersistError } : {}),
    }
  }

  _delayFor(failures, attempt) {
    const base = failures > 0 ? Math.min(this.maxDelayMs, this.baseDelayMs * (2 ** Math.min(failures, 6))) : Math.min(this.maxDelayMs, this.baseDelayMs * (1 + Math.min(attempt, 10)))
    return base
  }

  async _updateAfterPoll(id, status) {
    return this._enqueue(async () => {
      const job = this.jobs.get(id)
      if (!job || job.phase !== 'tracking') return null
      if (this.stopped) return null
      const now = this.now()
      job.pollAttempts += 1
      job.lastCheckedAt = now
      job.updatedAt = now
      job.pollFailures = 0
      job.lastPollError = null
      if (typeof status?.task_id === 'string' && status.task_id) job.taskId = status.task_id
      if (typeof status?.request_id === 'string' && status.request_id) job.requestId = status.request_id
      const state = String(status?.status || 'unknown').toLowerCase()
      job.status = state
      if (Number.isInteger(status?.progress)) job.progress = status.progress
      job.billing = billingView(status?.billing) || job.billing
      if (FAILED_STATES.has(state)) {
        job.phase = 'failed'
        job.status = state
        job.error = errorView(status?.error || { message: `任务状态为 ${state}。` })
        job.nextCheckAt = now
        job.attentionReason = ''
      } else if (DONE_STATES.has(state)) {
        job.error = null
        job.attentionReason = ''
        if (job.billing?.state && job.billing.state !== 'settled') {
          job.phase = 'tracking'
          job.nextCheckAt = now + this._delayFor(0, job.pollAttempts)
        } else {
          job.phase = 'downloading'
          job.nextCheckAt = now
        }
      } else {
        // queued / in_progress / unknown and any unfamiliar future state are all non-terminal.
        job.error = errorView(status?.error)
        job.phase = 'tracking'
        job.nextCheckAt = now + this._delayFor(0, job.pollAttempts)
      }
      await this._persist()
      this._schedule()
      return publicJob(job)
    })
  }

  async _notePollFailure(id, error) {
    await this._enqueue(async () => {
      const job = this.jobs.get(id)
      if (!job || job.phase !== 'tracking') return
      if (this.stopped) return
      const now = this.now()
      job.pollAttempts += 1
      job.pollFailures += 1
      job.lastCheckedAt = now
      job.updatedAt = now
      job.lastPollError = errorView(error)
      job.nextCheckAt = now + this._delayFor(job.pollFailures, job.pollAttempts)
      await this._saveOrNote()
      this._schedule()
    })
  }

  async _download(id) {
    const view = await this.get(id)
    if (!view || view.phase !== 'downloading') return
    if (this.stopped) return
    let files
    try {
      const raw = await this.options.download(clone(view))
      files = Array.isArray(raw) ? raw : raw?.files
      if (!Array.isArray(files) || !files.length) throw new Error('后台下载没有返回成品文件。')
      for (const file of files) {
        if (typeof file !== 'string' || !file) throw new Error('后台下载返回了无效文件路径。')
        const stat = await fs.stat(file)
        if (!stat.isFile() || stat.size <= 0) throw new Error(`成品文件为空或不是普通文件：${file}`)
      }
      if (this.stopped) return
    } catch (error) {
      if (error?.taskStatus) {
        // A download precheck may learn that the original task failed after an
        // earlier completed snapshot. Re-enter the status path before applying it.
        await this._enqueue(async () => {
          const current = this.jobs.get(id)
          if (current?.phase === 'downloading') current.phase = 'tracking'
        })
        await this._updateAfterPoll(id, error.taskStatus)
        const updated = this.jobs.get(id)
        if (updated?.phase === 'failed') await this._deliver(id)
        return
      }
      await this._enqueue(async () => {
        const job = this.jobs.get(id)
        if (!job || job.phase !== 'downloading') return
        if (this.stopped) return
        const now = this.now()
        job.downloadAttempts += 1
        job.downloadFailures += 1
        job.lastDownloadError = errorView(error)
        job.updatedAt = now
        job.nextCheckAt = now + this._delayFor(job.downloadFailures, job.downloadAttempts)
        await this._saveOrNote()
        this._schedule()
      })
      return
    }
    const becameDone = await this._enqueue(async () => {
      const job = this.jobs.get(id)
      if (!job || job.phase !== 'downloading') return false
      if (this.stopped) return false
      const now = this.now()
      job.downloadAttempts += 1
      job.downloadFailures = 0
      job.lastDownloadError = null
      job.files = files
      job.phase = 'done'
      job.status = 'completed'
      job.progress = 100
      job.updatedAt = now
      job.nextCheckAt = now
      await this._saveOrNote()
      await this._notifyProduced(job)
      this._schedule()
      return true
    })
    if (becameDone) await this._deliver(id)
  }

  async _reconcile(id) {
    let job = await this.get(id)
    if (!job || job.phase !== 'reconciling' || this.stopped) return
    let found
    try {
      if (typeof this.options.reconcile !== 'function') throw new Error('当前供应商没有只读对账能力，不能自动确认提交结果。')
      const excludeTaskIds = [...this.jobs.values()].map(entry => entry.taskId).filter(taskId => taskId && taskId !== job.taskId)
      const raw = await this.options.reconcile({ ...clone(job), excludeTaskIds })
      found = Array.isArray(raw) ? raw : Array.isArray(raw?.candidates) ? raw.candidates : []
    } catch (error) {
      await this._enqueue(async () => {
        const current = this.jobs.get(id)
        if (!current || current.phase !== 'reconciling' || this.stopped) return
        const now = this.now()
        current.reconcileAttempts += 1
        current.lastCheckedAt = now
        current.updatedAt = now
        current.lastReconcileError = errorView(error)
        const started = current.requestStartedAt || current.createdAt
        if (now - started >= this.reconcileWindowMs) {
          current.phase = 'attention'
          current.status = 'unknown'
          current.nextCheckAt = now
          current.attentionReason = `提交结果仍未确认：连接中断后已等待 ${Math.round(this.reconcileWindowMs / 60000)} 分钟，官方账单仍无法核对（${error?.message || error}）。未自动重发，请在生成记录中核对。`
        } else {
          current.nextCheckAt = now + this._delayFor(1, current.reconcileAttempts)
        }
        await this._saveOrNote()
        this._schedule()
      })
      const updated = await this.get(id)
      if (updated?.phase === 'attention') await this._deliver(id)
      return
    }
    let attention = false
    await this._enqueue(async () => {
      const current = this.jobs.get(id)
      if (!current || current.phase !== 'reconciling' || this.stopped) return
      const now = this.now()
      current.reconcileAttempts += 1
      current.lastCheckedAt = now
      current.updatedAt = now
      current.lastReconcileError = null
      const assignedElsewhere = new Set([...this.jobs.values()]
        .filter(entry => entry.id !== id && entry.taskId)
        .map(entry => entry.taskId))
      const unique = new Map()
      for (const candidate of Array.isArray(found) ? found : []) {
        const taskId = typeof candidate?.taskId === 'string' ? candidate.taskId : ''
        if (!taskId || assignedElsewhere.has(taskId)) continue
        unique.set(taskId, candidate)
      }
      if (unique.size === 1) {
        const [candidate] = unique.values()
        current.taskId = candidate.taskId
        if (typeof candidate.requestId === 'string' && candidate.requestId) current.requestId = candidate.requestId
        current.reconciledAt = now
        current.reconciledFrom = 'billing-records'
        current.phase = 'tracking'
        current.status = 'unknown'
        current.attentionReason = ''
        current.reconcileCandidates = null
        current.nextCheckAt = now
      } else if (unique.size > 1) {
        current.phase = 'attention'
        current.status = 'unknown'
        current.attentionReason = `账单中发现 ${unique.size} 条同型号新任务，无法安全判断哪一条属于本次中断的提交。未自动重发，也未擅自下载；请核对任务号。`
        current.reconcileCandidates = [...unique.keys()].slice(0, 10)
        current.nextCheckAt = now
        attention = true
      } else {
        const started = current.requestStartedAt || current.createdAt
        if (now - started >= this.reconcileWindowMs) {
          current.phase = 'attention'
          current.status = 'unknown'
          current.attentionReason = `提交结果仍未确认：连接中断后已等待 ${Math.round(this.reconcileWindowMs / 60000)} 分钟，官方账单未出现可唯一匹配的新任务，不能确认供应商未受理。未自动重发，请核对生成记录；不要直接重试。`
          current.nextCheckAt = now
          attention = true
        } else {
          current.nextCheckAt = now + this._delayFor(0, current.reconcileAttempts)
        }
      }
      await this._saveOrNote()
      this._schedule()
    })
    if (attention) await this._deliver(id)
  }

  async _deliver(id) {
    const job = await this.get(id)
    if (!job || !isTerminalPhase(job.phase) || job.notifiedAt) return
    if (this.stopped) return
    try {
      const delivered = await this.options.wake({ ...job, message: backgroundTaskMessage(job) })
      if (delivered === false) throw new Error('原会话尚未可用。')
      if (this.stopped) return
      await this._enqueue(async () => {
        const current = this.jobs.get(id)
        if (!current || !isTerminalPhase(current.phase)) return
        if (this.stopped) return
        const now = this.now()
        current.wakeAttempts += 1
        current.wakeError = null
        current.notifiedAt = now
        current.delivery = 'followup'
        current.updatedAt = now
        current.nextCheckAt = 0
        await this._saveOrNote()
        this._schedule()
      })
    } catch (error) {
      await this._enqueue(async () => {
        const current = this.jobs.get(id)
        if (!current || !isTerminalPhase(current.phase) || current.notifiedAt) return
        if (this.stopped) return
        const now = this.now()
        current.wakeAttempts += 1
        current.wakeError = errorView(error)
        current.updatedAt = now
        current.nextCheckAt = now + Math.min(this.maxWakeRetryMs, this.wakeRetryMs * (2 ** Math.min(current.wakeAttempts, 6)))
        await this._saveOrNote()
        this._schedule()
      })
    }
  }

  async _progress(id) {
    let job = await this.get(id)
    if (!job) return
    if (job.phase === 'tracking') {
      let status
      try { status = await this.options.poll(job) } catch (error) {
        await this._notePollFailure(id, error)
        return
      }
      job = await this._updateAfterPoll(id, status)
      if (!job) return
      if (job.phase === 'failed') {
        await this._deliver(id)
        return
      }
    }
    if (job.phase === 'downloading') await this._download(id)
  }

  isDue(job, now, force) {
    const pending = ACTIVE_PHASES.has(job.phase) || (isTerminalPhase(job.phase) && !job.notifiedAt)
    if (!pending) return false
    if (job.phase === 'submitting') return false
    if (!job.nextCheckAt) return false
    return force || job.nextCheckAt <= now
  }

  /**
   * One supervisor pass. Safe to call concurrently or directly from tests; the
   * normal host path only calls it through the unref'd timer created by start().
   */
  async tick({ force = false } = {}) {
    await this.ready
    if (this.stopped) return
    if (this.tickRunning) return
    this.tickRunning = true
    try {
      if (this.dirty) await this._enqueue(async () => { if (this.dirty) await this._saveOrNote() })
      const now = this.now()
      const due = [...this.jobs.values()].filter(job => this.isDue(job, now, force)).map(job => job.id)
      for (const id of due) {
        const job = this.jobs.get(id)
        if (!job) continue
        if (job.phase === 'tracking' || job.phase === 'downloading') await this._progress(id)
        else if (job.phase === 'reconciling') await this._reconcile(id)
        else if (isTerminalPhase(job.phase) && !job.notifiedAt) await this._deliver(id)
      }
    } finally {
      this.tickRunning = false
      this._schedule()
    }
  }
}

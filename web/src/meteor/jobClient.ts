// Resilient detached-job HTTP client for Meteor AI capture and Calendar Agent:
// submits to POST .../jobs (completes in <2s even with images), polls GET .../jobs/{id}
// with short requests that survive mobile cellular NAT drops and iOS backgrounding,
// triggers immediate wake-up polls on visibilitychange/online, cancels explicitly via
// DELETE .../jobs/{id}, and transparently falls back to synchronous POST on 404/405.
import { uuid } from '../lib/ids'
import { recordJobTiming } from './jobTiming'
import { ApiError, request } from '../lib/api'
import { isTransientNetworkError, RequestTimeoutError } from '../lib/http'

export type JobPollPhase = 'running' | 'reconnecting'

interface JobErrorPayload {
  code?: string
  message?: string
  status?: number
}

interface JobEnvelope<T> {
  jobId?: string
  status?: 'running' | 'done' | 'error' | 'canceled'
  result?: T
  error?: JobErrorPayload
}

const SUBMIT_TIMEOUT_MS = 25_000
const POLL_TIMEOUT_MS = 12_000
const POLL_INTERVAL_MS = 1_100
const RECONNECT_BACKOFF_MS = 2_000
const DEFAULT_DEADLINE_MS = 130_000

function makeAbortError(): Error {
  try {
    return new DOMException('aborted', 'AbortError')
  } catch {
    const err = new Error('aborted')
    err.name = 'AbortError'
    return err
  }
}

export async function cancelMeteorJob(jobsPath: string, jobId: string): Promise<void> {
  if (!jobId) return
  try {
    await request('DELETE', `${jobsPath}/${encodeURIComponent(jobId)}`, undefined, false, { timeoutMs: 8_000 })
  } catch {
    // Best-effort cancellation; server job expires or stops on its own timeout.
  }
}

function waitOrWake(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(makeAbortError())
  return new Promise((resolve, reject) => {
    let settled = false
    const done = (err?: unknown) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible)
      if (typeof window !== 'undefined') window.removeEventListener('online', onOnline)
      if (err) reject(err)
      else resolve()
    }
    const onAbort = () => done(makeAbortError())
    const onVisible = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') done()
    }
    const onOnline = () => done()
    const timer = setTimeout(() => done(), ms)
    signal?.addEventListener('abort', onAbort, { once: true })
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible)
    if (typeof window !== 'undefined') window.addEventListener('online', onOnline)
  })
}

function resolveTerminalEnvelope<T>(env: JobEnvelope<T>): { done: true; value: T } | { done: false } {
  if (env.status === 'done' && env.result !== undefined) {
    return { done: true, value: env.result }
  }
  if (env.status === 'error') {
    const code = env.error?.code || 'upstream_failed'
    const status = env.error?.status || (code === 'images_unsupported' ? 422 : code === 'upstream_timeout' ? 504 : 502)
    throw new ApiError(status, code, env.error?.message || 'job failed')
  }
  if (env.status === 'canceled') {
    throw makeAbortError()
  }
  return { done: false }
}

interface ResumeOptions {
  jobsPath: string
  jobId: string
  signal?: AbortSignal
  onPhase?: (phase: JobPollPhase) => void
  deadlineMs?: number
}

export function resumeMeteorJob<T>(opts: ResumeOptions): Promise<T> {
  if (import.meta.env.DEV) return recordJobTiming('resume', opts.jobsPath, undefined, send => poll<T>(opts, send))
  return poll<T>(opts, request)
}

async function poll<T>(opts: ResumeOptions, send: typeof request): Promise<T> {
  const { jobsPath, jobId, signal, onPhase, deadlineMs = DEFAULT_DEADLINE_MS } = opts
  const deadline = Date.now() + deadlineMs
  let phase: JobPollPhase = 'running'
  let consecutiveErrors = 0
  const setPhase = (next: JobPollPhase) => {
    if (next !== phase) {
      phase = next
      onPhase?.(next)
    }
  }

  const onAbort = () => {
    void cancelMeteorJob(jobsPath, jobId)
  }
  if (signal?.aborted) {
    onAbort()
    throw makeAbortError()
  }
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    while (Date.now() < deadline) {
      const remaining = deadline - Date.now()
      const pollTimeout = Math.min(POLL_TIMEOUT_MS, Math.max(2_000, remaining))
      try {
        const env = await send<JobEnvelope<T>>(
          'GET',
          `${jobsPath}/${encodeURIComponent(jobId)}`,
          undefined,
          false,
          { signal, timeoutMs: pollTimeout },
        )
        signal?.throwIfAborted()
        consecutiveErrors = 0
        setPhase('running')
        const outcome = resolveTerminalEnvelope(env)
        if (outcome.done) return outcome.value
      } catch (err) {
        if (signal?.aborted) throw err
        if (err instanceof ApiError) {
          if (err.status === 404) throw new ApiError(404, 'job_expired', err.message)
          throw err
        }
        if (isTransientNetworkError(err)) {
          consecutiveErrors++
          setPhase('reconnecting')
          const delay = Math.min(RECONNECT_BACKOFF_MS, POLL_INTERVAL_MS + consecutiveErrors * 300)
          if (Date.now() + delay >= deadline) break
          await waitOrWake(delay, signal)
          continue
        }
        throw err
      }
      if (Date.now() + 200 >= deadline) break
      await waitOrWake(POLL_INTERVAL_MS, signal)
    }
    throw new RequestTimeoutError()
  } finally {
    signal?.removeEventListener('abort', onAbort)
  }
}

// Older synchronous endpoints reject unknown keys. Project only the already
// allowed fields, never rebuild context or broaden sharing for compatibility.
function legacyBody(payload: unknown) {
  if (!payload || typeof payload !== 'object') return payload
  const body: Record<string, unknown> = { ...payload }
  for (const field of ['operationId', 'resultVersion', 'mode', 'shareCandidates', 'shareLocation', 'shareNotes', 'selectedOnly', 'sourceProvided', 'pendingDraftCount']) delete body[field]
  for (const key of ['tasks', 'candidates', 'currentDrafts']) {
    const rows = body[key]
    if (!Array.isArray(rows)) continue
    body[key] = rows.map(row => {
      const item = { ...row }
      for (const field of ['durationMinutes', 'fixedDate', 'priority', 'blockedByRefs']) delete item[field]
      if (key === 'candidates') delete item.location
      return item
    })
  }
  return body
}

interface SubmitOptions {
  jobsPath: string
  syncPath: string
  payload: unknown
  syncTimeoutMs: number
  signal?: AbortSignal
  onJobId?: (jobId: string) => void
  onPhase?: (phase: JobPollPhase) => void
}

export function submitAndPollMeteorJob<T>(opts: SubmitOptions): Promise<T> {
  if (import.meta.env.DEV) return recordJobTiming('submit', opts.jobsPath, opts.payload, send => submit<T>(opts, send))
  return submit<T>(opts, request)
}

async function submit<T>(opts: SubmitOptions, send: typeof request): Promise<T> {
  const { jobsPath, syncPath, payload, syncTimeoutMs, signal, onJobId, onPhase } = opts
  signal?.throwIfAborted()
  const body = payload && typeof payload === 'object' ? { operationId: uuid(), ...payload } : payload
  let res: JobEnvelope<T> | T
  try {
    res = await send<JobEnvelope<T> | T>('POST', jobsPath, body, false, { signal, timeoutMs: SUBMIT_TIMEOUT_MS })
  } catch (err) {
    if (signal?.aborted) throw err
    // A missing job endpoint is the only safe compatibility fallback. A missing
    // job, connection, or model is never permission to start a second inference.
    if (err instanceof ApiError && (err.status === 404 || err.status === 405) &&
        ['error', 'not_found', 'method_not_allowed', 'route_not_found'].includes(err.code)) {
      return send<T>('POST', syncPath, legacyBody(payload), false, { signal, timeoutMs: syncTimeoutMs })
    }
    throw err
  }
  if (res && typeof res === 'object' && 'jobId' in res && typeof res.jobId === 'string' && res.jobId && 'status' in res) {
    const jobId = res.jobId
    if (signal?.aborted) { void cancelMeteorJob(jobsPath, jobId); throw makeAbortError() }
    onJobId?.(jobId)
    const outcome = resolveTerminalEnvelope(res as JobEnvelope<T>)
    if (outcome.done) return outcome.value
    return poll<T>({ jobsPath, jobId, signal, onPhase }, send)
  }
  signal?.throwIfAborted()
  return res as T
}

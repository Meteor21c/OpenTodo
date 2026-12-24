// Development-only User Timing. One mark groups the request round trips and
// server counters for one invocation, without a persistent correlation ID.
import { ApiError, request } from '../lib/api'
import { RequestTimeoutError } from '../lib/http'

const mark = 'ot:meteor-job'
const fields = (value: unknown) => typeof value === 'object' && value !== null ? value as Record<string, unknown> : {}
const count = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : null

function serviceTiming(result: unknown) {
  const diag = fields(fields(result).diagnostics)
  if (!Array.isArray(diag.attempts)) return null
  return {
    queueMs: count(diag.queueMs), validationMs: count(diag.validationMs), elapsedMs: count(diag.elapsedMs),
    attempts: diag.attempts.slice(0, 2).map((row: unknown) => {
      const a = fields(row)
      return {
        elapsedMs: count(a.elapsedMs), firstTokenMs: count(a.firstTokenMs), requestBytes: count(a.requestBytes),
        inputTokens: count(a.inputTokens), outputTokens: count(a.outputTokens), images: a.images === true, repair: a.repair === true,
      }
    }),
  }
}

interface RoundTrip {
  phase: 'submit' | 'poll' | 'legacy'
  startMs: number
  elapsedMs: number
  ok: boolean
}

export async function recordJobTiming<T>(entry: 'submit' | 'resume', jobsPath: string, payload: unknown, run: (send: typeof request) => Promise<T>): Promise<T> {
  let start: number
  try {
    if (typeof globalThis.performance?.mark !== 'function') return run(request)
    start = performance.now()
  } catch { return run(request) }
  let valid = true
  const elapsed = () => {
    try { return Math.round(performance.now() - start) }
    catch { valid = false; return 0 }
  }
  const requests: RoundTrip[] = []
  let requestCount = 0
  const send: typeof request = async <R>(...args: Parameters<typeof request>) => {
    const phase = args[0] === 'GET' ? 'poll' : args[1] === jobsPath ? 'submit' : 'legacy'
    const startMs = elapsed()
    let ok = false
    try {
      const response = await request<R>(...args)
      ok = true
      return response
    } finally {
      requestCount++
      // Keep the initial POST and the latest polls even on frequent online/visibility wakeups.
      if (requests.length === 128) requests.splice(1, 1)
      requests.push({ phase, startMs, elapsedMs: elapsed() - startMs, ok })
    }
  }
  function finish(status: 'received' | 'failed' | 'timeout' | 'canceled', result?: unknown) {
    try {
      const kind = jobsPath === '/api/meteor/calendar-agent/jobs' ? 'calendar' : jobsPath === '/api/meteor/parse/jobs' ? 'capture' : 'other'
      const requested = fields(payload).mode
      const mode = requested === 'quick' || requested === 'check' || requested === 'plan' ? requested : null
      const elapsedMs = elapsed()
      if (!valid) return
      performance.clearMarks(mark)
      performance.mark(mark, { detail: { kind, entry, mode, status, elapsedMs, requestCount, requests, service: serviceTiming(result) } })
    } catch { /* Browser diagnostics must never change the job result or cause a retry. */ }
  }
  try {
    const result = await run(send)
    finish('received', result)
    return result
  } catch (err) {
    const timedOut = err instanceof RequestTimeoutError || err instanceof ApiError && ['upstream_timeout', 'job_wait_timeout', 'submission_unconfirmed'].includes(err.code)
    finish(timedOut ? 'timeout' : err instanceof Error && err.name === 'AbortError' ? 'canceled' : 'failed')
    throw err
  }
}

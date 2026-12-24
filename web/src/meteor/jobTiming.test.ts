// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resumeMeteorJob, submitAndPollMeteorJob } from './jobClient'

const mark = 'ot:meteor-job'
const marks = () => performance.getEntriesByName(mark, 'mark') as PerformanceMark[]
const options = { jobsPath: '/api/meteor/parse/jobs', syncPath: '/api/meteor/parse', syncTimeoutMs: 6000,
  payload: { mode: 'plan', operationId: 'private-operation', text: 'private-task', connection: 'private-connection' } }
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
const running = { jobId: 'private-handle', status: 'running' }
const done = (result: unknown) => json({ ...running, status: 'done', result })

beforeEach(() => performance.clearMarks(mark))
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  performance.clearMarks(mark)
})

describe('local Meteor job diagnostics', () => {
  it('keeps pending draft counts out of the legacy calendar API', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(json({}, 405)).mockResolvedValueOnce(json({ mode: 'answer', reply: 'ok' }))
    vi.stubGlobal('fetch', fetch)
    await submitAndPollMeteorJob({ ...options, jobsPath: '/api/meteor/calendar-agent/jobs', syncPath: '/api/meteor/calendar-agent',
      payload: { ...options.payload, pendingDraftCount: 2 } })
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toHaveProperty('pendingDraftCount', 2)
    expect(JSON.parse(fetch.mock.calls[1][1].body)).not.toHaveProperty('pendingDraftCount')
  })
  it('links a submit and each poll to the two validated server attempts without copying payload, handles or unknown fields', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    let now = 100
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const result = { tasks: [{ title: 'private-answer' }], diagnostics: {
      queueMs: 8, elapsedMs: 1100, validationMs: 4, location: 'private-place', attempts: [
        { elapsedMs: 845, firstTokenMs: null, images: true, requestBytes: 4096, inputTokens: 256, outputTokens: 19, secret: 'private-data' },
        { elapsedMs: 243, repair: true, firstTokenMs: 'private-guess', requestBytes: -4, inputTokens: 'private-value', outputTokens: 20.5 },
        { elapsedMs: 9 },
      ],
    } }
    const fetch = vi.fn().mockImplementationOnce(() => { now += 22; return json(running, 202) })
      .mockImplementationOnce(() => { now += 10; return json(running) })
      .mockImplementationOnce(() => { now += 13; return done(result) })
    vi.stubGlobal('fetch', fetch)
    const resultPromise = submitAndPollMeteorJob(options)
    await vi.advanceTimersByTimeAsync(0)
    expect(marks()).toHaveLength(0)
    now += 1100
    await vi.advanceTimersByTimeAsync(1100)
    expect(await resultPromise).toEqual(result)
    expect(fetch.mock.calls.map(([, init]) => init.method)).toEqual(['POST', 'GET', 'GET'])
    expect(marks()).toHaveLength(1)
    expect(marks()[0].detail).toEqual({ kind: 'capture', entry: 'submit', mode: 'plan', status: 'received', elapsedMs: 1145, requestCount: 3, requests: [
      { phase: 'submit', startMs: 0, elapsedMs: 22, ok: true }, { phase: 'poll', startMs: 22, elapsedMs: 10, ok: true },
      { phase: 'poll', startMs: 1132, elapsedMs: 13, ok: true },
    ], service: { queueMs: 8, elapsedMs: 1100, validationMs: 4, attempts: [
      { elapsedMs: 845, firstTokenMs: null, images: true, repair: false, requestBytes: 4096, inputTokens: 256, outputTokens: 19 },
      { elapsedMs: 243, firstTokenMs: null, images: false, repair: true, requestBytes: null, inputTokens: null, outputTokens: null },
    ] } })
    expect(JSON.stringify(marks()[0].detail)).not.toContain('private-')
  })

  it('keeps resume, reconnect and 404 separate from initial compatibility and never re-posts a poll failure', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    const fetch = vi.fn().mockRejectedValueOnce(new TypeError('private-network-error'))
      .mockResolvedValueOnce(json({ error: { code: 'private-error', message: 'private-message' } }, 404))
    vi.stubGlobal('fetch', fetch)
    const phases: string[] = []
    const pending = expect(resumeMeteorJob({ jobsPath: '/api/meteor/calendar-agent/jobs', jobId: 'private-id', onPhase: p => phases.push(p) }))
      .rejects.toMatchObject({ code: 'job_expired' })
    await vi.advanceTimersByTimeAsync(2000)
    await pending
    expect(phases).toEqual(['reconnecting'])
    expect(fetch.mock.calls.map(([, init]) => init.method)).toEqual(['GET', 'GET'])
    expect(marks()[0].detail).toMatchObject({ kind: 'calendar', mode: null, status: 'failed', entry: 'resume', service: null,
      requests: [{ phase: 'poll', ok: false }, { phase: 'poll', ok: false }] })
    expect(JSON.stringify(marks()[0].detail)).not.toContain('private-')
  })

  it('records synchronous compatibility once, then replaces the previous mark even on immediate success', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(json({}, 405)).mockResolvedValueOnce(json({ tasks: [] })).mockResolvedValueOnce(done({ tasks: [] }))
    vi.stubGlobal('fetch', fetch)
    await submitAndPollMeteorJob(options)
    expect(marks()[0].detail).toMatchObject({ status: 'received', requests: [{ phase: 'submit', ok: false }, { phase: 'legacy', ok: true }] })
    await submitAndPollMeteorJob({ ...options, payload: { mode: 'private-mode' } })
    expect(marks()).toHaveLength(1)
    expect(marks()[0].detail).toMatchObject({ mode: null, requestCount: 1, requests: [{ phase: 'submit', ok: true }] })
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it('reports server timeouts separately and skips measurement if the browser clock breaks', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(json({ ...running, status: 'error', error: { code: 'upstream_timeout', message: 'private-timeout' } }))
      .mockResolvedValueOnce(done({ tasks: [] }))
    vi.stubGlobal('fetch', fetch)
    await expect(submitAndPollMeteorJob(options)).rejects.toMatchObject({ code: 'upstream_timeout' })
    expect(marks()[0].detail).toMatchObject({ status: 'timeout', requestCount: 1, requests: [{ phase: 'submit', ok: true }] })
    expect(JSON.stringify(marks()[0].detail)).not.toContain('private-')
    performance.clearMarks(mark)
    vi.spyOn(performance, 'now').mockReturnValueOnce(1).mockImplementation(() => { throw new Error('blocked') })
    await expect(submitAndPollMeteorJob(options)).resolves.toEqual({ tasks: [] })
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(marks()).toHaveLength(0)
  })

  it('does not record in production and never lets a rejected browser mark affect success or cancellation', async () => {
    const fetch = vi.fn().mockImplementation(() => done({ tasks: [] }))
    vi.stubGlobal('fetch', fetch)
    const write = vi.spyOn(performance, 'mark').mockImplementation(() => { throw new Error('unavailable') })
    vi.stubEnv('DEV', false)
    await expect(submitAndPollMeteorJob(options)).resolves.toEqual({ tasks: [] })
    expect(write).not.toHaveBeenCalled()
    vi.stubEnv('DEV', true)
    await expect(submitAndPollMeteorJob(options)).resolves.toEqual({ tasks: [] })
    await expect(submitAndPollMeteorJob({ ...options, signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' })
    expect(write).toHaveBeenCalledTimes(2)
    expect(fetch).toHaveBeenCalledTimes(2)
  })
})

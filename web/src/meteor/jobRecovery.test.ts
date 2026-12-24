// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resumeMeteorJob, submitAndPollMeteorJob } from './jobClient'

const jobsPath = '/api/meteor/parse/jobs'
const running = { jobId: 'confirmed-job', status: 'running' }
const result = { tasks: [{ title: 'Review' }] }
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status })
const complete = () => json({ ...running, status: 'done', result })
const options = { jobsPath, syncPath: '/api/meteor/parse', syncTimeoutMs: 5000, payload: { text: 'Review', images: [{ data: 'not sent again' }] } }

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] }) })
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('Recovering one submission', () => {
  it.each(['parse', 'calendar-agent'])('looks up a lost %s acknowledgement, then polls by the returned ID', async route => {
    const fetch = vi.fn().mockRejectedValueOnce(new TypeError('network')).mockResolvedValueOnce(json({}, 404))
      .mockResolvedValueOnce(json(running)).mockResolvedValueOnce(complete())
    vi.stubGlobal('fetch', fetch)
    const path = '/api/meteor/' + route + '/jobs'
    const onJobId = vi.fn(), onPhase = vi.fn()
    const pending = submitAndPollMeteorJob({ ...options, jobsPath: path, onJobId, onPhase })
    await vi.advanceTimersByTimeAsync(3000)
    expect(await pending).toEqual(result)
    const op = JSON.parse(fetch.mock.calls[0][1].body).operationId
    const lookup = path + '/op.' + op
    expect(fetch.mock.calls.map(([url, init]) => [url, init.method, !!init.body])).toEqual([
      [path, 'POST', true], [lookup, 'GET', false], [lookup, 'GET', false], [path + '/' + running.jobId, 'GET', false],
    ])
    expect(onJobId.mock.calls.flat()).toEqual(['op.' + op, running.jobId])
    expect(onPhase.mock.calls.flat()).toEqual(['reconnecting', 'running'])
  })

  it('allows a slow upload, then recovers a dropped gateway response without resending the image', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    const fetch = vi.fn().mockResolvedValueOnce(json({}, 504)).mockResolvedValueOnce(complete())
    vi.stubGlobal('fetch', fetch)
    expect(await submitAndPollMeteorJob(options)).toEqual(result)
    expect(timeout.mock.calls[0][0]).toBeGreaterThanOrEqual(120_000)
    expect(fetch.mock.calls.map(([, init]) => init.method)).toEqual(['POST', 'GET'])
  })

  it('recovers an empty acknowledgement and a truncated poll without a second upload', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(new Response('', { status: 202 }))
      .mockResolvedValueOnce(new Response('{')).mockResolvedValueOnce(complete())
    vi.stubGlobal('fetch', fetch)
    const pending = submitAndPollMeteorJob(options)
    await vi.advanceTimersByTimeAsync(1800)
    expect(await pending).toEqual(result)
    expect(fetch.mock.calls.map(([, init]) => init.method)).toEqual(['POST', 'GET', 'GET'])
    expect(fetch.mock.calls[1][0]).toEqual(fetch.mock.calls[2][0])
  })

  it('preserves direct synchronous results and structured rejections', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(json(result))
      .mockResolvedValueOnce(json({ error: { code: 'connection_required' } }, 404))
    vi.stubGlobal('fetch', fetch)
    expect(await submitAndPollMeteorJob(options)).toEqual(result)
    await expect(submitAndPollMeteorJob(options)).rejects.toMatchObject({ code: 'connection_required' })
    expect(fetch.mock.calls.map(([path]) => path)).toEqual([jobsPath, jobsPath])
  })

  it('leaves a missing receipt unresolved and never starts a compatibility request', async () => {
    const fetch = vi.fn().mockRejectedValueOnce(new TypeError('lost')).mockImplementation(() => json({}, 404))
    vi.stubGlobal('fetch', fetch)
    const pending = expect(submitAndPollMeteorJob(options)).rejects.toMatchObject({ code: 'submission_unconfirmed' })
    await vi.advanceTimersByTimeAsync(8000)
    await pending
    expect(fetch.mock.calls.filter(([, init]) => init.method === 'POST')).toHaveLength(1)
    expect(fetch).toHaveBeenCalledTimes(6)
  })

  it('can recover a pending receipt on reload and wait beyond the old 130s deadline', async () => {
    const start = Date.now()
    const fetch = vi.fn().mockImplementation(() => Date.now() - start > 146_000 ? complete() : json(running))
    vi.stubGlobal('fetch', fetch)
    const pending = resumeMeteorJob({ jobsPath, jobId: 'op.upload-recovery-12345' })
    await vi.advanceTimersByTimeAsync(152_000)
    expect(await pending).toEqual(result)
    expect(fetch.mock.calls.every(([, init]) => init.method === 'GET')).toBe(true)
    expect(fetch.mock.calls.length).toBeLessThan(55)
  })

  it('checks immediately when the network returns during a long polling interval', async () => {
    const online = new EventTarget()
    vi.stubGlobal('window', online)
    const fetch = vi.fn().mockImplementation(() => json(running))
    vi.stubGlobal('fetch', fetch)
    const pending = resumeMeteorJob({ jobsPath, jobId: running.jobId })
    await vi.advanceTimersByTimeAsync(62_000)
    const before = fetch.mock.calls.length
    fetch.mockResolvedValueOnce(complete())
    online.dispatchEvent(new Event('online'))
    await vi.advanceTimersByTimeAsync(0)
    expect(await pending).toEqual(result)
    expect(fetch).toHaveBeenCalledTimes(before + 1)
  })

  it('does one final read when the tab wakes after the polling budget', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(json(running)).mockResolvedValueOnce(complete())
    vi.stubGlobal('fetch', fetch)
    const pending = resumeMeteorJob({ jobsPath, jobId: running.jobId })
    await vi.advanceTimersByTimeAsync(0)
    vi.setSystemTime(Date.now() + 601_000)
    await vi.advanceTimersByTimeAsync(1500)
    expect(await pending).toEqual(result)
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('keeps polling and provider timeouts distinct', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(json(running)).mockResolvedValueOnce(json({ ...running, status: 'error', error: { code: 'upstream_timeout', status: 504 } })))
    await expect(resumeMeteorJob({ jobsPath, jobId: running.jobId, deadlineMs: 100 })).rejects.toMatchObject({ code: 'job_wait_timeout' })
    await expect(resumeMeteorJob({ jobsPath, jobId: running.jobId })).rejects.toMatchObject({ code: 'upstream_timeout' })
  })

  it('cancels an unacknowledged operation only when explicitly asked to stop', async () => {
    const controller = new AbortController()
    const fetch = vi.fn().mockRejectedValueOnce(new TypeError('interrupted')).mockResolvedValueOnce(json({}, 404)).mockResolvedValueOnce(json({}))
    vi.stubGlobal('fetch', fetch)
    const pending = submitAndPollMeteorJob({ ...options, signal: controller.signal })
    await vi.advanceTimersByTimeAsync(0)
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(fetch.mock.calls.map(([, init]) => init.method)).toEqual(['POST', 'GET', 'DELETE'])
    expect(fetch.mock.calls[1][0]).toEqual(fetch.mock.calls[2][0])
  })
})

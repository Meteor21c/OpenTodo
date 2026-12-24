// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetModuleState } from '../../lib/moduleState'
import { useDatabase } from '../../lib/db'
import { resetDeviceId } from '../../lib/ops'
import type { User } from '../../lib/types'
import { click, minWidthPx, render, type, waitFor } from '../../ui/test-utils'
import { Shell } from '../Shell'
import { navigate } from '../router'
import { clearCaptureRunnerForUser } from './captureRunner'
import { stopCalendarAgentJob } from './calendarAgentRunner'
import { parseCapture } from '../../meteor/parse'

const user: User = { id: 'u-job', email: 'job@example.com', name: 'Job', role: 'owner', createdAt: 1 }
const originalMatchMedia = window.matchMedia
let dbSeq = 0

beforeEach(() => {
  resetModuleState()
  useDatabase(`meteor-detached-jobs-${Date.now()}-${dbSeq++}`)
  resetDeviceId()
  localStorage.clear()
  sessionStorage.clear()
  localStorage.setItem(`ot.meteor.consent.${user.id}.personal`, 'ai')
  vi.stubEnv('VITE_METEOR_DESKTOP', '1')
  vi.stubEnv('VITE_METEOR_PHONE', '1')
  window.matchMedia = ((q: string) => ({
    matches: minWidthPx(q) <= 1280,
    media: q,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia
})

afterEach(() => {
  clearCaptureRunnerForUser(user.id)
  stopCalendarAgentJob(user.id)
  window.matchMedia = originalMatchMedia
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('Detached background AI capture & cross-page persistence', () => {
  it('survives Today -> Collaboration/Lists navigation, recovers from a transient poll network drop, and opens review from the floating pill', async () => {
    let finishJob = false
    let pollCalls = 0
    let deleteCalls = 0

    vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input)
      const method = (init?.method ?? 'GET').toUpperCase()
      if (url.includes('/api/meteor/status')) {
        return new Response(JSON.stringify({ available: true, connection: 'conn-1' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (url.endsWith('/api/meteor/parse/jobs') && method === 'POST') {
        return new Response(JSON.stringify({ jobId: 'job-parse-1', status: 'running' }), {
          status: 202,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (url.endsWith('/api/meteor/parse/jobs/job-parse-1') && method === 'GET') {
        pollCalls++
        if (pollCalls === 2) {
          throw new TypeError('Load failed')
        }
        if (!finishJob) {
          return new Response(JSON.stringify({ jobId: 'job-parse-1', status: 'running' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        }
        return new Response(JSON.stringify({
          jobId: 'job-parse-1',
          status: 'done',
          result: {
            tasks: [{
              title: '初一23班生物课',
              notes: '周一第1节',
              project: '教学',
              due: '2026-12-28T08:00',
              recurrence: 'every monday',
              reminderMinutes: 10,
              urgent: false,
            }],
          },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      if (url.endsWith('/api/meteor/parse/jobs/job-parse-1') && method === 'DELETE') {
        deleteCalls++
        return new Response(JSON.stringify({ jobId: 'job-parse-1', status: 'canceled' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return new Response('{}', { status: 404 })
    }))

    navigate({ view: 'today' })
    const r = await render(<Shell user={user} onLogout={() => {}} />)
    try {
      await waitFor(() => !!document.querySelector<HTMLTextAreaElement>('textarea[data-meteor-input]'), 'capture input')
      await waitFor(() => !!document.querySelector('.mt-ai-toggle[aria-checked="true"]'), 'AI enabled')
      await type(document.querySelector<HTMLTextAreaElement>('textarea[data-meteor-input]')!, '每周一早上八点初一23班生物课')
      await click(document.querySelector('[aria-label="整理并预览"]')!)

      await waitFor(() => pollCalls >= 1, 'first poll')

      // Navigate away to Collaboration (remounts MeteorCapture via key change!) and Lists.
      navigate({ view: 'assigned', overview: true })
      await waitFor(() => !!document.querySelector('[data-testid="meteor-bg-job-pill"]'), 'floating pill on Collaboration')
      expect(document.querySelector('[data-testid="meteor-bg-job-pill"]')?.textContent).toContain('AI 正在后台整理日程')
      expect(deleteCalls).toBe(0)

      // Transient poll error switches to reconnecting without failing.
      await waitFor(() => (document.querySelector('[data-testid="meteor-bg-job-pill"]')?.textContent ?? '').includes('网络波动'), 'reconnecting pill', 4500)
      expect(deleteCalls).toBe(0)

      navigate({ view: 'projects', overview: true })
      finishJob = true

      await waitFor(() => !!document.querySelector('[data-testid="meteor-bg-job-open"]'), 'ready pill open button', 4500)
      expect(document.querySelector('[data-testid="meteor-bg-job-pill"]')?.textContent).toContain('AI 整理完成（1 项）')

      await click(document.querySelector('[data-testid="meteor-bg-job-open"]')!)
      await waitFor(() => !!document.querySelector('[data-testid="meteor-capture"]'), 'review sheet opened')
      expect(document.querySelector('[data-testid="meteor-capture"]')?.textContent).toContain('初一23班生物课')
      expect(document.querySelector('[data-testid="meteor-bg-job-pill"]')).toBeNull()
    } finally {
      await r.unmount()
    }
  })

  it('explicitly cancels server job via DELETE when user taps Stop on the floating pill', async () => {
    let deleteCalls = 0
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input)
      const method = (init?.method ?? 'GET').toUpperCase()
      if (url.includes('/api/meteor/status')) {
        return new Response(JSON.stringify({ available: true, connection: 'conn-1' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (url.endsWith('/api/meteor/parse/jobs') && method === 'POST') {
        return new Response(JSON.stringify({ jobId: 'job-stop-1', status: 'running' }), {
          status: 202,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (url.endsWith('/api/meteor/parse/jobs/job-stop-1') && method === 'GET') {
        return new Response(JSON.stringify({ jobId: 'job-stop-1', status: 'running' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (url.endsWith('/api/meteor/parse/jobs/job-stop-1') && method === 'DELETE') {
        deleteCalls++
        return new Response(JSON.stringify({ jobId: 'job-stop-1', status: 'canceled' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return new Response('{}', { status: 404 })
    }))

    navigate({ view: 'today' })
    const r = await render(<Shell user={user} onLogout={() => {}} />)
    try {
      await waitFor(() => !!document.querySelector<HTMLTextAreaElement>('textarea[data-meteor-input]'), 'capture input')
      await waitFor(() => !!document.querySelector('.mt-ai-toggle[aria-checked="true"]'), 'AI enabled')
      await type(document.querySelector<HTMLTextAreaElement>('textarea[data-meteor-input]')!, '明天开会')
      await click(document.querySelector('[aria-label="整理并预览"]')!)

      navigate({ view: 'projects', overview: true })
      await waitFor(() => !!document.querySelector('[data-testid="meteor-bg-job-stop"]'), 'stop button')
      await click(document.querySelector('[data-testid="meteor-bg-job-stop"]')!)
      await waitFor(() => deleteCalls === 1, 'DELETE sent to server')
      expect(document.querySelector('[data-testid="meteor-bg-job-pill"]')).toBeNull()
    } finally {
      await r.unmount()
    }
  })

  it('distinguishes network interruption from 422 images_unsupported on image capture', async () => {
    const offline = vi.fn(async () => { throw new TypeError('Load failed') })
    vi.stubGlobal('fetch', offline)
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    const waiting = parseCapture({
      text: '识别课表',
      images: [{ media_type: 'image/jpeg', data: 'abc' }],
      projects: [],
      autoClassify: false,
      defaultMinutes: 10,
      defaultUrgent: false,
      useAI: true,
      connection: 'conn-1',
    })
    await vi.advanceTimersByTimeAsync(601_000)
    vi.useRealTimers()
    const netRes = await waiting
    expect(netRes.imagesUnsupported).toBeFalsy()
    expect(netRes.reason).toBe('submission_unconfirmed')
    expect(netRes.warning).toContain('未能确认提交')
    expect(netRes.warning).not.toContain('是否支持识图')

    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const url = String(input)
      if (url.endsWith('/api/meteor/parse/jobs')) {
        return new Response(JSON.stringify({
          jobId: 'job-422',
          status: 'error',
          error: { code: 'images_unsupported', message: 'no vision', status: 422 },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      return new Response('{}', { status: 404 })
    }))
    const visRes = await parseCapture({
      text: '识别课表',
      images: [{ media_type: 'image/jpeg', data: 'abc' }],
      projects: [],
      autoClassify: false,
      defaultMinutes: 10,
      defaultUrgent: false,
      useAI: true,
      connection: 'conn-1',
    })
    expect(visRes.imagesUnsupported).toBe(true)
    expect(visRes.warning).toContain('不支持图片识别')
  })

  it('keeps Calendar Agent running across leaving Calendar and restores outcome via the floating pill', async () => {
    let finishAgent = false
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input)
      const method = (init?.method ?? 'GET').toUpperCase()
      if (url.includes('/api/meteor/status')) {
        return new Response(JSON.stringify({ available: true, connection: 'conn-1' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (url.endsWith('/api/meteor/calendar-agent/jobs') && method === 'POST') {
        return new Response(JSON.stringify({ jobId: 'cal-job-1', status: 'running' }), {
          status: 202,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (url.endsWith('/api/meteor/calendar-agent/jobs/cal-job-1') && method === 'GET') {
        if (!finishAgent) {
          return new Response(JSON.stringify({ jobId: 'cal-job-1', status: 'running' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        }
        return new Response(JSON.stringify({
          jobId: 'cal-job-1',
          status: 'done',
          result: { mode: 'answer', reply: '• 本周三记得带实验数据' },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      return new Response('{}', { status: 404 })
    }))

    navigate({ view: 'month' })
    const r = await render(<Shell user={user} onLogout={() => {}} />)
    try {
      await waitFor(() => !!document.querySelector('[data-testid="meteor-calendar-agent-bar"]'), 'calendar agent bar')
      await waitFor(() => !!document.querySelector('[data-testid="meteor-calendar-agent-bar"] .mt-ai-toggle[aria-checked="true"]'), 'AI enabled in calendar agent')
      const input = document.querySelector<HTMLTextAreaElement>('[data-testid="meteor-calendar-agent-bar"] textarea[data-meteor-input]')!
      await type(input, '这周要准备什么？')
      await click(document.querySelector('[data-testid="meteor-calendar-agent-bar"] button.mt-cta')!)

      navigate({ view: 'today' })
      await waitFor(() => !!document.querySelector('[data-testid="meteor-bg-job-pill"]'), 'agent pill on Today')
      expect(document.querySelector('[data-testid="meteor-bg-job-pill"]')?.textContent).toContain('日历助手正在后台处理')

      finishAgent = true
      await waitFor(() => !!document.querySelector('[data-testid="meteor-bg-job-open"]'), 'agent ready button', 4000)
      expect(document.querySelector('[data-testid="meteor-bg-job-pill"]')?.textContent).toContain('日历助手已就绪')

      await click(document.querySelector('[data-testid="meteor-bg-job-open"]')!)
      await waitFor(() => (document.querySelector('[data-testid="meteor-calendar-agent-bar"]')?.textContent ?? '').includes('本周三记得带实验数据'), 'calendar agent answer restored')
    } finally {
      await r.unmount()
    }
  })
})

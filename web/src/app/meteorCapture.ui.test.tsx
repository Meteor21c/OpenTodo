// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { db, useDatabase } from '../lib/db'
import { resetDeviceId } from '../lib/ops'
import { meteorRequest } from '../lib/meteorRequest'
import type { User } from '../lib/types'
import { click, minWidthPx, render, type, waitFor } from '../ui/test-utils'
import { Shell } from './Shell'
import { navigate } from './router'
import { writeQuickAddDraft, QUICK_ADD_DRAFT_KEYS } from './quickadd/draft'
import MeteorCapture from './MeteorCapture'

const user: User = { id: 'u1', email: 'ada@example.com', name: 'Ada', role: 'owner', createdAt: 1 }
const dialog = () => document.querySelector<HTMLElement>('[data-testid="meteor-capture"]')
const input = () => dialog()!.querySelector<HTMLTextAreaElement>('textarea')!
const action = (label: string) => [...dialog()!.querySelectorAll('button')].find((b) => b.textContent === label)!
const original = window.matchMedia
let width = 1280
let n = 0
let providerCalls: string[] = []

beforeEach(() => {
  useDatabase('meteor-ui-' + Date.now() + '-' + n++)
  resetDeviceId()
  localStorage.clear()
  width = 1280
  providerCalls = []
  window.matchMedia = ((q: string) => ({
    matches: minWidthPx(q) <= width, media: q, onchange: null,
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false,
  })) as typeof window.matchMedia
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (String(url).includes('/api/meteor/parse')) {
      providerCalls.push(String(init?.body))
      return new Response('{"error":{"code":"assistant_disabled","message":"offline"}}', { status: 409, headers: { 'Content-Type': 'application/json' } })
    }
    return new Response('{}', { status: 404 })
  }))
})

afterEach(() => {
  window.matchMedia = original
  meteorRequest.set(null)
  vi.unstubAllGlobals()
})

describe('Chinese capture', () => {
  it('desktop sidebar → local multi-task review → edit → confirm; never calls a provider', async () => {
    navigate({ view: 'today' })
    const r = await render(<Shell user={user} onLogout={() => {}} />)
    await waitFor(() => !!document.querySelector('[data-meteor-launch]'), 'desktop capture button')
    await click(document.querySelector('[data-meteor-launch]')!)
    await waitFor(() => !!dialog(), 'capture')
    await click(action('试用示例'))
    await click(action('本地整理'))
    await waitFor(() => dialog()!.querySelectorAll('fieldset').length === 2, 'review of two tasks')
    expect(await db.tasks.count()).toBe(0)
    expect(await db.labels.count()).toBe(0)
    expect(dialog()!.querySelector<HTMLInputElement>('input[type="time"]')?.value).toBe('15:00')
    expect(dialog()!.querySelector<HTMLInputElement>('input[type="number"]')?.value).toBe('30')
    expect(dialog()!.querySelector<HTMLSelectElement>('select')?.value).toBe('alarm')
    await type(dialog()!.querySelector('fieldset input')!, '学术组会')
    await click(action('确认添加'))
    await waitFor(async () => (await db.tasks.count()) === 2 && !dialog(), 'saved')
    expect((await db.tasks.toArray()).find((t) => t.title === '学术组会')?.description).toBe('带上实验数据')
    expect((await db.reminders.toArray()).some((x) => x.urgent)).toBe(true)
    expect(providerCalls).toEqual([])
    await r.unmount()
  })

  it('the phone plus sheet carries text into the review; cancelling leaves the original unchanged', async () => {
    width = 390
    navigate({ view: 'upcoming' })
    const r = await render(<Shell user={user} onLogout={() => {}} />)
    await waitFor(() => !!document.querySelector('[data-add-button]'), 'phone plus')
    await click(document.querySelector('[data-add-button]')!)
    await waitFor(() => !!document.querySelector('[data-quick-add-sheet] textarea'))
    await type(document.querySelector('[data-quick-add-sheet] textarea')!, '明天下午五点买菜')
    await click(document.querySelector('[data-quick-add-sheet] [data-meteor-launch]')!)
    await waitFor(() => !!dialog(), 'capture')
    expect(input().value).toBe('明天下午五点买菜')
    await click(action('本地整理'))
    await click(dialog()!.querySelector('[data-overlay-close]')!)
    await waitFor(() => !dialog())
    expect(await db.tasks.count()).toEqual(0)
    await click(document.querySelector('[data-add-button]')!)
    await waitFor(() => !!document.querySelector('[data-quick-add-sheet] textarea'))
    expect(document.querySelector<HTMLTextAreaElement>('[data-quick-add-sheet] textarea')?.value).toBe('明天下午五点买菜')
    await r.unmount()
  })

  it('the AI button is explicit and an unavailable model still gives a review, with no write', async () => {
    const r = await render(<MeteorCapture user={user} fromSheet={false} />)
    await type(input(), '明天下午四点开会')
    expect(providerCalls).toHaveLength(0)
    await click(action('AI 整理'))
    await waitFor(() => !!dialog()!.querySelector('fieldset'))
    expect(providerCalls).toHaveLength(1)
    expect(JSON.parse(providerCalls[0])).toMatchObject({ text: '明天下午四点开会', consent: true })
    expect(dialog()!.textContent).toContain('本机整理')
    expect(dialog()!.textContent).toContain('服务器尚未配置 AI')
    expect(await db.tasks.count()).toBe(0)
    await r.unmount()
  })

  it('an AI suggestion cannot write or choose a shared project before review', async () => {
    const task = { title: '复核结果', due: '2032-07-20T14:00', notes: '看表格', project: '课题组', reminderMinutes: 10, urgent: true }
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ tasks: [task] }), { headers: { 'Content-Type': 'application/json' } })))
    const r = await render(<MeteorCapture user={user} fromSheet={false} />)
    await type(input(), '看一下结果')
    await click(action('AI 整理'))
    await waitFor(() => !!dialog()!.querySelector('fieldset'))
    expect(dialog()!.textContent).toContain('AI 已整理')
    expect(await db.tasks.count()).toBe(0)
    await click(action('确认添加'))
    await waitFor(async () => (await db.tasks.count()) === 1)
    const [saved] = await db.tasks.toArray()
    expect(saved).toMatchObject({ title: '复核结果', project_id: null, description: '看表格' })
    expect(await db.labels.get(saved.labels[0])).toMatchObject({ name: '课题组' })
    await r.unmount()
  })

  it('does not offer remote capture for non-owners, and prevents an overlong request', async () => {
    writeQuickAddDraft(QUICK_ADD_DRAFT_KEYS.sheet, { value: '学'.repeat(2001) })
    const r = await render(<MeteorCapture user={{ id: 'u2', role: 'member' }} fromSheet />)
    expect(action('AI 整理')).toBeUndefined()
    expect(action('本地整理').disabled).toBe(true)
    await type(input(), '明天开会')
    await click(action('本地整理'))
    const select = dialog()!.querySelector<HTMLSelectElement>('select')!
    await act(async () => {
      select.value = 'alarm'
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(dialog()!.textContent).toContain('09:00')
    expect(providerCalls).toHaveLength(0)
    await r.unmount()
  })
})

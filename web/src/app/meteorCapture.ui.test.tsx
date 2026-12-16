// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { db, useDatabase } from '../lib/db'
import { logicalToday } from '../lib/dates'
import { createProject, createTask, resetDeviceId } from '../lib/ops'
import { createLabel } from '../lib/labels'
import { classicDesktop, classicPhone, meteorRequest } from '../lib/meteorRequest'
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
  vi.unstubAllEnvs()
})

describe('Desktop agenda', () => {
  const rail = () => document.querySelector<HTMLElement>('[data-meteor-rail]')!
  const button = (label: string) => [...rail().querySelectorAll('button')].find(b => b.textContent === label)!
  const home = () => document.querySelector<HTMLElement>('.mt-desktop')!
  const desktop = async () => {
    vi.stubEnv('VITE_METEOR_DESKTOP', '1')
    navigate({ view: 'today' })
    const r = await render(<Shell user={user} onLogout={() => {}} />)
    await waitFor(() => !!rail(), 'docked capture')
    return r
  }

  it('keeps an editable local review across day, label, task detail and route changes until confirmation', async () => {
    const label = await createLabel({ name: '科研' })
    await createTask({ title: '今天的任务', due: { date: logicalToday() }, labels: [label] })
    const r = await desktop()
    await waitFor(() => !!home().querySelector('.mt-item') && !!home().querySelector('.mt-cat'))
    expect(home().querySelector('.mt-sidenav b')?.textContent).toBe('1')
    expect(home().querySelector('.mt-cat b')?.textContent).toBe('1')
    await click(button('试用示例'))
    await click(button('本地整理'))
    await waitFor(() => rail().querySelectorAll('.mt-draft').length === 2)
    await click(home().querySelector('[aria-label="下一周"]')!)
    expect(home().querySelector('.mt-item')).toBeNull()
    await click(home().querySelector('.mt-cat')!)
    expect(home().querySelector('h1')?.textContent).toBe('科研')
    await click(home().querySelector('.mt-item')!)
    await waitFor(() => home().hasAttribute('data-detail'))
    await click(home().querySelector('.mt-compose')!)
    await waitFor(() => !home().hasAttribute('data-detail'))
    await click(rail().querySelector('.mt-draft')!)
    await type(rail().querySelector('fieldset input')!, '复查开题材料')
    await type(rail().querySelector('input[type=number]')!, '45')
    await act(async () => navigate({ view: 'inbox' }))
    await waitFor(() => !home())
    await act(async () => navigate({ view: 'today' }))
    await waitFor(() => !!rail()?.querySelector('fieldset input'))
    expect(rail().querySelector<HTMLInputElement>('fieldset input')?.value).toBe('复查开题材料')
    await click(button('完成修改'))
    expect(rail().textContent).toContain('14:15 闹钟')
    expect(await db.tasks.count()).toBe(1)
    expect(JSON.stringify(localStorage)).not.toContain('复查开题材料')
    await click(button('确认添加 2 项'))
    await waitFor(async () => (await db.tasks.count()) === 3 && !!rail().querySelector('textarea'))
    expect(rail().querySelector('textarea')?.value).toBe('')
    expect((await db.reminders.toArray()).some(t => t.urgent && t.offset_minutes === -45)).toBe(true)
    expect(providerCalls).toEqual([])
    await r.unmount()
  })

  it('keeps the classic choice independent and exposes the original routes', async () => {
    vi.stubEnv('VITE_METEOR_PHONE', '1')
    const r = await desktop()
    await click(home().querySelector('[aria-label="全部功能"]')!)
    expect(home().querySelector('[data-sidebar-primary]')).not.toBeNull()
    await click(home().querySelector('.mt-side-back')!)
    await click(home().querySelector('.mt-account')!)
    const change = [...document.querySelectorAll('[data-meteor-sheet] button')].find(b => b.textContent === '切换到经典界面')
    await click(change!)
    await waitFor(() => !home() && !!document.querySelector('[data-meteor-launch]'))
    expect(classicDesktop.get()).toBe(true)
    expect(classicPhone.get()).toBe(false)
    await click([...document.querySelectorAll('[data-sidebar-item]')].find(b => b.textContent?.includes('切换到流星日程'))!)
    await waitFor(() => !!rail())
    expect(classicDesktop.get()).toBe(false)
    await r.unmount()
  })

  it('does not mount a desktop review for a member', async () => {
    vi.stubEnv('VITE_METEOR_DESKTOP', '1')
    navigate({ view: 'today' })
    const r = await render(<Shell user={{ ...user, role: 'member' }} onLogout={() => {}} />)
    await waitFor(() => !!document.querySelector('[data-meteor-launch]'))
    expect(rail()).toBeNull()
    await r.unmount()
  })

  it('retains offline local capture and never silently submits to AI', async () => {
    const network = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    try {
      const r = await desktop()
      await type(rail().querySelector('textarea')!, '周五下午五点开会')
      expect(button('AI 整理')).toBeUndefined()
      await click(button('本地整理'))
      await waitFor(() => !!rail().querySelector('.mt-draft'))
      expect(await db.tasks.count()).toBe(0)
      expect(providerCalls).toHaveLength(0)
      await r.unmount()
    } finally { network.mockRestore() }
  })
})

describe('Chinese capture', () => {
  it('Meteor phone reviews each card before saving, edits the actual alarm time, and returns to the saved date', async () => {
    vi.stubEnv('VITE_METEOR_PHONE', '1')
    width = 390
    navigate({ view: 'today' })
    const r = await render(<Shell user={user} onLogout={() => {}} />)
    await waitFor(() => !!document.querySelector('.mt-compose'), 'phone capture')
    expect(document.querySelector('[data-tab-bar]')).toBeNull()
    await click(document.querySelector('.mt-compose')!)
    await waitFor(() => !!dialog())
    await click(action('试用示例'))
    await click(action('本地整理'))
    await waitFor(() => dialog()!.querySelectorAll('.mt-draft').length === 2)
    expect(dialog()!.textContent).toContain('14:30 闹钟')
    await click(dialog()!.querySelector('.mt-draft')!)
    await type(dialog()!.querySelector('input[type=number]')!, '45')
    await type(dialog()!.querySelector('fieldset input')!, '开题讨论')
    await click(action('完成修改'))
    expect(dialog()!.textContent).toContain('14:15 闹钟')
    expect(await db.tasks.count()).toBe(0)
    expect(await db.labels.count()).toBe(0)
    await click(action('确认添加 2 项'))
    await waitFor(() => !!document.querySelector('.mt-row') && !dialog(), 'saved phone agenda')
    expect((await db.tasks.toArray()).some(t => t.title === '开题讨论' && t.description === '带上电脑')).toBe(true)
    expect((await db.reminders.toArray()).some(t => t.urgent && t.offset_minutes === -45)).toBe(true)
    expect(providerCalls).toEqual([])
    await r.unmount()
  })

  it('guards read-only rows, keeps unscheduled tasks on the list, and uses the normal undoable completion path', async () => {
    vi.stubEnv('VITE_METEOR_PHONE', '1')
    width = 390
    const project = await createProject({ name: 'Shared' })
    const due = { date: logicalToday() }
    const id = await createTask({ title: '可编辑', due })
    await createTask({ title: '仅供查看', due, project_id: project })
    await createTask({ title: '稍后安排' })
    await db.memberships.put({ projectId: project, role: 'viewer', ownerId: 'someone', members: [] })
    navigate({ view: 'today' })
    const r = await render(<Shell user={user} onLogout={() => {}} />)
    const main = () => document.querySelector('[data-testid="meteor-day"]')!
    await waitFor(() => document.querySelectorAll('.mt-row').length === 2)
    expect(main().querySelector<HTMLButtonElement>('[aria-label="完成 仅供查看"]')?.disabled).toBe(true)
    await click(main().querySelector('[aria-label="完成 可编辑"]')!)
    await waitFor(async () => !!(await db.tasks.get(id))?.completed_at)
    await waitFor(() => !!main().querySelector('.mt-view-completed'))
    await click(main().querySelector('.mt-view-completed')!)
    await click(main().querySelector('[aria-label="恢复 可编辑"]')!)
    await waitFor(async () => (await db.tasks.get(id))?.completed_at === null)
    await click(main().querySelectorAll('.mt-nav-item')[2])
    expect(main().textContent).toContain('稍后安排')
    await r.unmount()
  })

  it('requires a deliberate AI tap on the phone and preserves review when the provider fails', async () => {
    vi.stubEnv('VITE_METEOR_PHONE', '1')
    width = 390
    const r = await render(<MeteorCapture user={user} fromSheet={false} />)
    await type(input(), '明天上午十一点组会')
    expect(providerCalls).toHaveLength(0)
    await click(action('AI 整理'))
    await waitFor(() => !!dialog()?.querySelector('.mt-draft'))
    expect(providerCalls).toHaveLength(1)
    expect(dialog()!.textContent).toContain('服务器尚未配置 AI')
    expect(await db.tasks.count()).toBe(0)
    await r.unmount()
  })

  it('shows local-only capture while offline and does not contact a model', async () => {
    vi.stubEnv('VITE_METEOR_PHONE', '1')
    width = 390
    const network = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    try {
      const r = await render(<MeteorCapture user={user} fromSheet={false} />)
      await type(input(), '明天上午十一点组会')
      expect(action('AI 整理')).toBeUndefined()
      await click(action('本地整理'))
      await waitFor(() => !!dialog()?.querySelector('.mt-draft'))
      expect(providerCalls).toHaveLength(0)
      expect(await db.tasks.count()).toBe(0)
      await r.unmount()
    } finally { network.mockRestore() }
  })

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

// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { db, setMeta, useDatabase } from '../lib/db'
import { CURRENT_WORKSPACE_KEY } from '../lib/workspaces'
import { reviewKey } from '../lib/meteorReview'
import { addDaysISO, logicalToday } from '../lib/dates'
import { serializeScheduleLink } from '../lib/meteorLinks'
import { readMeteorPrefs } from '../lib/meteorPrefs'
import { createProject, createTask, resetDeviceId } from '../lib/ops'
import { USER_PREFS_ID } from '../lib/userPrefs'
import { createLabel } from '../lib/labels'
import { meteorRequest } from '../lib/meteorRequest'
import type { User } from '../lib/types'
import { click, minWidthPx, render, type, waitFor } from '../ui/test-utils'
import { Shell } from './Shell'
import { navigate } from './router'
import { refreshCaptureAccess } from './meteor/useCaptureAccess'
import { writeQuickAddDraft, QUICK_ADD_DRAFT_KEYS } from './quickadd/draft'
import MeteorCapture from './MeteorCapture'

const user: User = { id: 'u1', email: 'ada@example.com', name: 'Ada', role: 'owner', createdAt: 1 }
const dialog = () => document.querySelector<HTMLElement>('[data-testid="meteor-capture"]')
const input = () => dialog()!.querySelector<HTMLTextAreaElement>('textarea')!
const action = (label: string) => [...dialog()!.querySelectorAll('button')].find((b) => b.textContent === label)!
const original = window.matchMedia
let width = 1280
let connected = false
let standalone = false
let personalRevision: string | undefined
let n = 0
let providerCalls: string[] = []
let firstQuestion = false
let successfulDraft: string | undefined
const jobsPath = '/api/meteor/parse/jobs'

beforeEach(() => {
  useDatabase('meteor-ui-' + Date.now() + '-' + n++)
  resetDeviceId()
  localStorage.clear()
  sessionStorage.clear()
  width = 1280
  connected = false
  standalone = false
  personalRevision = undefined
  providerCalls = []
  successfulDraft = undefined
  firstQuestion = false
  window.matchMedia = ((q: string) => ({
    matches: minWidthPx(q) <= width, media: q, onchange: null,
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false,
  })) as typeof window.matchMedia
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (String(url).includes('/api/meteor/status')) return new Response(JSON.stringify({ available: connected, connection: personalRevision, standalone }))
    if (String(url) === jobsPath && init?.method === 'POST') {
      providerCalls.push(String(init?.body))
      if (firstQuestion && providerCalls.length === 1) return Response.json({ jobId: 'ask', status: 'done', result: {
        kind: 'clarify', tasks: [], question: '还没收到课表，请提供图片或文字。', actions: ['attach', 'paste', 'choose_source', 'text_only'],
      } })
      if (!successfulDraft) return Response.json({ error: { code: 'assistant_disabled', message: 'offline' } }, { status: 409 })
      const task = { title: successfulDraft, notes: '', project: '', due: '', reminderMinutes: null, urgent: false }
      return Response.json({ jobId: `job-${providerCalls.length}`, status: 'done', result: { kind: 'drafts', tasks: [task] } })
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

const entry = () => document.querySelector<HTMLTextAreaElement>('textarea[data-meteor-input]')!
const aiSwitch = () => document.querySelector<HTMLButtonElement>('.mt-entry-info [role="switch"]')!
const connect = () => document.querySelector<HTMLButtonElement>('.mt-entry-info .mt-connect')!
const entryError = () => document.querySelector('.mt-entry-info [role="alert"]')?.textContent
const submit = () => click(document.querySelector('[aria-label="整理并预览"]')!)
const option = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('[data-meteor-sheet] button')].find(b => b.textContent === text)!
async function shell(role: User['role'] = 'owner') {
  vi.stubEnv('VITE_METEOR_DESKTOP', '1')
  vi.stubEnv('VITE_METEOR_PHONE', '1')
  navigate({ view: 'today' })
  const r = await render(<Shell user={{ ...user, role }} onLogout={() => {}} />)
  await waitFor(() => !!entry() && !!document.querySelector('.mt-sider') && !!document.querySelector('.mt-brief'), 'workspace')
  return r
}

describe('Meteor workspace', () => {
  it.each(['owner', 'member'] as const)('keeps AI off for an unlinked %s and returns from settings with the draft intact', async role => {
    connected = true // An old owner-only availability flag, without a personal revision.
    localStorage.setItem('ot.meteor.consent.u1', 'ai')
    const view = await shell(role)
    try {
      await waitFor(() => connect()?.textContent === '连接 AI')
      expect(aiSwitch()).toBeNull()
      await type(entry(), '周四整理资料')
      await click(connect())
      await waitFor(() => !!document.querySelector('.mt-entry-wrap[hidden]'))
      expect(location.pathname).toBe('/settings/ai')
      personalRevision = 'connected-after-login'
      await act(async () => { refreshCaptureAccess(); navigate({ view: 'today' }) })
      await waitFor(() => aiSwitch()?.getAttribute('aria-checked') === 'true')
      expect(entry().value).toBe('周四整理资料')
      expect(providerCalls).toHaveLength(0)
      expect(await db.tasks.count()).toBe(0)
    } finally { await view.unmount() }
  })

  it('persists a local choice, then submits the latest personal selection once only on request', async () => {
    connected = true
    personalRevision = 'before'
    successfulDraft = '汇总周四资料'
    const view = await shell('member')
    try {
      await waitFor(() => aiSwitch()?.getAttribute('aria-checked') === 'true')
      await type(entry(), '周四整理资料')
      await click(aiSwitch())
      expect(aiSwitch().getAttribute('aria-checked')).toBe('false')
      expect(localStorage.getItem('ot.meteor.consent.u1.personal')).toBe('local')
      personalRevision = 'after'
      await act(async () => refreshCaptureAccess())
      await submit()
      await waitFor(() => !!dialog()?.querySelector('.mt-draft'))
      expect(providerCalls).toHaveLength(0)
      await click(action('编辑原文'))
      expect(entry().value).toBe('周四整理资料')
      await click(aiSwitch())
      expect(localStorage.getItem('ot.meteor.consent.u1.personal')).toBe('ai')
      expect(providerCalls).toHaveLength(0)
      await submit()
      await waitFor(() => !!dialog()?.querySelector('.mt-draft'))
      expect(providerCalls).toHaveLength(1)
      expect(JSON.parse(providerCalls[0])).toMatchObject({ connection: 'after', consent: true, mode: 'quick', shareCandidates: false })
      expect(dialog()?.querySelector('.mt-draft')?.textContent).toContain(successfulDraft)
      expect(dialog()?.textContent).toContain('AI 已整理')
      expect(await db.tasks.count()).toBe(0)
    } finally { await view.unmount() }
  })

  it('retries a failed status read without posting text and keeps rejected input in place for reconnection', async () => {
    let mode: 'down' | 'ready' | 'check' = 'down'
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url) === '/api/meteor/status') return mode === 'down' ? Response.json({}, { status: 503 }) :
        Response.json(mode === 'ready' ? { available: true, connection: 'v1' } : { available: false, reason: 'check' })
      if (String(url) === jobsPath && init?.method === 'POST') {
        providerCalls.push(String(init?.body))
        mode = 'check'
        return Response.json({ error: { code: 'connection_rejected', message: 'private error' } }, { status: 502 })
      }
      return Response.json({}, { status: 404 })
    }))
    const view = await shell()
    try {
      await waitFor(() => connect()?.textContent === '连接检查失败，重试')
      expect(aiSwitch().disabled).toBe(true)
      await type(entry(), '周五读书')
      mode = 'ready'
      await click(connect())
      await waitFor(() => aiSwitch()?.getAttribute('aria-checked') === 'true')
      expect(providerCalls).toHaveLength(0)
      await submit()
      await waitFor(() => !!entryError())
      expect(entryError()).toContain('流星 API 授权已失效，请重新连接')
      expect(document.body.textContent).not.toContain('private error')
      expect(dialog()).toBeNull()
      expect(entry().value).toBe('周五读书')
      await waitFor(() => connect()?.textContent === '检查连接', 'refresh rejected grant without resubmitting')
      expect(aiSwitch()).toBeNull()
      expect(providerCalls).toHaveLength(1)
      expect(fetch).not.toHaveBeenCalledWith('/api/meteor/parse', expect.anything())
      expect(await db.tasks.count()).toBe(0)
    } finally { await view.unmount() }
  })

  it('never treats a pending status as a choice to send or use local rules', async () => {
    let complete!: (r: Response) => void
    vi.stubGlobal('fetch', vi.fn((url: string) => url === '/api/meteor/status' ?
      new Promise<Response>(resolve => { complete = resolve }) : Promise.resolve(Response.json({}, { status: 404 }))))
    const view = await shell()
    try {
      await waitFor(() => !!complete && !!aiSwitch())
      await type(entry(), '周三去公园')
      expect(aiSwitch().disabled).toBe(true)
      expect(document.querySelector<HTMLButtonElement>('[aria-label="整理并预览"]')?.disabled).toBe(true)
      await act(async () => { entry().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })
      expect(dialog()).toBeNull()
      await act(async () => complete(Response.json({ available: true, connection: 'v1' })))
      await waitFor(() => !aiSwitch().disabled)
      expect(entry().value).toBe('周三去公园')
      expect(dialog()).toBeNull()
    } finally { await view.unmount() }
  })

  it('keeps early input while the default workspace resolves and isolates other workspaces', async () => {
    const view = await shell()
    const original = entry()
    try {
      await type(original, '保留启动时的草稿')
      const space = { id: 'home', name: '个人', icon: '', color: '', default: true, role: 'owner' as const, ownerId: user.id }
      await act(async () => {
        await db.workspaces.bulkPut([space, { ...space, name: '其他', id: 'other', default: false }])
      })
      const scoped = () => Object.keys(JSON.parse(sessionStorage.getItem('ot.draft.meteor.' + user.id) || '{}'))
      await waitFor(() => scoped().includes(reviewKey(user.id, 'home')), 'adopt first default workspace')
      expect(scoped()).toEqual([reviewKey(user.id, 'home')])
      expect(entry()).toBe(original)
      expect(entry().value).toBe('保留启动时的草稿')
      await act(async () => { await setMeta(CURRENT_WORKSPACE_KEY, 'other') })
      await waitFor(() => entry()?.value === '')
      await act(async () => { await setMeta(CURRENT_WORKSPACE_KEY, 'home') })
      await waitFor(() => entry()?.value === '保留启动时的草稿')
      expect(providerCalls).toHaveLength(0)
      expect(await db.tasks.count()).toBe(0)
    } finally { await view.unmount() }
  })

  it('chooses a recipient and category explicitly without sending the directory or saving anything', async () => {
    const projectId = await createProject({ name: '实验室' })
    await db.memberships.put({ projectId, role: 'owner', ownerId: 'u1', members: [
      { userId: 'u2', name: '林夏', email: 'lin@example.com', role: 'editor' },
    ] })
    connected = true
    standalone = true
    successfulDraft = '核对图表'
    localStorage.setItem('ot.meteor.consent.u1', 'ai')
    const r = await shell()
    await waitFor(() => aiSwitch()?.getAttribute('aria-checked') === 'true')
    await act(async () => { entry().focus() })
    await type(entry(), '明天核对图表 @林')
    await waitFor(() => !!document.querySelector('.mt-suggest button'))
    const member = document.querySelector<HTMLButtonElement>('.mt-suggest button')!
    expect(member.textContent).toContain('分派 · 实验室')
    await click(member)
    expect(entry().value).toBe('明天核对图表')
    await type(entry(), '明天核对图表 #科研')
    await click(document.querySelector('.mt-suggest button')!)
    expect(document.querySelector('.mt-context-project')?.textContent).toBe('共享 · 实验室')
    expect(document.querySelector('.mt-context-members')?.textContent).toBe('1 人可见')
    expect(document.querySelector('.mt-context-extra')?.textContent).toBe('林夏 · #科研')
    expect(providerCalls).toHaveLength(0)
    await submit()
    await waitFor(() => !!dialog()?.querySelector('.mt-draft'))
    expect(providerCalls).toHaveLength(1)
    expect(JSON.parse(providerCalls[0]).text).toBe('明天核对图表')
    expect(providerCalls[0]).not.toMatch(/林夏|实验室|lin@example|assigneeId|projectId/)
    expect(dialog()?.textContent).toContain('共享 · 实验室 · 林夏')
    expect(await db.tasks.count()).toBe(0)
    await click(action('编辑原文'))
    await click(document.querySelector('.mt-context button')!)
    await submit()
    await waitFor(() => !!dialog()?.querySelector('.mt-draft'))
    expect(providerCalls).toHaveLength(2)
    expect(providerCalls[1]).not.toMatch(/林夏|实验室|lin@example|assigneeId|projectId/)
    expect(dialog()?.textContent).not.toContain('实验室')
    await r.unmount()
  })

  it('never displays an interrupted review on a hidden entry route', async () => {
    const r = await shell()
    await type(entry(), '记下一个想法')
    await submit()
    await waitFor(() => !!dialog()?.querySelector('.mt-draft'))
    await r.unmount()
    navigate({ view: 'settings' })
    const second = await render(<Shell user={user} onLogout={() => {}} />)
    await waitFor(() => !!document.querySelector('.mt-entry-wrap[hidden]'))
    expect(dialog()).toBeNull()
    await act(async () => navigate({ view: 'today' }))
    await waitFor(() => !!dialog()?.querySelector('.mt-draft'))
    expect(dialog()!.textContent).toContain('记下一个想法')
    expect(await db.tasks.count()).toBe(0)
    await second.unmount()
  })

  it('keeps a single scoped composer, drafts and navigation on every task route', async () => {
    const label = await createLabel({ name: '科研' })
    const projectId = await createProject({ name: '课题攻关' })
    await createTask({ title: '今天的任务', due: { date: logicalToday() }, labels: [label] })
    const r = await shell()
    await waitFor(() => !!document.querySelector('.mt-cat') && !!document.querySelector('.mt-item'))
    expect(document.querySelector('.mt-sidenav b')?.textContent).toBe('1')
    expect(document.querySelector('.mt-cat b')?.textContent).toBe('1')
    expect(document.querySelector('[data-meteor-rail]')).toBeNull()
    expect(document.querySelectorAll('[data-meteor-input]')).toHaveLength(1)
    await type(entry(), '明天下午三点开组会')
    await click(document.querySelector('.mt-cat')!)
    await waitFor(() => !!document.querySelector('.mt-entry-wrap[hidden]'))
    await act(async () => navigate({ view: 'project', id: projectId }))
    await waitFor(() => !!entry() && !document.querySelector('.mt-entry-wrap[hidden]'))
    expect(entry().value).toBe('明天下午三点开组会')
    await submit()
    await waitFor(() => !!dialog()?.querySelector('.mt-draft'))
    expect(await db.tasks.count()).toBe(1)
    await click(dialog()!.querySelector('[data-overlay-close]')!)
    await click(document.querySelector('[aria-label="今天"]')!)
    await waitFor(() => !!document.querySelector('[data-testid="meteor-day"]'))
    await click(document.querySelector('.mt-resume')!)
    await waitFor(() => !!dialog()?.querySelector('.mt-draft'))
    await click(action('确认添加 1 项'))
    await waitFor(async () => (await db.tasks.count()) === 2 && !!entry())
    expect(entry().value).toBe('')
    expect(JSON.stringify(sessionStorage)).not.toContain('明天下午三点开组会')
    expect(providerCalls).toHaveLength(0)
    await r.unmount()
  })

  it('asks for a missing timetable through AI and includes the original request when the user supplies text', async () => {
    connected = true
    firstQuestion = true
    personalRevision = 'personal-revision'
    successfulDraft = '数据结构'
    const r = await shell('member')
    try {
      await waitFor(() => aiSwitch()?.getAttribute('aria-checked') === 'true')
      const request = '帮我识别这张课表'
      await type(entry(), request)
      await submit()
      await waitFor(() => !!dialog()?.querySelector('[data-testid="meteor-material-question"]'))
      expect(dialog()?.textContent).toContain('还没收到课表')
      expect(dialog()?.querySelector('blockquote')?.textContent).toBe(request)
      expect(dialog()?.querySelector('.mt-draft')).toBeNull()
      expect(action('补图片')).toBeTruthy()
      expect(action('选择已有课表')).toBeTruthy()
      expect(providerCalls).toHaveLength(1)
      expect(await db.tasks.count()).toBe(0)
      await click(action('粘贴课表'))
      const detail = '周四上午九点上数据结构课'
      await type(dialog()!.querySelector<HTMLTextAreaElement>('textarea[aria-label="补充内容"]')!, detail)
      expect(providerCalls).toHaveLength(1)
      await click(action('继续整理'))
      await waitFor(() => !!dialog()?.querySelector('.mt-draft'))
      expect(providerCalls).toHaveLength(2)
      expect(JSON.parse(providerCalls[1])).toMatchObject({ text: `${request}\n${detail}`, sourceProvided: true })
      expect(dialog()?.querySelector('.mt-draft')?.textContent).toContain(successfulDraft)
      expect(await db.tasks.count()).toBe(0)
    } finally { await r.unmount() }
  })

  it('uses a member’s own grant and only tries local parsing after an explicit choice', async () => {
    connected = true
    personalRevision = 'personal-revision'
    const r = await shell('member')
    await waitFor(() => aiSwitch()?.getAttribute('aria-checked') === 'true')
    await type(entry(), '明天整理图表')
    expect(providerCalls).toHaveLength(0)
    await submit()
    await waitFor(() => !!entryError())
    expect(providerCalls).toHaveLength(1)
    expect(JSON.parse(providerCalls[0])).toMatchObject({ consent: true, connection: personalRevision })
    expect(entryError()).toContain('服务器尚未配置 AI')
    expect(entry().value).toBe('明天整理图表')
    expect(dialog()).toBeNull()
    expect(await db.tasks.count()).toBe(0)
    const actions = [...document.querySelectorAll<HTMLButtonElement>('.mt-intake-actions button')]
    expect(actions.map(button => button.textContent)).toContain('重试')
    await click(actions.find(button => button.textContent === '用本机试算')!)
    await waitFor(() => !!dialog()?.querySelector('.mt-draft'))
    expect(dialog()?.textContent).toContain('已在本机整理')
    expect(dialog()?.querySelector('.mt-draft')?.textContent).toContain('整理图表')
    expect(providerCalls).toHaveLength(1)
    expect(fetch).not.toHaveBeenCalledWith('/api/meteor/parse', expect.anything())
    expect(await db.tasks.count()).toBe(0)
    await r.unmount()
  })

  it('gives members the same navigation, review, and real collaboration without owner AI', async () => {
    connected = true
    const projectId = await createProject({ name: '研究组' })
    await createTask({ title: '待接手', project_id: projectId })
    await db.memberships.put({ projectId, role: 'editor', ownerId: 'u2', members: [{ userId: 'u1', name: user.name, email: user.email, role: 'editor' }] })
    const r = await shell('member')
    await click(document.querySelector('[aria-label="协作"]')!)
    await waitFor(() => !!document.querySelector('[data-testid="meteor-team"] .mt-plan'))
    expect(document.body.textContent).toContain('我来做')
    await click(document.querySelector('[data-testid="meteor-team"] .mt-plan')!)
    await waitFor(async () => (await db.tasks.toArray())[0]?.assignee_id === 'u1')
    await type(entry(), '周五开会')
    await submit()
    await waitFor(() => !!dialog()?.querySelector('.mt-draft'))
    expect(providerCalls).toHaveLength(0)
    expect(dialog()!.textContent).toContain('本机整理')
    await r.unmount()
  })

  it('makes deadlines and the next week actionable when there is no schedule today', async () => {
    const tomorrow = addDaysISO(logicalToday(), 1)
    await createTask({ title: '将来', due: { date: tomorrow } })
    const id = await createTask({ title: '交稿', deadline: addDaysISO(tomorrow, 2) })
    const r = await shell()
    await waitFor(() => !!document.querySelector('[aria-label="更多操作 · 交稿"]'))
    expect(document.querySelector('[data-testid="meteor-day"]')?.textContent).toContain('未来七天')
    expect(document.querySelectorAll('.mt-ahead .mt-row')).toHaveLength(2)
    await click(document.querySelector('[aria-label="更多操作 · 交稿"]')!)
    await click(document.querySelector('[role="menuitem"][data-menu-label="排入今天"]')!)
    await waitFor(async () => (await db.tasks.get(id))?.due?.date === logicalToday())
    expect((await db.tasks.get(id))?.deadline).toBe(addDaysISO(tomorrow, 2))
    await r.unmount()
  })

  it('requires one opt-in, ignores IME/shift Enter and only sends on a deliberate submission', async () => {
    connected = true
    standalone = true
    successfulDraft = '组会'
    const r = await shell()
    await waitFor(() => document.body.textContent!.includes('选择整理方式'))
    await type(entry(), '明天组会')
    for (const init of [{ isComposing: true }, { keyCode: 229 }, { shiftKey: true }]) {
      await act(async () => { entry().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, ...init })) })
    }
    expect(option('开启 AI 并整理')).toBeUndefined()
    await submit()
    expect(providerCalls).toHaveLength(0)
    await click(option('开启 AI 并整理'))
    await waitFor(() => !!dialog()?.querySelector('.mt-draft'))
    expect(providerCalls).toHaveLength(1)
    expect(JSON.parse(providerCalls[0])).toMatchObject({ text: '明天组会', consent: true })
    expect(dialog()!.textContent).toContain('AI 已整理')
    await click(action('编辑原文'))
    successfulDraft = '读论文'
    await type(entry(), '明天读论文')
    expect(providerCalls).toHaveLength(1)
    await submit()
    await waitFor(() => !!dialog()?.querySelector('.mt-draft'))
    expect(providerCalls).toHaveLength(2)
    expect(JSON.parse(providerCalls[1])).toMatchObject({ text: '明天读论文', consent: true })
    expect(dialog()?.querySelector('.mt-draft')?.textContent).toContain('读论文')
    expect(await db.tasks.count()).toBe(0)
    await r.unmount()
  })
})

describe('Chinese capture', () => {
  it('Meteor phone reviews each card before saving, edits the actual alarm time, and shows the future date on Today', async () => {
    vi.stubEnv('VITE_METEOR_PHONE', '1')
    width = 390
    navigate({ view: 'today' })
    const r = await render(<Shell user={user} onLogout={() => {}} />)
    await waitFor(() => !!document.querySelector('.mt-compose'), 'phone capture')
    expect(document.querySelector('[data-tab-bar]')).toBeNull()
    await click(document.querySelector('[aria-label="录入选项"]')!)
    await click(option('填入示例'))
    await submit()
    await waitFor(() => dialog()!.querySelectorAll('.mt-draft').length === 2)
    expect(dialog()!.textContent).toContain('14:30 闹钟')
    await click(dialog()!.querySelector('.mt-draft')!)
    await type(dialog()!.querySelectorAll<HTMLInputElement>('input[type="time"]')[1]!, '14:15')
    await type(dialog()!.querySelector('fieldset input')!, '开题讨论')
    await click(action('完成修改'))
    expect(dialog()!.textContent).toContain('14:15 闹钟')
    expect(await db.tasks.count()).toBe(0)
    expect(await db.labels.count()).toBe(0)
    await click(action('确认添加 2 项'))
    await waitFor(() => !!document.querySelector('.mt-row') && !dialog(), 'saved phone agenda')
    expect((await db.tasks.toArray()).some(t => t.title === '开题讨论' && t.description === '带上电脑')).toBe(true)
    expect((await db.reminders.toArray()).some(t => t.urgent && t.kind === 'absolute')).toBe(true)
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
    await click(document.querySelectorAll('.mt-nav-item')[2])
    await waitFor(() => !!document.querySelector('[data-testid="meteor-lists"]'))
    const waitBtn = [...document.querySelectorAll<HTMLButtonElement>('.mt-shortcuts button')].find((b) => b.textContent?.includes('待安排'))!
    await click(waitBtn)
    await waitFor(() => !!document.querySelector('[data-testid="meteor-waitlist-view"]') && !!document.body.textContent?.includes('稍后安排'))
    await r.unmount()
  })

  it('uses local review offline even after opting in to AI', async () => {
    connected = true
    standalone = true
    localStorage.setItem('ot.meteor.consent.u1', 'ai')
    width = 390
    const network = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    try {
      const r = await shell()
      await type(entry(), '明天上午十一点组会')
      await submit()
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
    expect(dialog()!.querySelectorAll<HTMLInputElement>('input[type="time"]')[1]?.value).toBe('14:30')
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

  it('keeps the original input on AI failure until the user requests local review, with no write', async () => {
    connected = true
    personalRevision = 'selected'
    const r = await render(<MeteorCapture user={user} fromSheet={false} />)
    await type(input(), '明天下午四点开会')
    expect(providerCalls).toHaveLength(0)
    await waitFor(() => !!action('AI 整理'))
    await click(action('AI 整理'))
    await waitFor(() => !!dialog()?.textContent?.includes('服务器尚未配置 AI'))
    expect(providerCalls).toHaveLength(1)
    expect(JSON.parse(providerCalls[0])).toMatchObject({ text: '明天下午四点开会', consent: true })
    expect(input().value).toBe('明天下午四点开会')
    expect(dialog()!.querySelector('fieldset')).toBeNull()
    expect(await db.tasks.count()).toBe(0)
    await click(action('本地整理'))
    await waitFor(() => !!dialog()!.querySelector('fieldset'))
    expect(dialog()!.textContent).toContain('已在本机整理')
    expect(providerCalls).toHaveLength(1)
    expect(await db.tasks.count()).toBe(0)
    await r.unmount()
  })

  it('an AI suggestion cannot write or choose a shared project before review', async () => {
    const task = { title: '复核结果', due: '2032-07-20T14:00', notes: '看表格', project: '科研', projectId: 'from-model', assigneeId: 'from-model', shared: true, reminderMinutes: 10, urgent: true }
    vi.stubGlobal('fetch', vi.fn(async (url: string) => Response.json(url.endsWith('/status') ?
      { available: true, connection: 'selected' } : { tasks: [task] })))
    const r = await render(<MeteorCapture user={user} fromSheet={false} />)
    await type(input(), '看一下结果')
    await waitFor(() => !!action('AI 整理'))
    await click(action('AI 整理'))
    await waitFor(() => !!dialog()!.querySelector('fieldset'))
    expect(dialog()!.textContent).toContain('AI 已整理')
    expect(await db.tasks.count()).toBe(0)
    await click(action('确认添加'))
    await waitFor(async () => (await db.tasks.count()) === 1)
    const [saved] = await db.tasks.toArray()
    expect(saved).toMatchObject({ title: '复核结果', project_id: null, description: '看表格' })
    expect(await db.labels.get(saved.labels[0])).toMatchObject({ name: '科研' })
    expect(saved.assignee_id).toBeFalsy()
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

describe('Meteor dedup, links & cross-day tracking', () => {
  it('supplements an explicitly selected Today task with diff preview and zero duplicates', async () => {
    const today = logicalToday()
    const id = await createTask({ title: '实验室组会', due: { date: today, time: '15:00', tz: 'Asia/Shanghai' } })
    const r = await shell()
    try {
      await waitFor(() => !!document.querySelector('[aria-label="更多操作 · 实验室组会"]'))
      await click(document.querySelector('[aria-label="更多操作 · 实验室组会"]')!)
      await click(document.querySelector('[role="menuitem"][data-menu-label="补充事项"]')!)
      await waitFor(() => Boolean(document.querySelector('.mt-context')?.textContent?.includes('正在补充 · 实验室组会')))
      await type(entry(), '加上备注：带上实验记录本')
      await submit()
      await waitFor(() => !!dialog()?.querySelector('[data-testid="meteor-diff-box"]'))
      expect(dialog()!.textContent).toContain('更新原事项')
      expect(dialog()!.textContent).toContain('带上实验记录本')
      await click(action('确认保存 1 项'))
      await waitFor(async () => (await db.tasks.get(id))?.description === '带上实验记录本' && !dialog())
      expect(await db.tasks.count()).toBe(1)
    } finally { await r.unmount() }
  })

  it('commits confirmed items in a partial batch while keeping an ambiguous card open for selection', async () => {
    const today = logicalToday()
    const m1 = await createTask({ title: '产品同步会议', due: { date: today, time: '10:00', tz: 'Asia/Shanghai' } })
    const m2 = await createTask({ title: '产品评审会议', due: { date: today, time: '15:00', tz: 'Asia/Shanghai' } })
    const r = await shell()
    try {
      await type(entry(), '产品会议改到明天下午四点。后天去医院体检。')
      await submit()
      await waitFor(() => !!dialog()?.querySelector('[data-testid="meteor-disambig"]'))
      expect(action('先保存已确认的 1 项')).toBeTruthy()
      await click(action('先保存已确认的 1 项'))
      await waitFor(async () => (await db.tasks.toArray()).some(t => t.title.includes('体检')))
      // Wait for the partial save transaction to settle before interacting with the remaining card.
      await waitFor(() => {
        const btn = [...(dialog()?.querySelectorAll<HTMLButtonElement>('.mt-pick-btn') ?? [])]
          .find(b => b.textContent?.includes('产品评审会议'))
        return !!btn && !btn.disabled && !action('先保存已确认的 1 项')
      })
      const pick = [...dialog()!.querySelectorAll<HTMLButtonElement>('.mt-pick-btn')].find(b => b.textContent?.includes('产品评审会议'))!
      await click(pick)
      await waitFor(() => !!action('确认保存 1 项'))
      await click(action('确认保存 1 项'))
      await waitFor(async () => (await db.tasks.get(m2))?.due?.date === addDaysISO(today, 1) && !dialog())
      expect((await db.tasks.get(m1))?.due?.date).toBe(today)
    } finally { await r.unmount() }
  })

  it('sends sanitized candidates only for checking, and none for quick entry or when sharing is off', async () => {
    const today = logicalToday()
    const privateId = await createTask({ title: '提交差旅费报销单', description: '私人票据备注', due: { date: today } })
    await createProject({ name: '个人差旅项目' })
    connected = true
    personalRevision = 'rev-cand'
    successfulDraft = '申请差旅报销'
    const r = await shell('member')
    try {
      await waitFor(() => aiSwitch()?.getAttribute('aria-checked') === 'true')
      await type(entry(), '把差旅费报了')
      await submit()
      await waitFor(() => !!dialog()?.querySelector('.mt-draft'))
      expect(providerCalls).toHaveLength(1)
      const quick = JSON.parse(providerCalls[0])
      expect(quick).toMatchObject({ mode: 'quick', shareCandidates: false, shareNotes: false, shareLocation: false })
      for (const key of ['candidates', 'projects', 'personalProjects', 'locationContext']) expect(quick).not.toHaveProperty(key)
      expect(providerCalls[0]).not.toMatch(/提交差旅费报销单|私人票据备注|个人差旅项目/)

      await click(action('编辑原文'))
      await type(entry(), '核对今天提交差旅费报销单')
      await submit()
      await waitFor(() => !!dialog()?.querySelector('.mt-draft'))
      expect(providerCalls).toHaveLength(2)
      const checked = JSON.parse(providerCalls[1])
      expect(checked).toMatchObject({ mode: 'check', shareCandidates: true, shareNotes: false })
      expect(checked.candidates).toHaveLength(1)
      expect(checked.candidates[0]).toMatchObject({ ref: 'c1', title: '提交差旅费报销单' })
      expect(checked.personalProjects).toContain('个人差旅项目')
      expect(providerCalls[1]).not.toContain(privateId)
      expect(providerCalls[1]).not.toMatch(/私人票据备注|assigneeId|projectId/)

      // Opt out of candidate sharing on this device.
      await click(action('编辑原文'))
      await click(document.querySelector('[aria-label="录入选项"]')!)
      await waitFor(() => !!document.querySelector('[data-meteor-sheet] details summary'))
      await click(document.querySelector('[data-meteor-sheet] details summary')!)
      const toggle = [...document.querySelectorAll<HTMLButtonElement>('[data-meteor-sheet] [role="switch"]')]
        .find(el => el.closest('label')?.textContent === '允许 AI 参考相关日程')
      expect(toggle?.getAttribute('aria-checked')).toBe('true')
      await click(toggle!)
      expect(toggle?.getAttribute('aria-checked')).toBe('false')
      await click(document.querySelector('[data-meteor-sheet] [data-overlay-close]')!)
      await submit()
      await waitFor(() => !!dialog()?.querySelector('.mt-draft'))
      expect(providerCalls).toHaveLength(3)
      const optedOut = JSON.parse(providerCalls[2])
      expect(optedOut).toMatchObject({ text: checked.text, mode: 'check', shareCandidates: false, shareNotes: false, shareLocation: false })
      for (const key of ['candidates', 'projects', 'personalProjects', 'locationContext']) expect(optedOut).not.toHaveProperty(key)
      expect(providerCalls[2]).not.toContain(privateId)
      expect(providerCalls[2]).not.toMatch(/私人票据备注|个人差旅项目/)
      expect(await db.tasks.count()).toBe(1)
    } finally { await r.unmount() }
  })

  it('previews cascading reschedules from Today with weekend prompt, fixed lock, and waiting confirmation', async () => {
    // Anchor on Friday 2026-12-25? Use logicalToday so it renders on Today, then shift to a Monday.
    const today = logicalToday()
    const defenseId = await createTask({ title: '毕业答辩', due: { date: today, time: '14:00', tz: 'Asia/Shanghai' } })
    const rehearsalId = await createTask({ title: '答辩彩排', due: { date: addDaysISO(today, -2) } })
    const fixedId = await createTask({ title: '提交学院材料', due: { date: addDaysISO(today, -1) }, deadline: addDaysISO(today, -1) })
    const printId = await createTask({ title: '打印论文' })
    await db.tasks.update(rehearsalId, { schedule_link: serializeScheduleLink({ anchor: defenseId, offset: -2 }, rehearsalId) })
    await db.tasks.update(fixedId, { schedule_link: serializeScheduleLink({ fixed: true, related: [defenseId] }, fixedId) })
    await db.tasks.update(printId, { waiting_for: '导师确认', schedule_link: serializeScheduleLink({ related: [defenseId] }, printId) })

    const r = await shell()
    try {
      await waitFor(() => !!document.querySelector('[aria-label="更多操作 · 毕业答辩"]'))
      await click(document.querySelector('[aria-label="更多操作 · 毕业答辩"]')!)
      await click(document.querySelector('[role="menuitem"][data-menu-label="联动改期"]')!)
      const sheet = () => document.querySelector<HTMLElement>('[data-testid="meteor-reschedule-sheet"]')
      await waitFor(() => !!sheet())
      expect(sheet()!.textContent).toContain('提交学院材料')
      expect(sheet()!.textContent).toContain('固定截止 · 不移动')
      expect(sheet()!.textContent).toContain('等待：导师确认')

      // Shift by +3 days and check waiting confirmation checkbox.
      const plus3 = [...sheet()!.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent === '推迟 3 天')!
      await click(plus3)
      const waitBox = sheet()!.querySelector<HTMLInputElement>('input[type="checkbox"]')!
      await click(waitBox)
      const applyBtn = [...sheet()!.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.startsWith('确认联动调整'))!
      await click(applyBtn)
      await waitFor(async () => (await db.tasks.get(defenseId))?.due?.date === addDaysISO(today, 3) && !sheet())
      expect((await db.tasks.get(fixedId))?.due?.date).toBe(addDaysISO(today, -1))
      expect((await db.tasks.get(printId))?.waiting_for).toBe('')
    } finally { await r.unmount() }
  })

  it('surfaces Today proactive tracking cards and lets the user confirm replies and edit synced preferences', async () => {
    const id = await createTask({ title: '论文定稿', deadline: addDaysISO(logicalToday(), 2) })
    await db.tasks.update(id, { waiting_for: '导师回复' })

    const r = await shell()
    try {
      await waitFor(() => !!document.querySelector('[data-testid="meteor-tracking-card"]'))
      const card = document.querySelector<HTMLElement>('[data-testid="meteor-tracking-card"]')!
      expect(card.textContent).toContain('论文定稿')
      expect(card.textContent).toContain('导师回复')

      // Open preferences sheet and add a custom category rule.
      const prefsBtn = [...document.querySelectorAll<HTMLButtonElement>('[data-testid="meteor-tracking-section"] button')]
        .find(b => b.textContent?.includes('安排偏好'))!
      await click(prefsBtn)
      const prefsSheet = () => document.querySelector<HTMLElement>('[data-testid="meteor-prefs-sheet"]')
      await waitFor(() => !!prefsSheet())
      const inputs = prefsSheet()!.querySelectorAll<HTMLInputElement>('input')
      await type(inputs[0], '报销')
      await type(inputs[1], '财务')
      const addBtn = [...prefsSheet()!.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent === '添加规则')!
      await click(addBtn)
      await waitFor(async () => readMeteorPrefs(await db.userPrefs.get(USER_PREFS_ID)).categoryRules['报销'] === '财务')
      await click([...prefsSheet()!.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent === '关闭')!)
      await waitFor(() => !prefsSheet())

      // Click "已收到回复" on the tracking card.
      const replyBtn = [...document.querySelectorAll<HTMLButtonElement>('[data-testid="meteor-tracking-card"] button')]
        .find(b => b.textContent === '已收到回复')!
      await click(replyBtn)
      await waitFor(async () => (await db.tasks.get(id))?.waiting_for === '')
    } finally { await r.unmount() }
  })
})

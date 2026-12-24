// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db, useDatabase } from '../../lib/db'
import { clearCalendarSelection, toggleCalendarTaskSelection, toggleWholeDaySelection } from '../../lib/meteorCalendarAgent'
import { resetModuleState } from '../../lib/moduleState'
import { completeTask, createTask, deleteTask, resetDeviceId } from '../../lib/ops'
import type { User } from '../../lib/types'
import { click, minWidthPx, render, type, waitFor } from '../../ui/test-utils'
import { Shell } from '../Shell'
import { navigate } from '../router'
import { stopCalendarAgentJob } from './calendarAgentRunner'
import { clearCaptureRunnerForUser } from './captureRunner'

const user: User = { id: 'u-r33', email: 'calendar@example.com', name: 'Calendar', role: 'owner', createdAt: 1 }
const originalMatchMedia = window.matchMedia
let seq = 0

beforeEach(() => {
  resetModuleState()
  useDatabase(`meteor-r33-calendar-${Date.now()}-${seq++}`)
  resetDeviceId()
  localStorage.clear()
  sessionStorage.clear()
  localStorage.setItem(`ot.meteor.consent.${user.id}.personal`, 'ai')
  vi.stubEnv('VITE_METEOR_DESKTOP', '1')
  vi.stubEnv('VITE_METEOR_PHONE', '1')
  window.matchMedia = ((q: string) => ({
    matches: minWidthPx(q) <= 1280, media: q, onchange: null,
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia
})

afterEach(() => {
  clearCaptureRunnerForUser(user.id)
  stopCalendarAgentJob(user.id)
  window.matchMedia = originalMatchMedia
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

const bar = () => document.querySelector<HTMLElement>('[data-testid="meteor-calendar-agent-bar"]')!
const card = (id: string) => document.querySelector<HTMLElement>(`[data-testid="meteor-${id}"]`)
const question = () => card('material-question')!
const byText = (el: Element, text: string) => Array.from(el.querySelectorAll('button')).find(b => b.textContent?.trim() === text)!
const draftResult = {
  mode: 'create',
  creates: [{ title: '实验课', due: '2099-01-04T10:00', durationMinutes: 40, reminderMinutes: 10, urgent: false }],
}
const sourceQuestion = { mode: 'clarify', clarify: { question: '请补充课表和节次时间。', actions: ['attach', 'paste', 'choose_source', 'text_only'] } }
const clarify = { mode: 'clarify', clarify: { question: '只调整本周吗？', actions: ['reply'], quickReplies: ['仅本周', '每周'] } }

async function openCalendar(...results: unknown[]) {
  const payloads: Record<string, unknown>[] = []
  const calls: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const path = new URL(url, 'http://test.invalid').pathname
    if (path === '/api/meteor/status') return Response.json({ available: true, connection: 'demo' })
    if (path.startsWith('/api/meteor/')) calls.push(path)
    if (path === '/api/meteor/calendar-agent/jobs' && init?.method === 'POST') {
      payloads.push(JSON.parse(String(init.body)))
      return Response.json({ jobId: `calendar-${payloads.length}`, status: 'done', result: results.shift() ?? {} })
    }
    return Response.json({}, { status: 404 })
  }))
  navigate({ view: 'month' })
  await render(<Shell user={user} onLogout={() => {}} />)
  await waitFor(() => !!bar()?.querySelector('.mt-ai-toggle[aria-checked="true"]'), 'AI enabled in calendar')
  return { payloads, calls }
}

async function submit(sentence: string) {
  await type(bar().querySelector<HTMLTextAreaElement>('textarea[data-meteor-input]')!, sentence)
  await click(bar().querySelector('button.mt-cta')!)
}

async function mode(value: 'quick' | 'check' | 'plan') {
  const select = bar().querySelector<HTMLSelectElement>('select[aria-label="整理方式"]')!
  await act(async () => {
    select.value = value
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
}

async function restrictContext() {
  const context = card('agent-ai-context')!
  await click(context.querySelector('summary')!)
  for (const control of context.querySelectorAll('input[type="checkbox"]')) await click(control)
}

async function selectTask() {
  const due = { date: '2099-01-04' }
  const id = await createTask({
    title: '汇报', due, description: '敏感备注', estimate_minutes: 30,
    location: { name: '私密实验室', lat: 31.456, lon: 114.567 },
  })
  const unrelated = await createTask({ title: '未选的安排', due })
  return {
    id,
    select: async () => {
      await act(async () => toggleCalendarTaskSelection(id, due.date, [id, unrelated], false))
      await waitFor(() => !!card('calendar-quick-actions'), 'selection with loaded task')
    },
  }
}

describe('Calendar assistant intake through the full calendar shell', () => {
  it('holds the focused composer in place until the calendar send button click', async () => {
    const { calls } = await openCalendar(sourceQuestion)
    const field = bar().querySelector<HTMLTextAreaElement>('textarea[data-meteor-input]')!
    await type(field, '识别课表')
    await act(async () => { field.focus() })
    const send = bar().querySelector<HTMLButtonElement>('button.mt-cta')!
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    send.dispatchEvent(down)
    expect(down.defaultPrevented).toBe(true)
    expect(calls).toHaveLength(0)
    await click(send)
    await waitFor(() => !!question(), 'one tap sends the text')
    expect(calls).toHaveLength(1)
  })

  it('sends missing material, a continuation and a reminder adjustment to AI', async () => {
    const { calls, payloads } = await openCalendar(sourceQuestion, draftResult, { mode: 'draft_reminder', reminderMinutes: 15 })
    const original = '按这张课表录入，周二第5节变到了周三第4节'
    await submit(original)
    await waitFor(() => !!question(), 'AI clarification')
    expect(question().textContent).toContain('AI 追问')
    expect(question().textContent).toContain(sourceQuestion.clarify.question)
    expect(question().querySelector('blockquote')?.textContent).toBe(original)
    expect(card('calendar-create-card')).toBeNull()
    expect(card('calendar-workflow-card')).toBeNull()
    expect(await db.tasks.count()).toBe(0)
    expect(calls).toEqual(['/api/meteor/calendar-agent/jobs'])
    expect(payloads[0].text).toBe(original)

    const extra = '实验课，周三第4节 10:00 到 10:40'
    await click(byText(question(), '粘贴课表'))
    await type(question().querySelector<HTMLTextAreaElement>('textarea[aria-label="补充内容"]')!, extra)
    await click(byText(question(), '继续整理'))
    await waitFor(() => !!card('calendar-create-confirm'), 'unsaved draft')
    expect(payloads[1]).toMatchObject({ text: `${original}\n${extra}`, resultVersion: 2, sourceProvided: true })
    expect(card('calendar-create-card')?.textContent).toContain('提前 10 分钟')
    await submit('全部提前15分钟提醒')
    await waitFor(() => !!card('calendar-create-card')?.textContent?.includes('提前 15 分钟'), 'updated AI reminder')
    expect(calls).toHaveLength(3)
    expect(payloads[2]).toMatchObject({ pendingDraftCount: 1, text: '全部提前15分钟提醒' })
    expect(JSON.stringify(payloads[2])).not.toContain('实验课')
    expect(await db.tasks.count()).toBe(0)
  })

  it('restores a question without drafts through the background pill and continues only on explicit reply', async () => {
    const { payloads } = await openCalendar(clarify, draftResult)
    const original = '调整明天的课程时间'
    await submit(original)
    await waitFor(() => !!question()?.textContent?.includes('只调整本周吗？'), 'AI clarification')
    expect(card('calendar-create-confirm')).toBeNull()
    await act(async () => navigate({ view: 'today' }))
    await waitFor(() => !!card('bg-job-open'), 'open question on Today')
    await click(card('bg-job-open')!)
    await waitFor(() => !!question() && !!bar()?.querySelector('.mt-ai-toggle[aria-checked="true"]'), 'restored question')
    expect(question().querySelector('blockquote')?.textContent).toBe(original)
    expect(payloads).toHaveLength(1)
    await click(byText(question(), '仅本周'))
    await waitFor(() => !!card('calendar-create-confirm'), 'draft after clarification')
    expect(payloads).toHaveLength(2)
    expect(payloads[1]).toMatchObject({ text: `${original}\n仅本周`, mode: 'check', sourceProvided: true, resultVersion: 2 })
    expect(payloads[1].operationId).toBeTruthy()
    expect(payloads[1].operationId).not.toBe(payloads[0].operationId)
    expect(await db.tasks.count()).toBe(0)
  })

  it('limits plan sharing to sanitized selected rows and switches alternatives locally without writing', async () => {
    const { id, select } = await selectTask()
    const { payloads, calls } = await openCalendar({ mode: 'answer', reply: '规划确认' })
    await select()
    await mode('plan')
    await restrictContext()
    await submit('规划2099年1月4日的安排')
    await waitFor(() => !!card('calendar-answer-card') && !!bar().querySelector('.mt-local-schedule'), 'planning review')
    expect(payloads[0]).toMatchObject({
      mode: 'plan', selectedOnly: true, shareLocation: false, shareNotes: false,
      tasks: [{ ref: 't1', title: '汇报', due: '2099-01-04' }],
    })
    const sent = JSON.stringify(payloads[0])
    for (const value of [id, '敏感备注', '私密实验室', '31.456', '114.567', '未选的安排', 'locationContext']) expect(sent).not.toContain(value)
    const schedule = bar().querySelector('.mt-local-schedule')!
    expect(byText(schedule, '尽早完成').getAttribute('aria-pressed')).toBe('true')
    await click(byText(schedule, '留出缓冲'))
    expect(byText(schedule, '留出缓冲').getAttribute('aria-pressed')).toBe('true')
    expect(schedule.textContent).toContain('预览改期')
    expect(calls).toEqual(['/api/meteor/calendar-agent/jobs'])
    expect((await db.tasks.get(id))?.due).toEqual({ date: '2099-01-04' })
  })

  it('keeps the original selection and redactions on a cross-page continuation and its retry', async () => {
    const { select } = await selectTask()
    const { payloads } = await openCalendar(clarify, {}, draftResult)
    await select()
    await restrictContext()
    await submit('核对2099年1月4日的安排')
    await waitFor(() => !!question(), 'question about selection')
    await act(async () => navigate({ view: 'today' }))
    await waitFor(() => !!card('bg-job-open'), 'open selected task question')
    await act(async () => clearCalendarSelection())
    await click(card('bg-job-open')!)
    await waitFor(() => !!question() && !!bar()?.querySelector('.mt-ai-toggle[aria-checked="true"]'), 'restored question')
    await click(byText(question(), '仅本周'))
    await waitFor(() => !!byText(bar(), '重试'), 'failed continuation')
    await click(byText(bar(), '重试'))
    await waitFor(() => !!card('calendar-create-confirm'), 'retry preview')
    expect(payloads).toHaveLength(3)
    for (const sent of payloads) {
      expect(sent).toMatchObject({
        mode: 'check', selectedOnly: true, shareNotes: false, shareLocation: false,
        tasks: [{ ref: 't1', title: '汇报' }],
      })
      expect(JSON.stringify(sent)).not.toMatch(/未选的安排|敏感备注|私密实验室/)
    }
    expect(payloads[2]).toMatchObject({ sourceProvided: true, text: '核对2099年1月4日的安排\n仅本周' })
    expect(await db.tasks.count()).toBe(2)
  })

  it.each(['completed', 'deleted'])('asks locally when a selection is %s and sends only an explicit replacement', async state => {
    const { id, select } = await selectTask()
    await createTask({ title: '另一个日程', due: { date: '2099-01-04' } })
    const retry = state === 'deleted'
    const { calls, payloads } = await openCalendar(retry ? {} : clarify, draftResult)
    await select()
    await restrictContext()
    await submit('核对2099年1月4日的安排')
    await waitFor(() => retry ? !!byText(bar(), '重试') : !!question(), 'first response')
    await act(async () => { if (retry) await deleteTask(id); else await completeTask(id) })
    await waitFor(() => !card('calendar-quick-actions'), 'selected task unavailable')
    await click(retry ? byText(bar(), '重试') : byText(question(), '仅本周'))
    await waitFor(() => !!question()?.textContent?.includes('请重新选择日程'), 'local replacement prompt')
    const text = `核对2099年1月4日的安排${retry ? '' : '\n仅本周'}`
    expect(question().querySelector('blockquote')?.textContent).toBe(text)
    expect(card('calendar-create-confirm')).toBeNull()
    await click(byText(question(), '选择已有日程'))
    const replacement = [...question().querySelectorAll('button')].find(b => b.textContent?.startsWith('另一个日程'))!
    await click(replacement)
    expect(calls).toEqual(['/api/meteor/calendar-agent/jobs'])
    await click(byText(question(), '继续整理'))
    await waitFor(() => !!card('calendar-create-confirm'), 'replacement preview')
    expect(payloads).toHaveLength(2)
    expect(payloads[1]).toMatchObject({
      text, mode: 'check', selectedOnly: true, sourceProvided: true, shareNotes: false, shareLocation: false,
      tasks: [{ ref: 't1', title: '另一个日程' }],
    })
    expect(JSON.stringify(payloads[1])).not.toMatch(/未选的安排|汇报|敏感备注|私密实验室/)
  })

  it('restores the previous question, original dates and original IDs after a different request fails', async () => {
    const date = '2099-01-04'
    await createTask({ title: '原有安排', description: '隐去这条备注', due: { date } })
    await createTask({ title: '改选的安排', due: { date: '2099-01-05' } })
    const { payloads } = await openCalendar(clarify, {}, draftResult)
    await act(async () => toggleWholeDaySelection(date, false))
    await waitFor(() => !!card('calendar-quick-actions'), 'whole-day selection')
    await mode('check')
    await restrictContext()
    await submit('看看选中日期的任务')
    await waitFor(() => !!question(), 'original question')
    await act(async () => {
      toggleWholeDaySelection('2099-01-05', false)
      await createTask({ title: '后来添加的安排', due: { date } })
    })
    await mode('quick')
    await restrictContext()
    await submit('新建回访')
    await waitFor(() => !!byText(bar(), '返回上一版'), 'return to question after failure')
    await click(byText(bar(), '返回上一版'))
    expect(question().querySelector('blockquote')?.textContent).toBe('看看选中日期的任务')
    await click(byText(question(), '仅本周'))
    await waitFor(() => !!card('calendar-create-confirm'), 'draft from the restored scope')
    expect(payloads).toHaveLength(3)
    expect(payloads[1].mode).toBe('quick')
    expect(payloads[2]).toMatchObject({
      text: '看看选中日期的任务\n仅本周', mode: 'check', selectedOnly: true, shareLocation: false, shareNotes: false,
      selectedDays: [date], tasks: [{ ref: 't1', title: '原有安排' }],
    })
    expect(JSON.stringify(payloads[2])).not.toMatch(/隐去这条备注|改选的安排|后来添加的安排/)
    expect(await db.tasks.count()).toBe(3)
  })

  it('does not reattach a photo after a text-only choice, including on retry', async () => {
    const { payloads } = await openCalendar(sourceQuestion, {}, draftResult)
    await submit('根据这张课表录入')
    await waitFor(() => !!question(), 'material question')
    const images = await import('../../lib/assistantImages')
    vi.spyOn(images, 'addPhotos').mockResolvedValue({
      photos: [{ id: 'image-1', mediaType: 'image/jpeg', data: 'fixture', bytes: 7, width: 1, height: 1, preview: '' }],
      error: null,
    })
    const input = question().querySelector<HTMLInputElement>('input[type="file"]')!
    await act(async () => {
      Object.defineProperty(input, 'files', { configurable: true, value: [new File(['fixture'], 'image.jpg', { type: 'image/jpeg' })] })
      input.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await waitFor(() => !!card('photo-strip')?.querySelector('.mt-photo-thumb'), 'photo in the composer')
    await click(byText(question(), '只按文字录入'))
    await waitFor(() => !!byText(bar(), '重试'), 'failed text-only submission')
    await click(byText(bar(), '重试'))
    await waitFor(() => !!card('calendar-create-confirm'), 'retry of original text')
    expect(payloads).toHaveLength(3)
    for (const sent of payloads.slice(1)) {
      expect(sent).toMatchObject({ sourceProvided: true, text: '根据这张课表录入\n只按文字录入' })
      expect(sent).not.toHaveProperty('images')
    }
    expect(await db.tasks.count()).toBe(0)
  })

  it('excludes selected calendar content when quick capture is chosen explicitly', async () => {
    const { select } = await selectTask()
    const { payloads } = await openCalendar(draftResult)
    await select()
    await mode('quick')
    await submit('核对 2099年1月4日的实验课，按项目分类')
    await waitFor(() => !!card('calendar-create-confirm'), 'quick draft')
    expect(payloads[0]).toMatchObject({ mode: 'quick', shareCandidates: false, shareLocation: false, shareNotes: false })
    for (const key of ['tasks', 'locationContext', 'writableProjects', 'categories', 'viewFrom', 'viewTo']) expect(payloads[0]).not.toHaveProperty(key)
    expect(bar().textContent).toContain('未发送已有日程')
    expect(await db.tasks.count()).toBe(2)
  })
})

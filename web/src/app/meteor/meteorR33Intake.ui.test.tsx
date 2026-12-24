// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db, useDatabase } from '../../lib/db'
import { setDemo } from '../../lib/demo'
import { saveShareCandidatesPref } from '../../lib/meteorCapture'
import { meteorTarget } from '../../lib/meteorRequest'
import { createTask, resetDeviceId } from '../../lib/ops'
import { setCurrentUserId } from '../../lib/sharing'
import { click, minWidthPx, mockFetch, render, type, waitFor } from '../../ui/test-utils'
import MeteorCapture from '../MeteorCapture'
import { clearCaptureRunnerForUser } from './captureRunner'
import { photoVaultKey, readPhotoVault, writePhotoVaultPhotos } from './meteorPhotoVault'

const user = { id: 'u-r33-intake', role: 'owner' } as const
const vault = photoVaultKey(user.id, 'personal', 'capture')
const originalMatchMedia = window.matchMedia
const course = { title: '实验课', due: '2099-01-04T10:00', notes: '', project: '', reminderMinutes: 10, urgent: false }
const result = { kind: 'drafts', tasks: [course] }
const timeout = { error: { status: 504, code: 'upstream_timeout' } }
const missing = '按这张课表录入，周二第5节变到了周三第4节'
const sourceQuestion = { kind: 'clarify', tasks: [], reason: 'missing_source', question: '实验课改到周三第4节。请补充课表和节次时间。',
  actions: ['attach', 'paste', 'choose_source', 'text_only'], quickReplies: ['提前10分钟', '提前15分钟', '提前30分钟'] }
let seq = 0

beforeEach(async () => {
  useDatabase(`meteor-r33-intake-${Date.now()}-${seq++}`)
  resetDeviceId()
  localStorage.clear()
  sessionStorage.clear()
  setDemo(null)
  await setCurrentUserId(user.id)
  localStorage.setItem(`ot.meteor.consent.${user.id}.personal`, 'ai')
  window.matchMedia = ((q: string) => ({
    matches: minWidthPx(q) <= 1280, media: q, onchange: null,
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia
})

afterEach(() => {
  clearCaptureRunnerForUser(user.id)
  window.matchMedia = originalMatchMedia
  vi.unstubAllGlobals()
})

const element = (name: string) => document.querySelector<HTMLElement>(`[data-testid="meteor-${name}"]`)
const question = () => element('material-question')!
const draft = (i = 0) => document.querySelector<HTMLElement>(`[data-draft-index="${i}"]`)!
const save = () => document.querySelector<HTMLButtonElement>('[data-meteor-sheet] button.mt-primary')
const button = (label: string) => [...document.querySelectorAll('button')].find(b => b.textContent?.trim() === label)!
const composer = () => document.querySelector<HTMLTextAreaElement>('textarea[data-meteor-input]')!
const refinement = () => document.querySelector<HTMLInputElement>('[data-testid="meteor-refine-input"]')!
const capture = <MeteorCapture inline active user={user} fromSheet={false} draftKey="personal" route={{ view: 'today' }} />

async function openCapture(...responses: Record<string, unknown>[]) {
  const payloads: Record<string, unknown>[] = []
  const calls: string[] = []
  mockFetch((method, path, init) => {
    if (path === '/api/meteor/status') return { available: true, connection: 'personal-1' }
    calls.push(path)
    if (method !== 'POST' || path !== '/api/meteor/parse/jobs') return
    payloads.push(JSON.parse(String(init?.body)))
    const next = responses.shift()
    const jobId = `capture-${payloads.length}`
    if (next?.error) return { jobId, status: 'error', error: next.error }
    return { jobId, status: 'done', result: next ?? {} }
  })
  const view = await render(capture)
  await waitFor(() => !!document.querySelector('.mt-ai-toggle[aria-checked="true"]'), 'AI capture enabled')
  return { view, payloads, calls }
}

async function submit(text: string) {
  await type(composer(), text)
  const send = document.querySelector<HTMLButtonElement>('button.mt-cta')!
  await waitFor(() => !send.disabled, 'capture ready')
  await click(send)
}

async function refine(text: string) {
  await type(refinement(), text)
  await click(element('refine-send')!)
}

async function expectNoSavedTasks() {
  await act(async () => { expect(await db.tasks.count()).toBe(0) })
}

describe('Meteor capture review and clarification', () => {
  it('displays the AI question, then sends both the original instruction and the pasted source', async () => {
    const { payloads, calls } = await openCapture(sourceQuestion, result)
    await submit(missing)
    await waitFor(() => !!question(), 'missing timetable question')
    expect(question().querySelector('blockquote')?.textContent).toBe(missing)
    expect(document.body.textContent).toContain('AI 追问')
    expect(question().textContent).toContain(sourceQuestion.question)
    expect(save()).toBeNull()
    expect(draft()).toBeNull()
    expect(calls).toEqual(['/api/meteor/parse/jobs'])
    await expectNoSavedTasks()

    expect(payloads[0].text).toBe(missing)
    await click(button('提前15分钟'))
    expect(button('提前15分钟').getAttribute('aria-pressed')).toBe('true')
    await click(button('粘贴课表'))
    const extra = '实验课，周三第4节 10:00 到 10:40'
    await type(question().querySelector<HTMLTextAreaElement>('textarea[aria-label="补充内容"]')!, extra)
    expect(calls).toEqual(['/api/meteor/parse/jobs'])
    await click(button('继续整理'))
    await waitFor(() => !!draft(), 'draft after pasting the source')
    expect(calls).toHaveLength(2)
    expect(payloads[1]).toMatchObject({ resultVersion: 2, sourceProvided: true, text: `${missing}\n${extra}\n提前15分钟`, mode: 'check' })
    expect(payloads[1]).not.toHaveProperty('images')
    expect(draft().textContent).toContain(course.title)
    await expectNoSavedTasks()
  })

  it('keeps missing material as a question even with AI switched off', async () => {
    const { calls } = await openCapture()
    await click(document.querySelector('.mt-ai-toggle')!)
    await submit(missing)
    await waitFor(() => !!question(), 'missing source with AI disabled')
    expect(document.body.textContent).toContain('本机检查')
    expect(question().textContent).toContain('开启 AI 整理')
    expect(draft()).toBeNull()
    expect(save()).toBeNull()
    await click(button('编辑原文'))
    expect(composer().value).toBe(missing)
    expect(calls).toEqual([])
    await expectNoSavedTasks()
  })

  it('appends each answer exactly once when the model asks two consecutive questions', async () => {
    const { payloads } = await openCapture({
      kind: 'clarify', tasks: [], question: '实验课在几点？', actions: ['reply'],
    }, {
      kind: 'clarify', tasks: [], question: '实验课在哪一天？', actions: ['reply'],
    }, result)
    await submit('帮我安排实验课')
    const reply = () => question().querySelector<HTMLTextAreaElement>('textarea[aria-label="补充内容"]')!
    await waitFor(() => !!question(), 'first question')
    await type(reply(), '上午十点')
    await click(button('继续整理'))
    await waitFor(() => !!question()?.textContent?.includes('实验课在哪一天？'), 'next question')
    expect(reply().value).toBe('')
    expect(button('继续整理').disabled).toBe(true)
    await type(reply(), '下周一')
    await click(button('继续整理'))
    await waitFor(() => !!draft(), 'draft after both answers')
    expect(payloads.map(p => p.text)).toEqual(['帮我安排实验课', '帮我安排实验课\n上午十点', '帮我安排实验课\n上午十点\n下周一'])
    await expectNoSavedTasks()
  })

  it('restores an AI question without creating a draft or resubmitting until a quick reply is clicked', async () => {
    const original = '实验课改到上午'
    const { payloads, view } = await openCapture({
      kind: 'clarify', tasks: [], question: '这次调整适用于哪一周？', actions: ['reply'], quickReplies: ['仅本周', '每周'],
    }, result)
    await submit(original)
    await waitFor(() => !!question(), 'model question')
    expect(question().textContent).toContain('这次调整适用于哪一周？')
    await view.unmount()
    await render(capture)
    await waitFor(() => !!question() && button('仅本周')?.disabled === false, 'restored quick reply')
    expect(question().querySelector('blockquote')?.textContent).toBe(original)
    expect(save()).toBeNull()
    expect(draft()).toBeNull()
    expect(payloads).toHaveLength(1)
    await click(button('仅本周'))
    await waitFor(() => !!draft(), 'answered draft')
    expect(payloads).toHaveLength(2)
    expect(payloads[1]).toMatchObject({ text: `${original}\n仅本周`, sourceProvided: true, mode: 'check' })
    expect(payloads[1].operationId).toBeTruthy()
    expect(payloads[1].operationId).not.toBe(payloads[0].operationId)
    await expectNoSavedTasks()
  })

  it('shares only the chosen existing source, without its internal ID, notes or other tasks', async () => {
    const due = { date: '2099-01-04' }
    const id = await createTask({ title: '实验课', due, description: '仅限本机的备注' })
    const unrelated = await createTask({ title: '未选择的实验课', due })
    const { payloads, calls } = await openCapture(sourceQuestion, result)
    await submit(missing)
    await waitFor(() => !!question(), 'choose a source')
    await click(button('选择已有课表'))
    const source = () => [...question().querySelectorAll('.mt-intake-sources button')].find(b => b.textContent?.startsWith('实验课'))
    await waitFor(() => !!source(), 'loaded local sources')
    await click(source()!)
    expect(calls).toHaveLength(1)
    await click(button('继续整理'))
    await waitFor(() => !!draft(), 'draft from selected source')
    expect(payloads).toHaveLength(2)
    expect(payloads[1]).toMatchObject({
      selectedOnly: true, sourceProvided: true, mode: 'check', candidates: [{ ref: 'c1', title: '实验课' }],
    })
    const sent = JSON.stringify(payloads[1])
    for (const omitted of [id, unrelated, '仅限本机的备注', '未选择的实验课', 'locationContext', 'personalProjects']) expect(sent).not.toContain(omitted)
    await act(async () => { expect((await db.tasks.get(id))?.due).toEqual(due) })
  })

  it('blocks existing-source selection when candidate sharing is off and still accepts pasted text', async () => {
    saveShareCandidatesPref(user.id, false)
    await createTask({ title: '不可共享的课程' })
    const { payloads, calls } = await openCapture(sourceQuestion, result)
    await submit(missing)
    await waitFor(() => !!question(), 'AI clarification')
    await click(button('选择已有课表'))
    expect(question().textContent).toContain('已关闭候选共享')
    expect(question().textContent).not.toContain('不可共享的课程')
    expect(button('继续整理').disabled).toBe(true)
    expect(calls).toHaveLength(1)
    await click(button('粘贴课表'))
    await type(question().querySelector<HTMLTextAreaElement>('textarea[aria-label="补充内容"]')!, '实验课周一十点')
    await click(button('继续整理'))
    await waitFor(() => !!draft(), 'pasted source with sharing off')
    expect(payloads[1]).toMatchObject({ shareCandidates: false, shareNotes: false, shareLocation: false })
    expect(payloads[1]).not.toHaveProperty('candidates')
  })

  it('requests a replacement for a lost selection locally and sends only the newly selected task', async () => {
    await createTask({ title: '实验课' })
    await createTask({ title: '其他安排' })
    const { payloads, calls } = await openCapture(result)
    await act(async () => { meteorTarget.set({ id: 'gone', title: '已移除的课' }) })
    await submit(missing)
    await waitFor(() => !!question(), 'unavailable reference')
    expect(question().textContent).toContain('日程已不可用')
    expect(calls).toEqual([])
    expect(draft()).toBeNull()
    await click(button('选择已有课表'))
    const source = () => [...question().querySelectorAll('.mt-intake-sources button')].find(b => b.textContent?.startsWith('实验课'))
    await waitFor(() => !!source(), 'current sources')
    await click(source()!)
    await click(button('继续整理'))
    await waitFor(() => !!draft(), 'draft for replacement')
    expect(payloads).toHaveLength(1)
    expect(payloads[0]).toMatchObject({ selectedOnly: true, candidates: [{ title: '实验课' }] })
    expect(JSON.stringify(payloads[0])).not.toMatch(/其他安排|已移除的课/)
  })

  it('lets AI ask in locked Quick and sends the selected reply with an added image, without a library', async () => {
    await createTask({ title: '私人活动' })
    const { payloads } = await openCapture(sourceQuestion, result)
    const select = document.querySelector<HTMLSelectElement>('select[aria-label="整理方式"]')!
    await act(async () => {
      select.value = 'quick'
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await submit(missing)
    await waitFor(() => !!question(), 'Quick AI question')
    expect(button('选择已有课表')).toBeUndefined()
    expect(question().textContent).toContain('未发送已有日程')
    await click(button('提前10分钟'))
    const images = await import('../../lib/assistantImages')
    const add = vi.spyOn(images, 'addPhotos').mockResolvedValue({
      photos: [{ id: 'photo-1', mediaType: 'image/jpeg', data: 'QUJD', bytes: 3, width: 1, height: 1, preview: '' }], error: null,
    })
    try {
      const input = question().querySelector<HTMLInputElement>('input[type="file"]')!
      await act(async () => {
        Object.defineProperty(input, 'files', { configurable: true, value: [new File(['ABC'], 'sample.jpg', { type: 'image/jpeg' })] })
        input.dispatchEvent(new Event('change', { bubbles: true }))
      })
      await waitFor(() => !!question()?.querySelector('.mt-photo-thumb'), 'newly attached photo')
      expect(payloads).toHaveLength(1)
      await click(button('继续整理'))
      await waitFor(() => !!draft(), 'Quick draft')
      expect(payloads).toHaveLength(2)
      expect(payloads[1]).toMatchObject({ text: `${missing}\n提前10分钟`, images: [{ media_type: 'image/jpeg', data: 'QUJD' }] })
      for (const sent of payloads) {
        expect(sent).toMatchObject({ mode: 'quick', shareCandidates: false })
        expect(sent).not.toHaveProperty('candidates')
        expect(JSON.stringify(sent)).not.toContain('私人活动')
      }
      expect(await db.tasks.count()).toBe(1)
    } finally { add.mockRestore() }
  })

  it('keeps a photo on the device and omits it from an explicit text-only continuation', async () => {
    writePhotoVaultPhotos(vault, [
      { id: 'photo', mediaType: 'image/jpeg', data: 'QUJD', preview: 'blob:fixture', bytes: 3, width: 700, height: 900 },
    ], false)
    const { payloads } = await openCapture({
      kind: 'clarify', tasks: [], question: '图片模糊，要补图还是只用文字？', actions: ['attach', 'text_only'],
    }, { kind: 'clarify', tasks: [], question: '还要提前提醒吗？', actions: ['reply'], quickReplies: ['提前十分钟'] }, result, { ...sourceQuestion, question: '请补充实验课的上课地点。' })
    await submit('实验课周一上午十点')
    await waitFor(() => !!question(), 'clarification with attached photo')
    expect(payloads[0].images).toEqual([{ media_type: 'image/jpeg', data: 'QUJD' }])
    await click(button('只按文字录入'))
    await waitFor(() => !!button('提前十分钟'), 'follow-up without the photo')
    await click(button('提前十分钟'))
    await waitFor(() => !!draft(), 'draft from text only')
    expect(payloads).toHaveLength(3)
    expect(payloads[1]).toMatchObject({ text: '实验课周一上午十点\n只按文字录入', sourceProvided: true })
    expect(payloads[1]).not.toHaveProperty('images')
    expect(payloads[2]).not.toHaveProperty('images')
    await refine('不用重新看图，先核对上课地点')
    await waitFor(() => !!element('refine-followup'), 'model judges even when the image has been excluded')
    expect(element('refine-followup')?.textContent).toContain('AI 追问')
    expect(payloads).toHaveLength(4)
    expect(payloads[3]).toMatchObject({ instruction: '不用重新看图，先核对上课地点' })
    expect(payloads[3]).not.toHaveProperty('images')
    expect(JSON.stringify(payloads.slice(1))).not.toContain('QUJD')
    expect(readPhotoVault(vault)?.photos).toHaveLength(1)
    await expectNoSavedTasks()
  })

  it('honors locked quick mode and checks existing schedules only on a local review click', async () => {
    const id = await createTask({ title: course.title, due: { date: '2099-01-04', time: '10:00' }, description: '私密备注' })
    const { payloads, calls } = await openCapture(result)
    const select = document.querySelector<HTMLSelectElement>('select[aria-label="整理方式"]')!
    await act(async () => {
      select.value = 'quick'
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await submit('核对周一上午十点实验课')
    await waitFor(() => !!draft(), 'locked quick capture')
    expect(payloads[0]).toMatchObject({ mode: 'quick', shareCandidates: false, shareNotes: false, shareLocation: false })
    for (const field of ['candidates', 'projects', 'personalProjects', 'locationContext', 'history']) expect(payloads[0]).not.toHaveProperty(field)
    expect(draft().dataset.relation).toBe('new')
    await click(button('核对已有日程'))
    await waitFor(() => draft()?.dataset.relation === 'duplicate', 'local duplicate after explicit check')
    expect(calls).toEqual(['/api/meteor/parse/jobs'])
    await act(async () => { expect((await db.tasks.get(id))?.description).toBe('私密备注') })
  })

  it('shows a planning answer without a save button and continues into review only on request', async () => {
    const { payloads, calls } = await openCapture({
      kind: 'answer', tasks: [], answer: '建议上午先去实验室。', quickReplies: ['安排实验课'],
    }, result)
    await submit('规划明天的行程')
    await waitFor(() => !!document.querySelector('.mt-intake-answer'), 'plan with no drafts')
    expect(document.querySelector('.mt-intake-answer')?.textContent).toBe('建议上午先去实验室。')
    expect(draft()).toBeNull()
    expect(save()).toBeNull()
    expect(calls).toEqual(['/api/meteor/parse/jobs'])
    expect(payloads[0].mode).toBe('plan')
    await click(button('安排实验课'))
    await waitFor(() => !!draft(), 'planning draft after a follow-up')
    expect(payloads).toHaveLength(2)
    expect(payloads[1]).toMatchObject({ mode: 'plan', text: expect.stringContaining('规划明天的行程\n安排实验课') })
    expect(save()?.disabled).toBe(false)
    await click(button('编辑原文'))
    expect(composer().value).toBe('规划明天的行程\n安排实验课')
    await expectNoSavedTasks()
  })

  it('applies a reminder-only refinement through AI and allows return to the original round', async () => {
    const { calls, payloads } = await openCapture(result, { ...result, tasks: [{ ...course, reminderMinutes: 15 }] })
    await submit('周一十点实验课')
    await waitFor(() => !!refinement(), 'first round')
    expect(draft().textContent).toContain('提前 10 分钟')
    await refine('全部提前15分钟提醒')
    await waitFor(() => !!element('round-tab-2'), 'AI second round')
    expect(draft().textContent).toContain('提前 15 分钟')
    expect(draft().textContent).toContain('10:00')
    await click(element('round-tab-1')!)
    expect(draft().textContent).toContain('提前 10 分钟')
    expect(calls).toHaveLength(2)
    expect(payloads[1]).toMatchObject({ instruction: '全部提前15分钟提醒', currentDrafts: [{ title: course.title }] })
    await expectNoSavedTasks()
  })

  it('retains the first round and the correction on a refinement timeout', async () => {
    const { calls, payloads } = await openCapture(result, timeout)
    await submit('周一十点实验课')
    await waitFor(() => !!refinement(), 'draft before timeout')
    const correction = '课程挪到周五下午四点'
    await refine(correction)
    await waitFor(() => !!element('refine-panel')?.querySelector('[role="alert"]'), 'refinement timeout message')
    expect(element('refine-panel')?.textContent).toContain('上一轮结果已保留')
    expect(refinement().value).toBe(correction)
    expect(draft().textContent).toContain('10:00')
    expect(element('round-tab-2')).toBeNull()
    expect(payloads[1]).toMatchObject({ instruction: correction, currentDrafts: [{ title: course.title }] })
    expect(calls).toEqual(['/api/meteor/parse/jobs', '/api/meteor/parse/jobs'])
    await expectNoSavedTasks()
  })

  it('leaves the original text in the composer after an initial timeout and only retries on click', async () => {
    const original = '周一十点实验课'
    const { payloads, calls } = await openCapture(timeout, result)
    await submit(original)
    await waitFor(() => !!button('重试'), 'retry after timeout')
    expect(composer().value).toBe(original)
    expect(draft()).toBeNull()
    expect(calls).toEqual(['/api/meteor/parse/jobs'])
    await click(button('重试'))
    await waitFor(() => !!draft(), 'draft after manual retry')
    expect(payloads).toHaveLength(2)
    expect(payloads[1].text).toBe(original)
    expect(payloads[1].operationId).not.toBe(payloads[0].operationId)
    await expectNoSavedTasks()
  })

  it('saves only answered rows and keeps the other row locked in review', async () => {
    const { payloads } = await openCapture({
      kind: 'drafts', tasks: [course, { ...course, title: '图书馆还书', due: '2099-01-06T14:00' }],
      followUp: '还书具体在哪一天？', requiredIndices: [1], quickReplies: ['周三', '周四'],
    })
    await submit('周一十点实验课，另一天去图书馆还书')
    await waitFor(() => !!draft(1), 'two drafts with one clarification')
    expect(draft(0).dataset.action).toBe('create')
    expect(draft(1).dataset.action).toBe('resolve')
    expect(draft(1).querySelector<HTMLButtonElement>('button.mt-draft')?.disabled).toBe(true)
    expect(save()?.textContent).toBe('先保存已确认的 1 项')
    await expectNoSavedTasks()
    await click(save()!)
    await waitFor(() => !!draft() && !draft(1) && !!save()?.disabled, 'only the unanswered draft remains')
    await act(async () => { expect((await db.tasks.toArray()).map(t => t.title)).toEqual([course.title]) })
    expect(draft().textContent).toContain('图书馆还书')
    expect(element('refine-followup')?.textContent).toContain('还书具体在哪一天？')
    expect(payloads).toHaveLength(1)
  })
})

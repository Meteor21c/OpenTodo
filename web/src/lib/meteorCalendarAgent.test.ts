// @vitest-environment node
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from './api'
import { useDatabase } from './db'
import { RequestTimeoutError } from './http'
import { planCalendarAgentRequest, type PlanCalendarAgentOptions } from './meteorCalendarAgent'
import { resetDeviceId } from './ops'
import type { Task } from './types'
import { submitAndPollMeteorJob } from '../meteor/jobClient'

vi.mock('../meteor/jobClient', async importOriginal => ({
  ...await importOriginal<typeof import('../meteor/jobClient')>(), submitAndPollMeteorJob: vi.fn(),
}))
const submit = vi.mocked(submitAndPollMeteorJob)
const day = '2027-01-04'
const zone = 'Asia/Shanghai'
function task(id: string, extra: Partial<Task> = {}): Task {
  return {
    id, title: '资料核对', description: '隐藏备注', project_id: null, parent_id: null, priority: 4,
    due: { date: day }, labels: [], position: 0, created_at: 1, completed_at: null, deleted_at: null,
    estimate_minutes: null, recurrence: null, series_id: null, assignee_id: null, section_id: null,
    ical_extra: null, blocked_by: [], schedule_link: '', waiting_for: '', _clock: {},
    location: { name: '研讨室', lat: 32.61032, lon: 114.00791 }, ...extra,
  }
}
const existing = task('hidden-id')
const named = { id: 'hidden-project', color: '', position: 0, created_at: 1, deleted_at: null, _clock: {} }
const options: PlanCalendarAgentOptions = {
  text: '核对分类和项目', useAI: true, shareCandidates: true, zone, selectedDays: [day], selectedTasks: [],
  allTasks: [existing, task('hidden-2', { title: '别的事项' })], places: [], memberships: new Map(),
  labels: [{ ...named, name: '隐藏标签' }], projects: [{ ...named, name: '隐藏项目', parent_id: null, archived: false }],
  visibleFrom: '2027-01-01', visibleTo: '2027-01-31', autoLocation: true,
  locationContext: { savedPlaces: ['隐藏地点'], recentCities: ['隐藏城市'], frequentArea: '隐藏地址' },
}
const run = (override: Partial<PlanCalendarAgentOptions> = {}) => planCalendarAgentRequest({ ...options, ...override })
const wire = (i = 0) => submit.mock.calls[i][0].payload as Record<string, unknown>
beforeEach(() => {
  submit.mockReset().mockResolvedValue({ mode: 'answer', reply: '先准备讲义。', effort: 'medium' })
})

describe('calendar material, scope and modes without a browser', () => {
  it('asks locally without touching old tasks only when AI is off and preserves the request when supplied', async () => {
    const text = '按这张课表录入，周二第5节变到了周三第4节'
    const hidden = new Proxy(existing, { get: () => { throw new Error('read a private task') } })
    expect(await run({ text, useAI: false, selectedTasks: [hidden], allTasks: [hidden] })).toMatchObject({
      mode: 'clarify', source: 'local', rawInput: text,
    })
    expect(submit).not.toHaveBeenCalled()
    const images = [{ media_type: 'image/png', data: 'test image' }]
    await run({ text, images })
    await run({ text, sourceProvided: true, selectedOnly: true, selectedTasks: [existing] })
    await run({ text: '提醒我发课表' })
    expect(wire()).toMatchObject({ text, images })
    expect(wire(1)).toMatchObject({ text, sourceProvided: true, tasks: [{ title: existing.title }] })
    expect(wire(2)).toMatchObject({ mode: 'quick' })
    expect(submit).toHaveBeenCalledTimes(3)
  })

  it.each(['auto', 'quick', 'check', 'plan'] as const)('asks the model for timetable decisions in %s', async modeChoice => {
    const text = '按这张课表录入，第一节移到第三节'
    const question = '我理解了调课要求，请提供节次时间。'
    submit.mockResolvedValueOnce({ mode: 'clarify', clarify: { question, actions: ['reply'] } })
    expect(await run({ modeChoice, text })).toMatchObject({ mode: 'clarify', source: 'ai', question })
    expect(wire().text).toBe(text)
    const complete = '课表：周一第1节 08:00 科学课，周三第3节 10:00 美术课'
    submit.mockResolvedValueOnce({ mode: 'create', creates: [{ title: '科学课', due: '2027-01-04T08:00' }] })
    expect(await run({ modeChoice, text: complete })).toMatchObject({ mode: 'create', source: 'ai' })
    expect(wire(1).text).toBe(complete)
    expect(submit).toHaveBeenCalledTimes(2)
    if (modeChoice === 'quick') for (const sent of [wire(), wire(1)]) expect(sent).not.toHaveProperty('tasks')
  })

  it('rejects unsolicited and malformed AI reminder adjustments', async () => {
    submit.mockResolvedValueOnce({ mode: 'draft_reminder', reminderMinutes: 5 })
    expect(await run()).toMatchObject({ failed: true, source: 'ai' })
    const draft = { title: '仅限本机', due: day + 'T08:00', notes: '', project: '', urgent: false, reminderMinutes: 10 }
    const pendingReminders = { drafts: [draft], defaultMinutes: 20 }
    for (const bad of [{}, { reminderMinutes: -1 }, { reminderMinutes: 0, clearReminder: true }, { reminderMinutes: 1.5 }, { reminderMinutes: 40321 }]) {
      submit.mockResolvedValueOnce({ mode: 'draft_reminder', ...bad })
      expect(await run({ pendingReminders })).toMatchObject({ failed: true, source: 'ai' })
    }
    for (const [change, expected] of [[{ defaultReminder: true }, 20], [{ clearReminder: true }, null], [{ reminderMinutes: 0 }, 0]] as const) {
      submit.mockResolvedValueOnce({ mode: 'draft_reminder', ...change })
      expect(await run({ pendingReminders })).toMatchObject({ mode: 'create', drafts: [{ reminderMinutes: expected }] })
    }
    expect(draft.reminderMinutes).toBe(10)
    expect(JSON.stringify(wire(1))).not.toContain(draft.title)
  })

  it('never reads private task fields or uploads a library when quick is locked or sharing is off', async () => {
    const hidden = new Proxy(existing, { get: () => { throw new Error('read a private task') } })
    for (const controls of [{ modeChoice: 'quick' as const }, { modeChoice: 'plan' as const, shareCandidates: false }]) {
      const result = await run({ ...controls, text: '规划项目与分类', selectedDays: [], selectedTasks: [hidden], allTasks: [hidden] })
      expect(result).toMatchObject({ requestMode: controls.modeChoice, disclosure: '未发送已有日程', mode: 'answer' })
      const payload = wire(submit.mock.calls.length - 1)
      expect(payload).toMatchObject({ mode: controls.modeChoice, resultVersion: 2, shareCandidates: false, shareLocation: false, shareNotes: false })
      expect(JSON.stringify(payload)).not.toMatch(/tasks|hidden-|隐藏|writableProjects|categories|viewFrom|locationContext|研讨室/)
    }
  })

  it('limits selected checks to five and excludes unrelated items, coordinates and disallowed location history', async () => {
    const selectedTasks = Array.from({ length: 8 }, (_, i) => task(`hidden-id-${i}`))
    const result = await run({ selectedTasks, selectedOnly: true, omitNotesAndLocation: true })
    expect(result).toMatchObject({ mode: 'answer', requestMode: 'check', effort: 'medium' })
    expect(result.disclosure).toContain('已选日程 5 条')
    expect(wire().tasks).toHaveLength(5)
    expect(JSON.stringify(wire())).not.toMatch(/hidden-|隐藏|别的事项|研讨室|32.61032|114.00791|locationContext/)
    await run({ selectedOnly: true })
    expect(wire(1)).not.toHaveProperty('tasks')
    await run({ selectedOnly: true, selectedTasks: [existing] })
    expect(wire(2).tasks).toMatchObject([{ ref: 't1', location: '研讨室', notes: '隐藏备注' }])
    expect(JSON.stringify(wire(2))).not.toMatch(/32.61032|114.00791|隐藏项目|隐藏标签|隐藏地点|别的事项/)
  })

  it('plans one day or up to a week using opaque dependency references and only permitted location labels', async () => {
    const tasks = [task('hidden-a', { estimate_minutes: 30, priority: 1 }), task('hidden-b', {
      blocked_by: ['hidden-a', 'hidden-z'], schedule_link: '{"fixed":true}', priority: 2,
    }), task('hidden-z', { title: '下月计划', due: { date: '2027-02-01' } })]
    const text = '规划日程\n上一轮问题：先安排哪一项？\n用户补充：先写讲义。'
    await run({ text, sourceProvided: true, allTasks: tasks })
    expect(wire()).toMatchObject({ mode: 'plan', viewFrom: day, viewTo: day, text, tasks: [
      { ref: 't1', location: '研讨室', durationMinutes: 30, priority: 1 },
      { ref: 't2', blockedByRefs: ['t1'], readOnly: true, fixedDate: true },
    ] })
    expect(JSON.stringify(wire())).not.toMatch(/hidden-|隐藏|32.61032|114.00791|下月计划/)
    await run({ text: '规划未来七天', allTasks: Array.from({ length: 16 }, (_, i) => task(String(i))) })
    expect(wire(1)).toMatchObject({ viewFrom: day, viewTo: '2027-01-10' })
    expect(wire(1).tasks).toHaveLength(12)
    await run({ text: '规划', selectedTasks: [tasks[0]], allTasks: [], selectedOnly: true })
    expect(wire(2).tasks).toMatchObject([{ ref: 't1', title: '资料核对' }])
    expect(await run({ text: '长'.repeat(2000) })).toMatchObject({ mode: 'answer', source: 'ai' })
    expect(await run({ text: '长'.repeat(2001) })).toMatchObject({ failed: true })
    expect(submit).toHaveBeenCalledTimes(4)
  })
})

describe('calendar response validation and recovery', () => {
  it('accepts a question without drafts and restricts saving only the affected rows of a mixed response', async () => {
    submit.mockResolvedValueOnce({ mode: 'clarify', clarify: { question: '哪一周开始？', actions: ['reply'], quickReplies: ['下周', '下周'] } })
    expect(await run()).toMatchObject({ mode: 'clarify', question: '哪一周开始？', quickReplies: ['下周'], actions: ['reply'] })
    const creates = [{ title: '讲课', durationMinutes: 45, due: `${day}T09:00` }, { title: '答疑' }]
    submit.mockResolvedValueOnce({ mode: 'create', creates, requiredIndices: [1], followUp: '哪天答疑？' })
    const result = await run()
    if (result.mode !== 'create') throw new Error('missing drafts')
    expect(result.question).toBe('哪天答疑？')
    expect(result.drafts[0]).toMatchObject({ title: '讲课', durationMinutes: 45 })
    expect(result.drafts[0].needsAnswer).toBeUndefined()
    expect(result.drafts[1].needsAnswer).toBe(true)
    submit.mockResolvedValueOnce({ mode: 'create', creates })
    expect(await run({ selectedDays: [day, '2027-01-05'] })).toMatchObject({ mode: 'create', drafts: [{ title: '讲课' }, { needsAnswer: true }] })
  })

  it('rejects empty, out-of-range and forbidden actions without a second call or local fallback', async () => {
    const ops = [{ kind: 'delete', targetRefs: ['t1'] }]
    const malformed = [
      { mode: 'create', creates: [] }, { mode: 'clarify', clarify: { question: '哪天？', actions: ['write'] } },
      { mode: 'create', creates: [{ title: '答疑' }], requiredIndices: [1], followUp: '哪天？' },
      { mode: 'workflow', operations: ops },
    ]
    for (const item of malformed) {
      submit.mockResolvedValueOnce(item)
      expect(await run({ text: '综合规划', allTasks: [task('a', { schedule_link: '{"fixed":true}' })] })).toMatchObject({ mode: 'answer', source: 'ai', failed: true })
    }
    expect(submit).toHaveBeenCalledTimes(malformed.length)
  })

  it('leaves the input on timeout, expiration, unsupported images and cancellation', async () => {
    submit.mockRejectedValueOnce(new RequestTimeoutError()).mockRejectedValueOnce(new ApiError(404, 'job_expired', 'gone'))
      .mockRejectedValueOnce(new ApiError(422, 'images_unsupported', 'images'))
    expect(await run()).toMatchObject({ failed: true, source: 'ai', failureReason: 'response_timeout', reply: expect.stringContaining('等待服务响应超时') })
    expect(await run()).toMatchObject({ failed: true, source: 'ai', reply: expect.stringContaining('已过期') })
    expect(await run({ images: [{ media_type: 'image/png', data: 'sample' }] })).toMatchObject({ failed: true, imagesUnsupported: true })
    const controller = new AbortController()
    controller.abort()
    await expect(run({ signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
    expect(submit).toHaveBeenCalledTimes(3)
  })

  it('previews a clear large batch locally and refuses partial changes from an incomplete selection', async () => {
    useDatabase('calendar-r33-batch')
    resetDeviceId()
    const selectedTasks = Array.from({ length: 7 }, (_, i) => task(`a-${i}`))
    const result = await run({ useAI: false, text: '统一顺延 1 天', selectedTasks, allTasks: selectedTasks })
    if (result.mode !== 'workflow') throw new Error('missing batch preview')
    expect(result.source).toBe('local')
    expect(result.workflow.items).toHaveLength(7)
    expect(submit).not.toHaveBeenCalled()
    submit.mockResolvedValueOnce({ mode: 'workflow', operations: [{ kind: 'delete', targetRefs: ['t1'] }] })
    expect(await run({ text: '统一顺延 1 天', selectedTasks, allTasks: selectedTasks })).toMatchObject({ failed: true, reply: expect.stringContaining('未覆盖') })
  })
})

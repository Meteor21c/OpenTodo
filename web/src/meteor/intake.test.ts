import { afterEach, describe, expect, it, vi } from 'vitest'
import { independentText, intakeMode, missingMaterial, reminderChange, targetDay } from './intake'
import { parseCapture, type CaptureOptions } from './parse'

const task = { title: '科学课', due: '2027-04-07T08:00', notes: '', project: '', reminderMinutes: null, urgent: false }
const candidates = Array.from({ length: 20 }, (_, i) => ({ ref: `t${i}`, title: `other-title-${i}`, location: 'other-place', notes: 'other-note', durationMinutes: 20 }))
const opts: CaptureOptions = { useAI: true, autoLocation: true, autoClassify: true, text: '明早8点上科学课', defaultMinutes: 10,
  zone: 'Asia/Shanghai', projects: ['other-name'], personalProjects: ['other-project'], locationContext: { savedPlaces: ['other-home'] },
  shareCandidates: true, defaultUrgent: false, candidates }
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
function mock(data: unknown) {
  const bodies: Record<string, unknown>[] = []
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)))
    return json(data)
  }))
  return bodies
}
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

describe('Meteor intake boundaries', () => {
  it('asks locally for a missing source in local mode and accepts complete text or a chosen source', async () => {
    const bodies = mock({ tasks: [task] })
    for (const text of ['请根据这张课表，周一的第一节改到周二第三节', '识别截图', '按原表整理']) {
      expect(await parseCapture({ ...opts, useAI: false, text })).toMatchObject({ kind: 'clarify', tasks: [], reason: 'missing_source' })
    }
    expect(bodies).toHaveLength(0)
    for (const s of ['提醒我发课表', '明早提醒我发课表', '课表：每周三 10:50–11:30 上科学课', '录入课表：周三10:50科学课']) expect(missingMaterial(s)).toBeUndefined()
    expect(independentText('识别这张课表')).toBe(false)
    expect(independentText('明天八点开会')).toBe(true)
    await parseCapture({ ...opts, text: '按原表整理', sourceProvided: true, selectedOnly: true, mode: 'check', candidates: candidates.slice(0, 1) })
    expect(bodies[0].candidates).toHaveLength(1)
    expect(bodies[0]).not.toHaveProperty('locationContext')
    expect(bodies[0]).not.toHaveProperty('projects')
  })
  it.each([undefined, 'quick', 'check', 'plan'] as const)('lets AI judge both missing and complete text in %s', async mode => {
    const ask = { kind: 'clarify', tasks: [], question: '请补上实验课的上课时间', actions: ['reply'] }
    const text = '请识别这张课表，第1节挪到第2节'
    const requests = mock(ask)
    expect(await parseCapture({ ...opts, mode, text })).toMatchObject({ ...ask, source: 'ai' })
    expect(requests).toHaveLength(1)
    expect(requests[0].text).toBe(text)
    if (mode === 'quick') expect(requests[0]).not.toHaveProperty('candidates')
    for (const sentence of ['按课表录入：周一第1节 08:00 科学课，周三第3节 10:00 美术课', '提醒我发课表']) {
      const bodies = mock({ tasks: [task] })
      expect(await parseCapture({ ...opts, mode, text: sentence })).toMatchObject({ source: 'ai', tasks: [{ title: task.title }] })
      expect(bodies).toHaveLength(1)
      expect(bodies[0].text).toBe(sentence)
    }
  })
  it('classifies intent, honors manual mode and maps relative days to the viewer calendar', () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-24T16:05Z'))
    expect(intakeMode('auto', '明天买菜')).toBe('quick')
    expect(intakeMode('auto', '调整周五的会议')).toBe('check')
    expect(intakeMode('auto', '明天需要准备什么')).toBe('plan')
    expect(intakeMode('quick', '明天怎么规划', true)).toBe('quick')
    expect(targetDay('明天', undefined, 'Asia/Shanghai')).toBe('2026-12-26')
    expect(targetDay('下周三', undefined, 'Asia/Shanghai')).toBe('2026-12-30')
  })
  it('quick and private modes exclude personal context, even on refinement', async () => {
    const bodies = mock({ tasks: [task] })
    const result = await parseCapture(opts)
    expect(result.tasks[0].reminderMinutes).toBe(10)
    await parseCapture({ ...opts, mode: 'plan', shareCandidates: false, shareNotes: true, currentDrafts: [{ ...task, notes: 'other-notes' }], instruction: '改时间', history: [{ role: 'assistant', text: 'other-history' }] })
    expect(bodies).toHaveLength(2)
    for (const body of bodies) {
      expect(JSON.stringify(body)).not.toContain('other-')
      expect(body).not.toHaveProperty('candidates')
      expect(body.operationId).toEqual(expect.any(String))
    }
  })
  it('limits candidate counts independently of the model and suppresses hidden notes and places', async () => {
    const bodies = mock({ tasks: [task] })
    await parseCapture({ ...opts, mode: 'check', autoLocation: false })
    await parseCapture({ ...opts, mode: 'plan' })
    expect(bodies[0].candidates).toHaveLength(5)
    expect(bodies[1].candidates).toHaveLength(12)
    expect(JSON.stringify(bodies[0])).not.toMatch(/other-(place|home|note)/)
    expect(bodies[1]).not.toHaveProperty('projects')
  })
  it('validates a pure question, plan, and partial draft locks independently', async () => {
    const ask = { kind: 'clarify', tasks: [], question: '从哪一周开始？', actions: ['reply'] }
    mock(ask); expect(await parseCapture(opts)).toMatchObject(ask)
    for (const invalid of [{ ...ask, actions: ['save'] }, { ...ask, question: '' }, { tasks: [] }, { kind: 'drafts', tasks: [task], requiredIndices: [1], followUp: '?' }]) {
      mock(invalid); expect(await parseCapture(opts)).toMatchObject({ kind: 'error', source: 'ai', tasks: [] })
    }
    mock({ kind: 'plan', tasks: [], answer: '先准备材料' }); expect((await parseCapture({ ...opts, mode: 'plan' })).answer).toBe('先准备材料')
    mock({ kind: 'drafts', tasks: [task, task], requiredIndices: [1], followUp: '第二项何时开始？' })
    const { tasks } = await parseCapture(opts)
    expect(tasks.map(t => !!t.needsAnswer)).toEqual([false, true])
  })
  it('preserves model follow-up without inventing one and keeps manual batch controls', async () => {
    mock({ tasks: [task] })
    expect((await parseCapture({ ...opts, text: '明早8点上课，提前提醒我', defaultMinutes: null })).followUp).toBeFalsy()
    const bodies = mock({ followUp: '希望提前多久？', quickReplies: ['提前15分钟'], tasks: Array.from({ length: 30 }, (_, i) => ({ ...task, title: `课程${i}` })) })
    const response = await parseCapture({ ...opts, text: '明早8点上课，提前提醒我', defaultMinutes: null })
    expect(response.followUp).toBe('希望提前多久？')
    expect(response.quickReplies).toEqual(['提前15分钟'])
    for (const s of ['只把提醒改成提前15分钟', '全部提前15分钟提醒', '所有课程都提前十五分钟提醒']) {
      expect(reminderChange(s, response.tasks, null)?.map(t => t.reminderMinutes)).toEqual(Array(30).fill(15))
    }
    expect(reminderChange('第一节改到周五，提前10分钟提醒', response.tasks, null)).toBeUndefined()
    expect(bodies).toHaveLength(1)
  })
  it('never re-submits an expired job, including when the missing poll returns a generic 404', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(json({ jobId: 'j', status: 'running' }, 202)).mockResolvedValueOnce(json({}, 404))
    vi.stubGlobal('fetch', fetch)
    expect(await parseCapture(opts)).toMatchObject({ source: 'ai', kind: 'error', tasks: [] })
    expect(fetch.mock.calls.map(([, init]) => init.method)).toEqual(['POST', 'GET'])
  })
  it('uses the old synchronous contract only when the initial job route is missing', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(json({}, 405)).mockResolvedValueOnce(json({ tasks: [task] }))
    vi.stubGlobal('fetch', fetch)
    expect((await parseCapture({ ...opts, mode: 'check' })).tasks).toHaveLength(1)
    const body = JSON.parse(fetch.mock.calls[1][1].body)
    expect(body).not.toHaveProperty('operationId'); expect(body).not.toHaveProperty('resultVersion')
    expect(body.candidates).toHaveLength(5); expect(body.candidates[0]).not.toHaveProperty('location')
  })
})

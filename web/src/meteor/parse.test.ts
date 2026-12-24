import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { publishEncryption } from '../lib/e2ee'
import { parseCapture, type CaptureOptions } from './parse'

const defaults = {
  autoClassify: true, defaultMinutes: 10, defaultUrgent: false, useAI: false,
  projects: ['科研', '教学', '学习', '工作', '生活', '其他'],
}

const parse = (text: string, extra: Partial<CaptureOptions> = {}) => parseCapture({ ...defaults, text, ...extra })

describe('Chinese capture', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-16T02:00:00Z'))
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('extracts the meeting, paper and lesson in the review example', async () => {
    const result = await parse('明天下午三点去实验室开组会，提前半小时叫我。周五之前把论文消融实验跑完。晚上八点给学生上 C 语言辅导课，提前十分钟提醒我准备课件。')
    expect(result.tasks).toEqual([
      { title: '去实验室开组会', project: '科研', notes: '', due: '2026-12-17T15:00', reminderMinutes: 30, urgent: true },
      { title: '论文消融实验跑完', project: '科研', notes: '', due: '', deadline: '2026-12-18', reminderMinutes: null, urgent: false },
      { title: '给学生上 C 语言辅导课', project: '教学', notes: '准备课件', due: '2026-12-16T20:00', reminderMinutes: 10, urgent: false },
    ])
  })

  it('separates a deadline from the scheduled work and does not consume the next task', async () => {
    const r = await parse('周五前提交论文，周三晚上八点开始写，提前半小时用闹钟提醒我。周五提交周报，周六去游泳。')
    expect(r.tasks).toMatchObject([
      { title: '提交论文', due: '2026-12-16T20:00', deadline: '2026-12-18', reminderMinutes: 30, urgent: true },
      { title: '提交周报', due: '2026-12-18' }, { title: '去游泳', due: '2026-12-19' },
    ])
    expect(r.tasks[1].deadline).toBeUndefined()
    expect((await parse('明天前往实验室')).tasks[0]).toMatchObject({ title: '前往实验室', due: '2026-12-17' })
  })

  it('keeps a reminder and a note with their task, even across sentences', async () => {
    expect((await parse('明天下午三点开组会，提前半小时用闹钟提醒我，备注带上实验数据。周五提交论文。')).tasks[0]).toEqual(
      { title: '开组会', project: '科研', notes: '带上实验数据', due: '2026-12-17T15:00', reminderMinutes: 30, urgent: true })
    expect((await parse('明早九点交作业。提前一小时提醒我。备注要签字。')).tasks).toMatchObject([
      { title: '交作业', notes: '要签字', reminderMinutes: 60, due: '2026-12-17T09:00' },
    ])
  })

  it('keeps the alarm note and swimming category from the phone example', async () => {
    expect((await parse('明天下午三点开题汇报，提前半小时用闹钟提醒我带上电脑。\n明晚七点半去游泳。')).tasks).toEqual([
      { title: '开题汇报', due: '2026-12-17T15:00', project: '科研', notes: '带上电脑', reminderMinutes: 30, urgent: true },
      { title: '去游泳', due: '2026-12-17T19:30', project: '生活', notes: '', reminderMinutes: 10, urgent: false },
    ])
  })

  it('honors per-task choices and no-classification mode', async () => {
    const r = await parse('下周一上午九点半面试，不要提醒；明晚七点取快递，普通提醒；今天14:20买菜', { autoClassify: false, defaultMinutes: 15, defaultUrgent: true })
    expect(r.tasks).toMatchObject([
      { project: '', due: '2026-12-21T09:30', reminderMinutes: null, urgent: false },
      { project: '', due: '2026-12-17T19:00', reminderMinutes: 15, urgent: false },
      { project: '', due: '2026-12-16T14:20', reminderMinutes: 15, urgent: true },
    ])
  })

  it('handles short timers, local date boundaries, invalid dates and cancellation', async () => {
    vi.setSystemTime(new Date('2026-12-31T15:57:00Z'))
    expect((await parse('五分钟后提醒我喝水，明早八点起床')).tasks).toMatchObject([
      { title: '喝水', due: '2027-01-01T00:02', reminderMinutes: 0 }, { due: '2027-01-01T08:00' },
    ])
    expect((await parse('2月30日开会')).tasks[0]).toMatchObject({ due: '', reminderMinutes: null })
    await expect(parse('喝水', { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('reads spaces, comma-separated times and varied lead durations', async () => {
    const r = await parse('明天，下午 3 点 30 分，开会，提前 15 分钟提醒我。五点见客户，提前一个半小时闹钟提醒。')
    expect(r.tasks).toMatchObject([
      { title: '开会', due: '2026-12-17T15:30', reminderMinutes: 15 },
      { title: '见客户', due: '2026-12-17T05:00', reminderMinutes: 90, urgent: true },
    ])
    expect((await parse('明天 12:69 开会')).tasks[0].due).toBe('')
  })

  it('uses the selected day for a bare time and respects explicit local dates across time zones', async () => {
    const zone = 'America/Los_Angeles', selectedDay = '2026-12-20'
    const result = await parse('下午三点开会。明天交稿。取快递。周五前订票。', { zone, selectedDay })
    expect(result.tasks).toMatchObject([
      { zone, due: '2026-12-20T15:00' }, { zone, due: '2026-12-16' },
      { zone, due: selectedDay }, { zone, deadline: '2026-12-18', due: '' },
    ])
    vi.setSystemTime(new Date('2026-03-08T09:58:00Z'))
    expect((await parse('五分钟后提醒我喝水', { zone })).tasks[0]).toMatchObject({ zone, due: '2026-03-08T03:03' })
  })

  it('sends only explicit capture data and keeps an explicit provider failure without inventing a local result', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response('{"error":{"code":"assistant_disabled","message":"off"}}', { status: 409 }))
    vi.stubGlobal('fetch', fetch)
    const result = await parse('明天下午三点开会', { useAI: true, autoClassify: false, projects: ['私密标签'] })
    expect(result).toMatchObject({ source: 'ai', kind: 'error', tasks: [] })
    expect(result.warning).toContain('未配置')
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch.mock.calls[0][0]).toBe('/api/meteor/parse/jobs')
    const body = JSON.parse(fetch.mock.calls[0][1].body)
    expect(body).toMatchObject({ text: '明天下午三点开会', mode: 'quick', consent: true, resultVersion: 2 })
    expect(body.projects).toBeUndefined()
    expect(body.defaultMinutes).toBeUndefined()
  })

  it('never posts encrypted content or candidates, even on a stale selection', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    publishEncryption({ enabled: true })
    const r = await parse('明天开会', {
      useAI: true,
      candidates: [{ ref: 'c1', title: '已有会议' }],
    })
    expect(r.source).toBe('local')
    expect(r.warning).toContain('加密')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('splits intra-batch relative dates, waiting conditions and fixed deadlines locally', async () => {
    const r = await parse('12月25日下午两点毕业答辩，提前两天彩排，答辩次日整理修改意见，等导师确认后打印论文，学院12月23日固定截止收材料')
    expect(r.tasks.length).toBe(5)
    expect(r.tasks[0]).toMatchObject({ due: '2026-12-25T14:00' })
    expect(r.tasks[1]).toMatchObject({ due: '2026-12-23', relative: { targetRef: 'batch:0', offsetDays: -2 }, reminderMinutes: null })
    expect(r.tasks[2]).toMatchObject({ due: '2026-12-26', relative: { targetRef: 'batch:0', offsetDays: 1 } })
    expect(r.tasks[3]).toMatchObject({ waitingFor: '导师确认' })
    expect(r.tasks[4]).toMatchObject({ fixedDate: true })
  })
})

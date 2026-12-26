import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { instantToLocalDue } from './dates'
import { occurrenceId } from './ids'
import { extractLocalLocation } from './meteorLocations'
import { analyzeDraftBatch, refreshEditedDraft } from './meteorMatch'
import { reviewTimeConflicts } from './meteorIntervals'
import { planLocalDay, planningCandidates, planningRange, selectPlanningTasks } from './meteorPlanning'
import type { Membership, Task } from './types'
import type { CaptureTask } from '../meteor/parse'

const zone = 'Asia/Shanghai', day = '2027-01-04'
const defaultPlan = { zone, day, text: '计划今天', now: 1, drafts: [], existing: [] }
function task(id: string, extra: Partial<Task> = {}): Task {
  return {
    id, title: `任务 ${id}`, description: '不应共享的详情', project_id: null, parent_id: null, priority: 4,
    due: { date: day }, labels: [], position: 0, created_at: 1, completed_at: null, deleted_at: null,
    estimate_minutes: null, recurrence: null, series_id: null, assignee_id: null, section_id: null,
    ical_extra: null, blocked_by: [], schedule_link: '', waiting_for: '', _clock: {}, ...extra,
  }
}
function draft(title: string, extra: Partial<CaptureTask> = {}): CaptureTask {
  return { title, notes: '', project: '', due: '', zone, reminderMinutes: null, urgent: false, ...extra }
}
const due = (time: string, date = day) => ({ date, time, tz: zone })
const when = (time: string, durationMinutes?: number) => ({ due: `${day}T${time}`, durationMinutes })
const hhmm = (ms: number) => instantToLocalDue(ms, zone).time

describe('local interval review', () => {
  it('uses half-open durations, labels estimates, ignores a date-only deadline and folds repeated pairs', () => {
    const d = draft('面试', { ...when('10:00', 50), recurrence: 'every monday' })
    const a = task('a', { due: due('08:00'), estimate_minutes: 120 })
    const b = task('b', { due: due('10:50'), estimate_minutes: 5 })
    const c = task('c', { due: null, deadline: day })
    expect(reviewTimeConflicts([d], [a, b, c], zone).pairs).toEqual([])
    const recurring = task('r', { due: due('08:00'), recurrence: 'every monday', estimate_minutes: 125 })
    expect(reviewTimeConflicts([d], [recurring], zone).pairs).toMatchObject([{ kind: 'estimate', count: 8 }])
    expect(reviewTimeConflicts([d], [recurring], zone, undefined, ['r']).pairs).toEqual([])
  })

  it('recovers moved and skipped instances, treats an unknown end as proximity, and projects both time zones', () => {
    const base = task('r', { due: due('12:00', '2026-12-28'), recurrence: 'every monday', estimate_minutes: 50 })
    const moved = task(occurrenceId('r', day), { series_id: 'r', occurrence_date: day, due: due('14:00') })
    const midday = draft('面试', when('12:00', 20))
    expect(reviewTimeConflicts([midday], [base], zone).pairs).toHaveLength(1)
    expect(reviewTimeConflicts([midday], [base, moved], zone).pairs).toHaveLength(0)
    const pst = draft('出差', { due: '2027-01-03T22:10', zone: 'America/Los_Angeles' })
    expect(reviewTimeConflicts([pst], [base, moved], zone).pairs).toMatchObject([{ kind: 'near' }])
    expect(reviewTimeConflicts([pst], [base, { ...moved, skipped: true, completed_at: 1 }], zone).pairs).toHaveLength(0)
  })

  it('checks overnight drafts, late starts, and both week phases without treating touching boundaries as overlaps', () => {
    const a = draft('晚班', { due: '2027-01-03T23:00', durationMinutes: 180 })
    const b = draft('车站接人', when('01:59', 20))
    expect(reviewTimeConflicts([a, b], [], zone).pairs).toMatchObject([{ kind: 'overlap' }])
    expect(reviewTimeConflicts([a, { ...b, ...when('02:00', 20) }], [], zone).pairs).toEqual([])
    const odd = draft('奇数', { ...when('11:00', 20), weekParity: 'odd', recurrence: 'every monday' })
    const even = draft('偶数', { ...odd, weekParity: 'even' })
    expect(reviewTimeConflicts([odd, even], [], zone).pairs).toEqual([])
    expect(reviewTimeConflicts([odd, { ...even, weekParity: 'odd' }], [], zone).pairs).toMatchObject([{ count: 4 }])
  })

  it('releases the former time of another approved update and skips unresolved drafts', () => {
    const existing = task('old', { due: due('09:00'), estimate_minutes: 45 })
    const moved = draft('改期', when('11:00', 30))
    const ready = draft('新建', when('09:00', 20))
    const pending = draft('待补时间', { ...when('09:10', 20), needsAnswer: true })
    expect(reviewTimeConflicts([moved, ready, pending], [existing], zone, undefined, ['old']).pairs).toEqual([])
    expect(reviewTimeConflicts([moved, ready, pending], [existing], zone).pairs).toMatchObject([{ kind: 'estimate' }])
  })

  it('keeps semantic and time judgments separate, reevaluates edited drafts, and cannot update on model hints alone', () => {
    const other = task('other', { title: '开题答辩', due: due('10:00'), estimate_minutes: 130 })
    const ctx = { tasks: [other], rawText: '材料准备', memberships: new Map(), labelNames: new Map(), zone }
    const refs = new Map([['c1', 'other']])
    const [model] = analyzeDraftBatch([draft('请改为网上汇报', { aiCandidateRef: 'c1', aiRelation: 'update' })], ctx, refs)
    expect(model.action).toBe('resolve')
    const [first] = analyzeDraftBatch([draft('材料准备', when('12:00', 20))], ctx)
    expect(first.conflictKind).toBe('estimate')
    const refreshed = refreshEditedDraft(first, draft('材料准备', when('12:10', 20)), [other], ctx.memberships, zone)
    expect(refreshed.relation).toBe('new')
    const dup = draft('开题答辩', when('10:00', 30))
    expect(analyzeDraftBatch([dup], { ...ctx, rawText: dup.title })[0].relation).toBe('duplicate')
    expect(reviewTimeConflicts([dup], [other], zone).pairs).toHaveLength(1)
  })

  it('does not mistake a time adjustment for a venue, preserving explicit real destinations', () => {
    for (const text of ['周二第5节变到了周三第4节', '调到第十节', '上课时间改到星期三', '从第1节调到了第3节']) expect(extractLocalLocation(text)).toBeNull()
    for (const [text, location] of [['改到图书馆', '图书馆'], ['周三到学校上课', '学校'], ['到3号楼开会', '3号楼'], ['调到周三，在天府广场集合', '天府广场']]) {
      expect(extractLocalLocation(text)?.location).toBe(location)
    }
  })
})

describe('planning horizon and privacy projection', () => {
  it('limits the day, the week, summaries and ref graph while keeping location and permission semantics', () => {
    const a = task('a', { title: '写报告', estimate_minutes: 45, priority: 1, location: { name: '一楼', lat: 32, lon: 114 } })
    const b = task('b', { title: '复核报告', blocked_by: ['a', 'outside'], project_id: 'shared' })
    const members = new Map<string, Membership>([['shared', { projectId: 'shared', role: 'viewer', ownerId: 'owner', members: [] }]])
    const next = task('n', { due: due('13:00', '2027-01-10') })
    const after = task('x', { due: due('13:00', '2027-01-11') })
    const hidden = task('hidden', { completed_at: 8 })
    const { candidates, refToTaskId } = planningCandidates([next, after, hidden, b, a], day, zone, '当天计划', members)
    expect(candidates).toMatchObject([{ ref: 'c1', location: '一楼', durationMinutes: 45 }, { ref: 'c2', blockedByRefs: ['c1'], readOnly: true }])
    expect(refToTaskId.get('c1')).toBe('a')
    expect(JSON.stringify(candidates)).not.toMatch(/outside|shared|不应共享|lat|lon/)
    expect(selectPlanningTasks([a, next, after, hidden], day, zone, '本周')).toHaveLength(2)
    expect(selectPlanningTasks(Array.from({ length: 20 }, (_, n) => task(String(n))), day, zone, '当日')).toHaveLength(12)
    expect(planningRange(day, '接下来三天').to).toBe('2027-01-06')
    expect(planningRange(day, '接下来 10 天').to).toBe('2027-01-10')
    expect(planningRange(day, '规划下周三的行程').to).toBe(day)
    expect(planningRange(day, '安排本星期一').to).toBe(day)
  })

  it('projects the next actual occurrence and excludes a moved one outside the selected window', () => {
    const base = task('r', { due: due('09:00', '2026-12-28'), recurrence: 'every monday' })
    const moved = task(occurrenceId('r', day), { series_id: 'r', occurrence_date: day, due: due('14:00', '2027-01-06') })
    expect(selectPlanningTasks([base], day, zone, '今天')[0].due?.date).toBe(day)
    expect(selectPlanningTasks([base, moved], day, zone, '今天')).toEqual([])
    expect(base.due?.date).toBe('2026-12-28')
  })
})

describe('local plan previews', () => {
  it('limits model summaries without dropping remaining local constraints or unscheduled work', () => {
    const fixed = Array.from({ length: 12 }, (_, i) => task(`locked${i}`, { due: due('09:00'), estimate_minutes: 30 }))
    const flexible = task('flex')
    const existing = [...fixed, flexible]
    expect(planningCandidates(existing, day, zone, '日程', new Map()).candidates).toHaveLength(12)
    const result = planLocalDay({ ...defaultPlan, existing, drafts: [draft('需补充', { ...when('09:30', 90), needsAnswer: true })] })
    expect(result.scheduled.map(row => row.item.title)).toEqual([flexible.title])
    expect(hhmm(result.scheduled[0].blocks[0].start)).toBe('09:30')
  })

  it('reserves fixed, read-only and timed slots, orders real blockers, and respects manual limits', () => {
    const fixed = task('fix', { schedule_link: '{"fixed":true}' })
    const ro = task('ro', { due: due('09:00'), estimate_minutes: 60 })
    const waiting = task('wait', { waiting_for: '批准' })
    const existing = [fixed, ro, waiting, task('step', { start: day, start_time: '11:00', estimate_minutes: 20 })]
    const drafts = [draft('复核', { blockedByRefs: ['batch:1'], deadline: day }), draft('准备', { durationMinutes: 45 }), draft('锁定', { fixedDate: true })]
    const input = { ...defaultPlan, existing, drafts, canEditExisting: (t: Task) => t.id !== 'ro' }
    const result = planLocalDay(input)
    expect(result.scheduled.map(s => s.item.title)).toEqual(['准备', '复核', '任务 step'])
    expect(result.scheduled.map(s => hhmm(s.blocks[0].start))).toEqual(['10:00', '10:45', '11:15'])
    expect(result.held.map(s => s.title)).toEqual(['任务 wait'])
    expect(planLocalDay(input, true).scheduled[0].blocks[0].start).not.toBe(result.scheduled[0].blocks[0].start)
    expect(fixed.due).toEqual({ date: day })
    expect(drafts[0].due).toBe('')
  })

  it('reports capacity and cyclic blockers, schedules split blocks only by request and honors explicit morning', () => {
    const block = task('busy', { due: due('09:30'), estimate_minutes: 90 })
    const drafts = [draft('论文', { durationMinutes: 120 }), draft('A', { blockedByRefs: ['batch:2'] }), draft('B', { blockedByRefs: ['batch:1'] })]
    const opts = { ...defaultPlan, text: '只在上午安排', existing: [block], drafts }
    const result = planLocalDay(opts)
    expect(result.held).toHaveLength(3)
    expect(result.held[0]).toMatchObject({ title: '论文', missing: 30 })
    expect(planLocalDay({ ...opts, text: opts.text + '，可拆分' }).scheduled[0].blocks).toHaveLength(2)
    expect(planLocalDay({ ...opts, now: Date.parse('2027-01-04T12:00:00+08:00') }).scheduled).toHaveLength(0)
  })
})

describe('R38 local rules are suggestions on the planned day', () => {
  const base = { id: 'r', createdAt: 1, source: 'manual' as const, share: false, paused: false, activity: '' }
  const length = { ...base, activity: '备课', minutes: 45, kind: 'duration' as const }
  const alert = { ...length, minutes: 15, kind: 'reminder' as const }
  const work = { ...base, kind: 'hours' as const, start: '10:30', end: '16:00' }
  const lunch = { ...base, kind: 'break' as const, start: '12:00', end: '13:15' }
  const afternoon = { ...base, kind: 'prefer' as const, period: 'afternoon' as const }
  it('uses preferred hours after lunch and preserves explicit values, locked items and existing meetings', () => {
    const rules = [length, alert, work, lunch, afternoon]
    const existing = [task('occupied', { due: due('13:15'), estimate_minutes: 30 })]
    const drafts = [draft('备课')]
    const plan = planLocalDay({ ...defaultPlan, rules, drafts, existing })
    expect(plan.scheduled[0].item).toMatchObject({ durationRule: 45, reminderRule: 15, assumed: false })
    expect(hhmm(plan.scheduled[0].blocks[0].start)).toBe('13:45')
    expect(hhmm(plan.scheduled[0].blocks[0].end)).toBe('14:30')
    expect(drafts[0].due).toBe('')
    expect(existing[0].due?.time).toBe('13:15')
    const other = planLocalDay({ ...defaultPlan, rules, drafts: [draft('备课', { durationMinutes: 25, reminderMinutes: 5 }), draft('备课', { fixedDate: true })] })
    expect(other.scheduled).toHaveLength(1)
    expect(other.scheduled[0].item.minutes).toBe(25)
    expect(other.scheduled[0].item.reminderRule).toBeUndefined()
  })
  it('does not carry an expired long estimate to the following day or shrink it to fit today', () => {
    const rules = [{ ...length, minutes: 90, until: day }, { ...work, end: '11:15' }]
    const input = { ...defaultPlan, rules, drafts: [draft('备课')] }
    expect(planLocalDay(input).held[0].missing).toBe(45)
    const next = planLocalDay({ ...input, text: '规划近两天' }).scheduled[0]
    expect(instantToLocalDue(next.blocks[0].start, zone).date).toBe('2027-01-05')
    expect(next.item.minutes).toBe(30)
  })
  it('does not learn or apply an estimate to a shared draft and keeps the explicit schedule', () => {
    const plan = planLocalDay({ ...defaultPlan, rules: [length, alert], drafts: [draft('备课', { shared: true }), draft('备课', when('13:00'))] })
    expect(plan.scheduled).toHaveLength(1)
    expect(plan.scheduled[0].item.minutes).toBe(30)
    expect(plan.used).toEqual([])
    expect(plan.locked).toBe(1)
  })
})

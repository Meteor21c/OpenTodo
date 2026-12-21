import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, useDatabase } from './db'
import {
  applyReschedulePreview,
  computeRelativeDate,
  computeReschedulePreview,
  extractLinkHints,
  readScheduleLink,
  serializeScheduleLink,
  shiftWorkdaysISO,
  wouldAnchorCycle,
} from './meteorLinks'
import { createProject, createTask, moveTaskAcrossScopes, resetDeviceId } from './ops'
import type { Membership, Task } from './types'
import { undoBatch } from './undo'

const ZONE = 'Asia/Shanghai'

let seq = 0
beforeEach(() => {
  useDatabase('meteor-links-' + Date.now() + '-' + seq++)
  resetDeviceId()
})

describe('meteorLinks relative dates, fixed locks, waiting conditions & cascade preview', () => {
  it('extracts Chinese relative-date, workday, fixed-deadline and multi-waiting hints', () => {
    const h1 = extractLinkHints('答辩提前两天彩排')
    expect(h1.relative).toEqual({ offsetDays: -2, workdays: false, anchorHint: '答辩' })

    const h2 = extractLinkHints('答辩前2个工作日提交终稿')
    expect(h2.relative).toEqual({ offsetDays: -2, workdays: true, anchorHint: '答辩' })

    const h3 = extractLinkHints('答辩次日整理修改意见')
    expect(h3.relative).toEqual({ offsetDays: 1, workdays: false, anchorHint: '答辩' })

    const h4 = extractLinkHints('导师确认、财务盖章后再寄出材料')
    expect(h4.waitingFor).toBe('导师确认、财务盖章')
    expect(h4.blockerHints).toEqual(['导师确认', '财务盖章'])

    const h5 = extractLinkHints('学院12月23日固定截止收材料')
    expect(h5.fixedDate).toBe(true)

    // Reminder phrases ("提前半小时提醒") must NOT be misparsed as relative-day offsets.
    const h6 = extractLinkHints('明天下午三点开组会，提前半小时用闹钟提醒')
    expect(h6.relative).toBeUndefined()
  })

  it('computes calendar and workday offsets accurately and flags weekend landings', () => {
    // 2026-12-28 is Monday. -2 calendar days = 2026-12-26 (Saturday); prevWorkday = 2026-12-25 (Friday).
    const sat = computeRelativeDate('2026-12-28', -2, false)
    expect(sat.date).toBe('2026-12-26')
    expect(sat.landedOnWeekend).toBe(true)
    expect(sat.weekday).toBe(5)
    expect(sat.prevWorkday).toBe('2026-12-25')

    // -2 workdays from Monday 2026-12-28 skips Sunday & Saturday -> Thursday 2026-12-24.
    expect(shiftWorkdaysISO('2026-12-28', -2)).toBe('2026-12-24')
    const wd = computeRelativeDate('2026-12-28', -2, true)
    expect(wd.date).toBe('2026-12-24')
    expect(wd.landedOnWeekend).toBe(false)
  })

  it('runs the full 5-task defense cascade with weekend shift, fixed lock, waiting confirm, and single-step undo', async () => {
    const defenseId = await createTask({
      title: '毕业答辩',
      due: { date: '2026-12-25', time: '14:00', tz: ZONE },
    })
    const rehearsalId = await createTask({
      title: '答辩彩排',
      due: { date: '2026-12-23', time: '10:00', tz: ZONE },
      reminders: [{ kind: 'offset', minutes: -30 }],
    })
    const notesId = await createTask({
      title: '整理修改意见',
      due: { date: '2026-12-26' },
    })
    const collegeId = await createTask({
      title: '提交学院材料',
      due: { date: '2026-12-23', time: '17:00', tz: ZONE },
      deadline: '2026-12-23',
    })
    const printId = await createTask({
      title: '打印论文',
    })
    const doneId = await createTask({
      title: '已完成的前置',
      due: { date: '2026-12-24' },
    })
    const seriesId = await createTask({
      title: '每周例会',
      due: { date: '2026-12-24' },
      recurrence: 'every week',
    })
    const roProj = await createProject({ name: '只读项目' })
    const roId = await createTask({
      title: '他人的联动项',
      project_id: roProj,
      due: { date: '2026-12-24' },
    })

    // Attach links & waiting_for directly in Dexie for setup.
    await db.tasks.update(rehearsalId, {
      schedule_link: serializeScheduleLink({ anchor: defenseId, offset: -2 }, rehearsalId),
    })
    await db.tasks.update(notesId, {
      schedule_link: serializeScheduleLink({ anchor: defenseId, offset: 1 }, notesId),
    })
    await db.tasks.update(collegeId, {
      schedule_link: serializeScheduleLink({ fixed: true, related: [defenseId] }, collegeId),
    })
    await db.tasks.update(printId, {
      waiting_for: '导师确认',
      schedule_link: serializeScheduleLink({ related: [defenseId] }, printId),
    })
    await db.tasks.update(doneId, {
      completed_at: Date.now() - 1000,
      schedule_link: serializeScheduleLink({ anchor: defenseId, offset: -1 }, doneId),
    })
    await db.tasks.update(seriesId, {
      schedule_link: serializeScheduleLink({ anchor: defenseId, offset: -1 }, seriesId),
    })
    await db.tasks.update(roId, {
      schedule_link: serializeScheduleLink({ anchor: defenseId, offset: -1 }, roId),
    })

    // Verify relative reminder on rehearsal updates fire_at & undoes cleanly.
    const rem = (await db.reminders.where('task_id').equals(rehearsalId).toArray())[0]!
    expect(rem).toBeTruthy()
    const remId = rem.id
    const origFireAt = rem.fire_at

    const memberships = new Map<string, Membership>([
      [roProj, { projectId: roProj, role: 'viewer', ownerId: 'someone', members: [] }],
    ])
    const allTasks = await db.tasks.toArray()
    const anchor = allTasks.find(t => t.id === defenseId)!

    const preview = computeReschedulePreview({
      anchor,
      newDue: { date: '2026-12-28', time: '14:00', tz: ZONE },
      tasks: allTasks,
      memberships,
      zone: ZONE,
      weekendDefault: 'ask',
    })

    const byRow = new Map(preview.rows.map(r => [r.taskId, r]))
    expect(byRow.get(defenseId)?.kind).toBe('anchor')
    // Rehearsal lands on Sat Dec 26 -> prompts Friday Dec 25!
    expect(byRow.get(rehearsalId)?.kind).toBe('move')
    expect(byRow.get(rehearsalId)?.newDate).toBe('2026-12-26')
    expect(byRow.get(rehearsalId)?.weekendPrompt?.prevWorkday).toBe('2026-12-25')
    // Follow-up notes move from Dec 26 -> Dec 29.
    expect(byRow.get(notesId)?.kind).toBe('move')
    expect(byRow.get(notesId)?.newDate).toBe('2026-12-29')
    // Fixed deadline stays locked with crossing warning.
    expect(byRow.get(collegeId)?.kind).toBe('fixed')
    expect(byRow.get(collegeId)?.warning).toContain('固定截止早于')
    // Waiting item stays separate with confirmation checkbox.
    expect(byRow.get(printId)?.kind).toBe('waiting')
    expect(byRow.get(printId)?.waitingText).toBe('导师确认')
    // Completed and recurring series are skipped; cross-scope read-only task is not even pulled across scopes.
    expect(byRow.get(doneId)?.kind).toBe('skipped_done')
    expect(byRow.get(seriesId)?.kind).toBe('skipped_series')
    expect(byRow.has(roId)).toBe(false)

    // User chooses: shift rehearsal to Friday (Dec 25) AND confirm mentor approved printing!
    byRow.get(rehearsalId)!.shiftWeekendEarly = true
    byRow.get(printId)!.clearWaiting = true

    const applied = await applyReschedulePreview(preview, memberships)
    expect(applied.applied).toBe(4) // defense + rehearsal + notes + print waiting cleared
    expect(applied.undoId).toBeTruthy()

    expect((await db.tasks.get(defenseId))?.due?.date).toBe('2026-12-28')
    expect((await db.tasks.get(rehearsalId))?.due?.date).toBe('2026-12-25')
    expect((await db.tasks.get(rehearsalId))?.due?.time).toBe('10:00')
    expect((await db.tasks.get(notesId))?.due?.date).toBe('2026-12-29')
    expect((await db.tasks.get(collegeId))?.due?.date).toBe('2026-12-23') // untouched!
    expect((await db.tasks.get(printId))?.waiting_for).toBe('')
    expect((await db.tasks.get(doneId))?.due?.date).toBe('2026-12-24') // untouched!
    expect((await db.tasks.get(seriesId))?.due?.date).toBe('2026-12-24') // untouched!
    expect((await db.reminders.get(remId))?.fire_at).not.toBe(origFireAt)

    // Single-step undo restores everything!
    await undoBatch(applied.undoId!)
    expect((await db.tasks.get(defenseId))?.due?.date).toBe('2026-12-25')
    expect((await db.tasks.get(rehearsalId))?.due?.date).toBe('2026-12-23')
    expect((await db.tasks.get(notesId))?.due?.date).toBe('2026-12-26')
    expect((await db.tasks.get(printId))?.waiting_for).toBe('导师确认')
    expect((await db.reminders.get(remId))?.fire_at).toBe(origFireAt)
  })

  it('prevents anchor cycles and drops cross-scope anchor/related links on copy while keeping fixed', async () => {
    const byId = new Map<string, Pick<Task, 'id' | 'schedule_link'>>([
      ['a', { id: 'a', schedule_link: serializeScheduleLink({ anchor: 'b', offset: -1 }, 'a') }],
      ['b', { id: 'b', schedule_link: '' }],
    ])
    expect(wouldAnchorCycle('a', 'a', byId)).toBe(true)
    expect(wouldAnchorCycle('b', 'a', byId)).toBe(true)
    expect(wouldAnchorCycle('c', 'a', byId)).toBe(false)

    // Cross-scope copy: personal task with anchor + fixed + waiting_for -> copied to shared project.
    const anchorId = await createTask({ title: '锚点' })
    const childId = await createTask({ title: '子项' })
    await db.tasks.update(childId, {
      waiting_for: '导师签字',
      schedule_link: serializeScheduleLink({ anchor: anchorId, offset: -1, fixed: true, related: [anchorId] }, childId),
    })
    const targetProj = await createProject({ name: '新项目' })
    await db.memberships.put({ projectId: targetProj, role: 'owner', ownerId: 'u1', members: [] })
    const copiedId = await moveTaskAcrossScopes(childId, { project_id: targetProj })
    const copied = await db.tasks.get(copiedId)
    expect(copied?.waiting_for).toBe('导师签字')
    const copiedLink = readScheduleLink(copied)
    expect(copiedLink.fixed).toBe(true)
    expect(copiedLink.anchor).toBeUndefined()
    expect(copiedLink.related).toBeUndefined()
  })
})

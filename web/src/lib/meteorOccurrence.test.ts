import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import type { CaptureTask } from '../meteor/parse'
import { db, useDatabase } from './db'
import { occurrenceId, pieceId } from './ids'
import { TargetChanged } from './meteorCapture'
import { confirmOccurrence, occurrencePlan, readOccurrenceReview, suggestOriginal } from './meteorOccurrence'
import { createTask, mutate, resetDeviceId } from './ops'
import { addReminder } from './reminders'
import { undoBatch } from './undo'

const zone = 'Asia/Shanghai'
const first = '2027-01-04', date = '2027-01-11'
const recurrence = 'every monday until 2027-04-30'
const draft: CaptureTask = { title: '物理课', due: `${date}T10:00`, zone, project: '', notes: '', urgent: false, reminderMinutes: 10 }
const reminder = { kind: 'relative', offset_minutes: -10, urgent: true, only_device: 'desk', repeat_minutes: 30 } as const
let seq = 0
beforeEach(() => {
  useDatabase(`r33-scope-${seq++}`)
  resetDeviceId()
})
async function series() {
  const id = await createTask({ title: '物理课', due: { date: first, time: '08:00', tz: zone }, recurrence, estimate_minutes: 45 })
  await addReminder(id, reminder)
  const existing = (await db.tasks.get(id))!
  return { id, existing, ctx: await readOccurrenceReview(existing, zone) }
}

describe('review a recurring change', () => {
  it('adjusts just the chosen day with the original reminder settings and can undo', async () => {
    const { id, existing, ctx } = await series()
    expect(suggestOriginal(ctx, draft, zone)).toBe(date)
    expect(occurrencePlan(ctx, draft, zone, date, 'once')).toMatchObject({
      before: `${date} 08:00–08:45`, after: `${date} 10:00–10:45`, reminders: [`${date} 07:50 → ${date} 09:50 · 强提醒`],
    })
    const done = await confirmOccurrence(ctx, draft, zone, date, 'once')
    const recordId = occurrenceId(id, date)
    expect(await db.tasks.get(id)).toMatchObject({ due: existing.due, recurrence: existing.recurrence })
    expect(await db.tasks.get(recordId)).toMatchObject({ series_id: id, due: { date, time: '10:00' } })
    expect(await db.reminders.where('task_id').equals(recordId).first()).toMatchObject(reminder)
    expect((await undoBatch(done.undoId)).skipped).toEqual([])
    expect((await db.tasks.get(recordId))?.deleted_at).toBeTruthy()
    const refreshed = await readOccurrenceReview((await db.tasks.get(id))!, zone)
    expect(occurrencePlan(refreshed, draft, zone, date, 'once')).toHaveProperty('after')
  })
  it.each([date, '2027-01-13'])('splits only at the requested boundary and keeps the original end date, moving to %s', async to => {
    const { id, ctx, existing } = await series()
    const proposed = { ...draft, due: `${to}T10:00` }
    const done = await confirmOccurrence(ctx, proposed, zone, date, 'following')
    const piece = pieceId(id, date)
    expect(await db.tasks.get(id)).toMatchObject({ due: existing.due, recurrence: 'every monday until 2027-01-10' })
    expect(await db.tasks.get(piece)).toMatchObject({ due: { date: to, time: '10:00' }, recurrence: to === date ? recurrence : 'every wednesday until 2027-04-30' })
    expect(await db.reminders.where('task_id').equals(piece).first()).toMatchObject(reminder)
    expect((await undoBatch(done.undoId)).skipped).toEqual([])
    expect(await db.tasks.get(id)).toMatchObject({ due: existing.due, recurrence: existing.recurrence })
    expect((await db.tasks.get(piece))?.deleted_at).toBeTruthy()
  })
  it('edits from the first occurrence without introducing a second series', async () => {
    const { id, ctx } = await series()
    const done = await confirmOccurrence(ctx, { ...draft, due: `${first}T10:00` }, zone, first, 'following')
    expect(await db.tasks.count()).toBe(1)
    expect(await db.tasks.get(id)).toMatchObject({ due: { date: first, time: '10:00' } })
    await undoBatch(done.undoId)
    expect(await db.tasks.get(id)).toMatchObject({ due: { date: first, time: '08:00' } })
  })
  it.each(['task', 'reminder', 'exception'])('aborts a stale preview after another %s write', async kind => {
    const { id, ctx } = await series()
    if (kind === 'task') await mutate('task', id, { title: '已由另一窗口编辑' })
    if (kind === 'reminder') await addReminder(id, { kind: 'relative', offset_minutes: -30 })
    if (kind === 'exception') await confirmOccurrence(ctx, draft, zone, date, 'once')
    await expect(confirmOccurrence(ctx, draft, zone, date, 'following')).rejects.toBeInstanceOf(TargetChanged)
    expect(await db.tasks.get(pieceId(id, date))).toBeUndefined()
  })
  it('rejects a non-occurrence, missing time, shared draft and an ambiguous change of cycle', async () => {
    const { ctx } = await series()
    expect(occurrencePlan(ctx, draft, zone, '2027-01-12', 'once')).toHaveProperty('error')
    expect(occurrencePlan(ctx, { ...draft, due: date }, zone, date, 'once')).toHaveProperty('error')
    expect(occurrencePlan(ctx, { ...draft, shared: true }, zone, date, 'once')).toHaveProperty('error')
    expect(occurrencePlan(ctx, { ...draft, due: '2027-01-19T10:00' }, zone, date, 'following')).toHaveProperty('error')
  })
})

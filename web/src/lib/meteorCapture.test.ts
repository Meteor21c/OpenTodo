// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import type { CaptureTask } from '../meteor/parse'
import { db, useDatabase } from './db'
import { createLabel } from './labels'
import { captureError, capturePrefs, saveCapture, saveCapturePrefs } from './meteorCapture'
import { createTask, mutate, resetDeviceId } from './ops'
import { undoBatch } from './undo'

let n = 0
beforeEach(() => {
  useDatabase('meteor-' + Date.now() + '-' + n++)
  resetDeviceId()
})
const event: CaptureTask = {
  title: '开组会', project: '科研', notes: '带上实验数据', due: '2030-12-17T15:00', reminderMinutes: 30, urgent: true,
}

describe('reviewed capture', () => {
  it('writes one native batch, schedules the Shanghai alarm, follows rescheduling and supports one undo', async () => {
    const added = await saveCapture([event, { ...event, title: '检查图表', due: '2030-12-19', reminderMinutes: 0, urgent: false }])
    const labels = await db.labels.toArray()
    expect(labels).toHaveLength(1)
    expect(labels[0].name).toBe('科研')
    const [first, next] = added.ids
    expect(await db.tasks.get(first)).toMatchObject({ title: '开组会', description: '带上实验数据', project_id: null,
      labels: [labels[0].id], due: { date: '2030-12-17', time: '15:00', tz: 'Asia/Shanghai' } })
    expect((await db.tasks.get(next))?.due).toEqual({ date: '2030-12-19' })
    const reminder = async (id: string) => db.reminders.where('task_id').equals(id).first()
    expect(await reminder(first)).toMatchObject({ kind: 'relative', offset_minutes: -30, urgent: true, fire_at: Date.parse('2030-12-17T06:30:00Z') })
    expect(await reminder(next)).toMatchObject({ offset_minutes: 0, fire_at: new Date(2030, 11, 19, 9).getTime() })
    const ops = await db.outbox.toArray()
    expect(new Set(ops.map((o) => o.ts)).size).toBe(1)
    expect(ops.some((o) => o.entity === 'reminder' && o.field === 'urgent' && o.value)).toBe(true)
    await mutate('task', first, { due: { date: '2030-12-18', time: '15:00', tz: 'Asia/Shanghai' } })
    expect((await reminder(first))?.fire_at).toBe(Date.parse('2030-12-18T06:30:00Z'))
    await undoBatch(added.undoId!)
    expect((await db.tasks.toArray()).filter((t) => !t.deleted_at)).toHaveLength(0)
    expect((await db.reminders.toArray()).filter((r) => !r.deleted_at)).toHaveLength(0)
    expect((await db.labels.toArray()).filter((l) => !l.deleted_at)).toHaveLength(0)
  })

  it('reuses personal labels and respects explicit no-reminder without disabling global defaults', async () => {
    const existing = await createLabel({ name: 'Paper' })
    await db.meta.put({ key: 'userId', value: 'u1' })
    await mutate('user_prefs', 'me', { reminder_default_timed: '-15' })
    const added = await saveCapture([{ ...event, project: 'paper', reminderMinutes: null }])
    expect((await db.tasks.get(added.ids[0]))?.labels).toEqual([existing])
    expect(await db.reminders.count()).toBe(0)
    const other = await createTask({ title: '旧入口', due: { date: '2030-12-17', time: '15:00' } })
    expect(await db.reminders.toArray()).toMatchObject([{ task_id: other, offset_minutes: -15 }])
    await undoBatch(added.undoId!)
    expect((await db.labels.get(existing))?.deleted_at).toBeNull()
  })

  it('refuses invalid drafts as a whole before creating labels or tasks', async () => {
    for (const change of [{ title: '  ' }, { due: '2030-02-30' }, { due: '2030-02-22T24:00' }, { due: '' }, { reminderMinutes: -1 }]) {
      expect(captureError({ ...event, ...change })).toBeTruthy()
      await expect(saveCapture([event, { ...event, ...change }])).rejects.toThrow()
    }
    expect(await db.outbox.count()).toBe(0)
  })

  it('keeps device preferences per person with no raw task text', () => {
    const chosen = { autoClassify: false, defaultMinutes: 30, defaultUrgent: true }
    saveCapturePrefs('u1', chosen)
    expect(capturePrefs('u1')).toEqual(chosen)
    expect(capturePrefs('u2')).toEqual({ autoClassify: true, defaultMinutes: 10, defaultUrgent: false })
  })
})

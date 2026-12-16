// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import type { CaptureTask } from '../meteor/parse'
import { db, useDatabase } from './db'
import { createLabel } from './labels'
import { captureError, capturePrefs, DestinationChanged, saveCapture, saveCapturePrefs } from './meteorCapture'
import { reviewKey } from './meteorReview'
import { createProject, createTask, mutate, resetDeviceId } from './ops'
import { undoBatch } from './undo'
import { ALL_WORKSPACES, switchTo } from './workspaces'

let n = 0
beforeEach(() => {
  useDatabase('meteor-' + Date.now() + '-' + n++)
  resetDeviceId()
})
const event: CaptureTask = {
  title: '开组会', project: '科研', notes: '带上实验数据', due: '2030-12-17T15:00', reminderMinutes: 30, urgent: true,
}

describe('reviewed capture', () => {
  it('keeps same-named personal labels distinct when adding to two spaces in one review', async () => {
    await db.meta.put({ key: 'userId', value: 'u1' })
    for (const id of ['home', 'lab']) await db.workspaces.put({
      id, name: id, icon: '', color: '', default: id === 'home', role: 'owner', ownerId: 'u1',
    })
    await switchTo('home')
    const home = await createLabel({ name: event.project })
    await switchTo('lab')
    const lab = await createLabel({ name: event.project })
    const projectId = await createProject({ name: '项目' })
    await switchTo(ALL_WORKSPACES)
    const added = await saveCapture([event, { ...event, projectId }], reviewKey('u1', 'home', true))
    expect((await db.tasks.get(added.ids[0]))?.labels).toEqual([home])
    expect((await db.tasks.get(added.ids[1]))?.labels).toEqual([lab])
    expect(await db.labels.count()).toBe(2)
  })

  async function sharedDraft() {
    await db.meta.put({ key: 'userId', value: 'u1' })
    const projectId = await createProject({ name: '实验室' })
    const member = { userId: 'u2', name: '同学', email: 'lin@example.com', role: 'editor' as const }
    await db.memberships.put({ projectId, role: 'owner', ownerId: 'u1', members: [member] })
    return { ...event, projectId, shared: true, assigneeId: member.userId, deadline: '2030-12-19', zone: 'America/Los_Angeles' }
  }

  it('writes only the reviewed project and assignee, keeps the deadline and undoes the whole batch', async () => {
    const assigned = await sharedDraft()
    const added = await saveCapture([event, assigned], reviewKey('u1', ''))
    expect(await db.tasks.get(added.ids[0])).toMatchObject({ project_id: null, assignee_id: null })
    expect(await db.tasks.get(added.ids[1])).toMatchObject({ project_id: assigned.projectId, assignee_id: 'u2',
      due: { date: '2030-12-17', time: '15:00', tz: assigned.zone }, deadline: assigned.deadline })
    await undoBatch(added.undoId!)
    expect((await db.tasks.toArray()).filter(t => !t.deleted_at)).toHaveLength(0)
    expect((await db.reminders.toArray()).filter(t => !t.deleted_at)).toHaveLength(0)
    expect((await db.projects.get(assigned.projectId))?.deleted_at).toBeNull()
  })

  it.each(['viewer', 'removed', 'newly shared', 'archived', 'reusable', 'workspace', 'account'])('aborts before any write on a changed destination (%s)', async reason => {
    const assigned = await sharedDraft()
    if (reason === 'viewer') await db.memberships.update(assigned.projectId, { role: 'viewer' })
    if (reason === 'removed') await db.memberships.update(assigned.projectId, { members: [] })
    if (reason === 'newly shared') assigned.shared = false
    if (reason === 'archived') await db.projects.update(assigned.projectId, { archived: true })
    if (reason === 'reusable') await db.projects.update(assigned.projectId, { reusable: true })
    const scope = reviewKey(reason === 'account' ? 'u2' : 'u1', reason === 'workspace' ? 'other' : '')
    const before = await db.outbox.count()
    await expect(saveCapture([event, assigned], scope)).rejects.toBeInstanceOf(DestinationChanged)
    expect(await db.outbox.count()).toBe(before)
    expect(await db.tasks.count()).toBe(0)
    expect(await db.labels.count()).toBe(0)
  })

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
    for (const change of [{ title: '  ' }, { due: '2030-02-30' }, { due: '2030-02-22T24:00' }, { due: '' }, { reminderMinutes: -1 },
      { zone: 'Not/AZone' }, { deadline: '2030-02-30' }, { assigneeId: 'stranger' }]) {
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

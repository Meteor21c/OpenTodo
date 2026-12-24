// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db, setMeta, useDatabase } from '../../lib/db'
import { rollbackCalendarWorkflow, WorkflowTargetChangedError } from '../../lib/meteorCalendarAgent'
import { applyExistingMove, previewExistingMove, undoExistingMove } from '../../lib/meteorExistingMove'
import { resetModuleState } from '../../lib/moduleState'
import { createProject, createTask, resetDeviceId, updateTask } from '../../lib/ops'
import { setCurrentUserId } from '../../lib/sharing'
import { click, render, waitFor } from '../../ui/test-utils'
import { ExistingMovePreview } from './ExistingMovePreview'

const zone = 'Asia/Shanghai'
const date = '2099-01-04'
const due = date + 'T10:00'
let seq = 0

beforeEach(async () => {
  resetModuleState()
  resetDeviceId()
  useDatabase(`reviewed-move-${++seq}`)
  await db.open()
  await setMeta('device', 'reviewed-move')
  setCurrentUserId('me')
})

async function row(project_id: string | null = null) {
  const id = await createTask({ title: '准备汇报', due: { date }, project_id })
  return (await db.tasks.get(id))!
}

describe('reviewed planning moves', () => {
  it('previews without writes, dates on confirmation, then undoes only the approved change', async () => {
    const task = await row()
    const before = await db.outbox.count()
    const { container } = await render(<ExistingMovePreview task={task} due={due} zone={zone} onClose={vi.fn()} />)
    const button = (title: string) => [...container.querySelectorAll('button')].find(b => b.textContent === title)
    await waitFor(() => !!button('确认改期'), 'move preview')
    expect(await db.outbox.count()).toBe(before)
    expect(container.textContent).toContain(task.title)
    await click(button('确认改期')!)
    await waitFor(() => !!button('撤销改期'), 'undo available')
    expect((await db.tasks.get(task.id))?.due).toEqual({ date, time: '10:00', tz: zone })
    await click(button('撤销改期')!)
    await waitFor(() => !!container.textContent?.includes('已撤销改期'), 'undo complete')
    expect((await db.tasks.get(task.id))?.due).toEqual({ date })
    expect(await db.reminders.count()).toBe(0)
    expect((await db.outbox.toArray()).slice(before).map(op => op.field)).toEqual(['due', 'due'])
  })

  it('rechecks membership both before the write and from the global calendar undo button', async () => {
    const projectId = await createProject({ name: '共享计划' })
    const role = (role: 'viewer' | 'editor') => db.memberships.put({ projectId, role, ownerId: 'owner', members: [] })
    await role('editor')
    const task = await row(projectId)
    const plan = await previewExistingMove(task, due, zone)
    expect(plan.shared).toBe(true)
    await role('viewer')
    await expect(previewExistingMove(task, due, zone)).rejects.toBeInstanceOf(WorkflowTargetChangedError)
    await expect(applyExistingMove(plan)).rejects.toBeInstanceOf(WorkflowTargetChangedError)
    await role('editor')
    await applyExistingMove(plan)
    await role('viewer')
    expect(await rollbackCalendarWorkflow()).toBe(false)
    expect((await db.tasks.get(task.id))?.due?.time).toBe('10:00')
  })

  it('rejects changed, locked and recurring tasks and invalid civil dates', async () => {
    const task = await row()
    const plan = await previewExistingMove(task, due, zone)
    await expect(previewExistingMove(task, '2099-02-30T10:00', zone)).rejects.toBeInstanceOf(WorkflowTargetChangedError)
    await updateTask(task.id, { title: '来自另一设备的修改' })
    await expect(applyExistingMove(plan)).rejects.toBeInstanceOf(WorkflowTargetChangedError)
    await updateTask(task.id, { schedule_link: '{"fixed":true}' })
    await expect(previewExistingMove((await db.tasks.get(task.id))!, due, zone)).rejects.toBeInstanceOf(WorkflowTargetChangedError)
    await db.tasks.update(task.id, { schedule_link: '', recurrence: 'every monday' })
    await expect(previewExistingMove((await db.tasks.get(task.id))!, due, zone)).rejects.toBeInstanceOf(WorkflowTargetChangedError)
    expect((await db.tasks.get(task.id))?.due).toEqual({ date })
  })

  it('leaves a newer receipt intact and refuses undo after another device changes the row', async () => {
    const first = await row(), second = await row()
    const a = await applyExistingMove(await previewExistingMove(first, due, zone))
    const b = await applyExistingMove(await previewExistingMove(second, due, zone))
    expect(await undoExistingMove(a)).toBe(false)
    expect(await undoExistingMove(b)).toBe(true)
    const latest = await applyExistingMove(await previewExistingMove((await db.tasks.get(second.id))!, due, zone))
    await db.tasks.update(second.id, { due: { date, time: '16:00', tz: zone } })
    await expect(undoExistingMove(latest)).rejects.toBeInstanceOf(WorkflowTargetChangedError)
    expect((await db.tasks.get(second.id))?.due?.time).toBe('16:00')
  })
})

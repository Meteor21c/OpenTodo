// A one-item move keeps the same permission and task snapshot from preview to
// acceptance. Reads and op writes share a Dexie transaction, including on undo.
import { db } from './db'
import { dueToInstant } from './dates'
import { buildWorkflowPreview, executeCalendarWorkflow, rollbackCalendarWorkflow, WorkflowTargetChangedError } from './meteorCalendarAgent'
import { captureDue } from './meteorCapture'
import { visibleForPlanning } from './meteorIntervals'
import { readScheduleLink } from './meteorLinks'
import { getDeviceId, mutationTables } from './ops'
import { canEditTask, membershipMap } from './sharing'
import { isReusable } from './reusable'
import type { Task } from './types'
import { readWorkspaceState, tasksIn } from './workspaces'

function stale(): never {
  throw new WorkflowTargetChangedError('事项或权限已变更，请重新预览。')
}

async function check(expected: Task, expectedScope?: string) {
  const [live, memberships, projects, state] = await Promise.all([
    db.tasks.get(expected.id), membershipMap(), db.projects.toArray(), readWorkspaceState(),
  ])
  if (!live || !visibleForPlanning(live) || live.series_id || live.recurrence || readScheduleLink(live).fixed ||
      !canEditTask(live, memberships) || !tasksIn(state, projects, [live]).length ||
      live.project_id !== expected.project_id || live.title !== expected.title ||
      JSON.stringify(live.due) !== JSON.stringify(expected.due) || JSON.stringify(live._clock) !== JSON.stringify(expected._clock)) stale()
  const project = projects.find(p => p.id === live.project_id)
  if (live.project_id && (!project || project.archived || project.deleted_at || isReusable(project))) stale()
  const member = project && memberships.get(project.id)
  const scope = JSON.stringify([project?.workspace_id, member?.role, member?.ownerId, member?.members.map(m => m.userId).sort()])
  if (expectedScope !== undefined && expectedScope !== scope) stale()
  return { live, memberships, projects, scope, shared: !!member }
}

export async function previewExistingMove(task: Task, due: string, zone: string) {
  const next = captureDue(due, zone)
  if (!next?.time || (task.deadline && next.date > task.deadline) || task.start === 'someday' ||
      (task.start && due < `${task.start}T${task.start_time || '00:00'}`) ||
      (task.due?.time && dueToInstant(task.due, zone) === dueToInstant(next, zone))) stale()
  const { live, projects, memberships, scope, shared } = await check(task)
  const workflow = buildWorkflowPreview([{ kind: 'reschedule', targetRefs: ['t1'], due }], new Map([['t1', live.id]]),
    new Map([[live.id, live]]), projects, [], memberships, zone)
  if (!workflow || workflow.items.length !== 1) stale()
  return { task: live, zone, scope, shared, workflow }
}

export async function applyExistingMove(plan: Awaited<ReturnType<typeof previewExistingMove>>) {
  await getDeviceId()
  let publish!: (undo: () => Promise<boolean>) => void
  const receipt = await db.transaction('rw', [...mutationTables(), db.memberships, db.workspaces], async () => {
    await check(plan.task, plan.scope)
    let id = ''
    const count = await executeCalendarWorkflow(plan.workflow, plan.zone, { onRecorded: (key, commit) => { id = key; publish = commit } })
    const changed = await db.tasks.get(plan.task.id)
    if (!id || count !== 1 || !changed) stale()
    return { task: changed, scope: plan.scope, id }
  })
  publish(() => undoExistingMove(receipt))
  return receipt
}

export async function undoExistingMove(receipt: Awaited<ReturnType<typeof applyExistingMove>>) {
  await getDeviceId()
  return db.transaction('rw', [...mutationTables(), db.memberships, db.workspaces], async () => {
    await check(receipt.task, receipt.scope)
    return rollbackCalendarWorkflow(receipt.id)
  })
}

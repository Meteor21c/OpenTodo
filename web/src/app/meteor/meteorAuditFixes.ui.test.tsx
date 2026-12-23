// @vitest-environment happy-dom
// Comprehensive regression suite covering every non-visual-UI finding from the
// 2026-12-23 global audit report (P0-1..P0-4 and P1-1..P1-10).
import 'fake-indexeddb/auto'
import { act } from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db, setMeta, useDatabase } from '../../lib/db'
import { setDemo } from '../../lib/demo'
import { occurrenceId } from '../../lib/ids'
import { resetModuleState } from '../../lib/moduleState'
import { createProject, createTask, resetDeviceId, updateTask } from '../../lib/ops'
import * as remindersMod from '../../lib/reminders'
import { addReminder } from '../../lib/reminders'
import { setCurrentUserId } from '../../lib/sharing'
import { DEFAULT_METEOR_PREFS } from '../../lib/meteorPrefs'
import { CURRENT_WORKSPACE_KEY, readWorkspaceState, storeWorkspaces } from '../../lib/workspaces'
import type { Membership, Task } from '../../lib/types'
import { render, waitFor } from '../../ui/test-utils'
import {
  applyLocalDraftPatch,
  buildTaskDetailDraft,
  commitTaskDetailDraft,
  consumeDetailDraftHandoff,
  createDraftSession,
  rebaseDraftSession,
  resolveDraftConflict,
  stashDetailDraftHandoff,
  validateTaskDetailDraft,
} from './meteorTaskDraft'
import {
  WorkflowTargetChangedError,
  buildGroupedCalendarSelection,
  executeCalendarWorkflow,
  formatProjectScopeLabel,
  planCalendarAgentRequest,
  rollbackCalendarWorkflow,
  type PlanCalendarAgentOptions,
} from '../../lib/meteorCalendarAgent'
import { computeReschedulePreview, effectiveRescheduleDate, recomputeReschedulePreview, serializeScheduleLink } from '../../lib/meteorLinks'
import { applyCapturePlan, DestinationChanged } from '../../lib/meteorCapture'
import { analyzeDraftBatch } from '../../lib/meteorMatch'
import { schedule } from '../../lib/meteorAgenda'
import { extractLocalChineseRecurrence, parseCnNumber, rangeProjectionCap } from '../../lib/meteorRecurrence'
import { parseCapture } from '../../meteor/parse'
import { readDeviceNotifHealth, readStoredPushIncludeContent } from '../../lib/meteorReminders'
import { clearPhotoVault, photoVaultKey, readPhotoVault, writePhotoVaultPhotos, writePhotoVaultText } from './meteorPhotoVault'
import { hasDirtyMeteorWork, markMeteorWorkDirty } from './dirtyGuard'
import BatchRecurrenceBar from './BatchRecurrenceBar'
import ReminderHealthCard from './ReminderHealthCard'
import MeteorTaskDetail from './MeteorTaskDetail'

const ZONE = 'Asia/Shanghai'
let dbSeq = 0

function makeMembership(projectId: string, role: Membership['role'] = 'editor', extraMembers = 1): Membership {
  const members = [
    { userId: 'u-me', email: 'me@example.com', name: '我', role },
    ...Array.from({ length: extraMembers }, (_, i) => ({
      userId: `u-peer-${i + 1}`,
      email: `peer${i + 1}@example.com`,
      name: `同事${i + 1}`,
      role: 'owner' as const,
    })),
  ]
  return {
    projectId,
    role,
    ownerId: 'u-peer-1',
    members,
  }
}

function makeTaskRow(overrides: Partial<Task> & { id: string; title: string }): Task {
  return {
    description: '',
    project_id: null,
    section_id: null,
    parent_id: null,
    position: 0,
    priority: 4,
    due: null,
    start_date: null,
    deadline: null,
    recurrence: null,
    series_id: null,
    occurrence_date: null,
    skipped: false,
    habit: false,
    habit_goal: null,
    habit_period: null,
    habit_graduated_at: null,
    estimate_minutes: null,
    location: null,
    location_id: null,
    billing_rate_cents: null,
    billing_currency: null,
    labels: [],
    assignee_id: null,
    waiting_for: null,
    schedule_link: null,
    custom_fields: null,
    completed_at: null,
    created_at: 1000,
    deleted_at: null,
    _clock: {},
    ...overrides,
  } as Task
}

function baseAgentOpts(overrides: Partial<PlanCalendarAgentOptions>): PlanCalendarAgentOptions {
  return {
    text: '',
    useAI: false,
    zone: ZONE,
    selectedDays: [],
    selectedTasks: [],
    allTasks: [],
    projects: [],
    labels: [],
    places: [],
    memberships: new Map(),
    visibleFrom: '2026-12-01',
    visibleTo: '2026-12-31',
    autoLocation: false,
    locationContext: { savedPlaces: [], recentCities: [], frequentArea: '' },
    ...overrides,
  }
}

beforeEach(async () => {
  setDemo(null)
  resetModuleState()
  resetDeviceId()
  useDatabase(`audit-fix-${++dbSeq}`)
  await db.open()
  setCurrentUserId('u-me')
  await setMeta('device', 'dev-a')
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('P0-1: Concurrent detail save, merge, conflict resolution & unloaded-reminders guard', () => {
  it('merges Tab B due/reminder/completion edits when Tab A only edits description (and reverse order)', async () => {
    const taskId = await createTask({
      title: '论文讨论',
      due: { date: '2026-12-23', time: '17:00', tz: ZONE },
    })
    const initialTask = (await db.tasks.get(taskId))!
    const initialRems = await db.reminders.where('task_id').equals(taskId).toArray()

    const liveDraftA = buildTaskDetailDraft(initialTask, initialRems, DEFAULT_METEOR_PREFS, ZONE)
    const sessionA = createDraftSession(taskId, liveDraftA, true)
    const editedA = applyLocalDraftPatch(sessionA, { description: '补充实验结论' })

    await updateTask(taskId, {
      due: { date: '2026-12-24', time: '17:00', tz: ZONE },
      completed_at: 1_798_000_000_000,
    })
    const tabBRemId = await addReminder(taskId, {
      kind: 'absolute',
      fire_at: Date.parse('2026-12-24T08:30:00Z'),
      urgent: true,
    })

    const liveBeforeCommit = (await db.tasks.get(taskId))!
    const liveRemsBeforeCommit = await db.reminders.where('task_id').equals(taskId).toArray()
    const toggleSpy = vi.fn()
    await commitTaskDetailDraft({
      task: liveBeforeCommit,
      reminderRows: liveRemsBeforeCommit,
      draft: editedA.draft,
      baseline: editedA.baseline,
      dirtyFields: editedA.dirtyFields,
      remindersLoaded: true,
      prefs: DEFAULT_METEOR_PREFS,
      zone: ZONE,
      projects: [],
      toggleComplete: toggleSpy,
    })

    const finalTask = (await db.tasks.get(taskId))!
    const finalRems = (await db.reminders.where('task_id').equals(taskId).toArray()).filter((r) => !r.deleted_at)
    expect(toggleSpy).not.toHaveBeenCalled()
    expect(finalTask.description).toBe('补充实验结论')
    expect(finalTask.due?.date).toBe('2026-12-24')
    expect(finalTask.due?.time).toBe('17:00')
    expect(finalTask.completed_at).toBe(1_798_000_000_000)
    expect(finalRems.map((r) => r.id)).toContain(tabBRemId)

    // Reverse order: Tab B opens before Tab A's note edit and only changes due -> note survives!
    const liveDraftB = buildTaskDetailDraft(finalTask, finalRems, DEFAULT_METEOR_PREFS, ZONE)
    const sessionB = createDraftSession(taskId, liveDraftB, true)
    const editedB = applyLocalDraftPatch(sessionB, { due: { date: '2026-12-25', time: '18:00', tz: ZONE } })
    await updateTask(taskId, { description: '更新后的结论' })
    const live2 = (await db.tasks.get(taskId))!
    await commitTaskDetailDraft({
      task: live2,
      reminderRows: finalRems,
      draft: editedB.draft,
      baseline: editedB.baseline,
      dirtyFields: editedB.dirtyFields,
      remindersLoaded: true,
      prefs: DEFAULT_METEOR_PREFS,
      zone: ZONE,
      projects: [],
      toggleComplete: vi.fn(),
    })
    const finalTask2 = (await db.tasks.get(taskId))!
    expect(finalTask2.description).toBe('更新后的结论')
    expect(finalTask2.due?.date).toBe('2026-12-25')
  })

  it('detects same-field conflict and lets user adopt latest remote value or keep local edit', async () => {
    const taskId = await createTask({
      title: '周报评审',
      due: { date: '2026-12-23', time: '17:00', tz: ZONE },
    })
    const t0 = (await db.tasks.get(taskId))!
    const s0 = createDraftSession(taskId, buildTaskDetailDraft(t0, [], DEFAULT_METEOR_PREFS, ZONE), true)
    const sLocal = applyLocalDraftPatch(s0, { due: { date: '2026-12-26', time: '10:00', tz: ZONE } })

    const tRemote = { ...t0, due: { date: '2026-12-24', time: '17:00', tz: ZONE } }
    const rebased = rebaseDraftSession(sLocal, buildTaskDetailDraft(tRemote, [], DEFAULT_METEOR_PREFS, ZONE), true, ZONE)
    expect(rebased.conflicts).toHaveLength(1)
    expect(rebased.conflicts[0].field).toBe('due')
    expect(rebased.conflicts[0].remoteSummary).toContain('12 月 24 日')

    const adopted = resolveDraftConflict(rebased, 'due', 'remote')
    expect(adopted.conflicts).toHaveLength(0)
    expect(adopted.draft.due?.date).toBe('2026-12-24')

    const kept = resolveDraftConflict(rebased, 'due', 'local')
    expect(kept.conflicts).toHaveLength(0)
    expect(kept.draft.due?.date).toBe('2026-12-26')
    expect(kept.dirtyFields).toContain('due')
  })

  it('never writes or deletes reminders when remindersLoaded is false', async () => {
    const taskId = await createTask({ title: '保持提醒', due: { date: '2026-12-23', time: '10:00', tz: ZONE } })
    const remId = await addReminder(taskId, { kind: 'absolute', fire_at: Date.parse('2026-12-23T01:30:00Z') })
    const task = (await db.tasks.get(taskId))!
    const draft = buildTaskDetailDraft(task, [], DEFAULT_METEOR_PREFS, ZONE)
    await commitTaskDetailDraft({
      task,
      reminderRows: [],
      draft: { ...draft, title: '改个标题' },
      baseline: draft,
      dirtyFields: ['title', 'reminders'],
      remindersLoaded: false,
      prefs: DEFAULT_METEOR_PREFS,
      zone: ZONE,
      projects: [],
      toggleComplete: vi.fn(),
    })
    const liveRems = (await db.reminders.where('task_id').equals(taskId).toArray()).filter((r) => !r.deleted_at)
    expect(liveRems.map((r) => r.id)).toEqual([remId])
  })

  it('renders conflict banner inside MeteorTaskDetail when another device updates a field being edited', async () => {
    const taskId = await createTask({ title: '同步冲突弹窗', due: { date: '2026-12-23', time: '17:00', tz: ZONE } })
    const initial = (await db.tasks.get(taskId))!
    const r = await render(
      <MeteorTaskDetail
        taskId={taskId}
        initial={initial}
        userId="u-me"
        projects={[]}
        labelMap={new Map()}
        variant="drawer"
        onClose={vi.fn()}
        onOpen={vi.fn()}
        onToggleComplete={vi.fn()}
      />,
    )
    try {
      await waitFor(() => !!document.querySelector<HTMLTextAreaElement>('textarea[aria-label="备注"]'))
      const noteEl = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="备注"]')!
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
        setter.call(noteEl, '本端修改的备注')
        noteEl.dispatchEvent(new Event('input', { bubbles: true }))
        noteEl.dispatchEvent(new Event('change', { bubbles: true }))
      })
      await updateTask(taskId, { description: '另一端写入的新备注' })
      await waitFor(() => !!document.querySelector('[data-testid="meteor-task-conflict-banner"]'))
      expect(document.querySelector('[data-testid="meteor-task-conflict-banner"]')?.textContent).toContain('另一端已将「备注」改为')
    } finally {
      await r.unmount()
    }
  })
})

describe('P0-2: Calendar Agent same-name project lock across workspaces & 3-level subtree rollback', () => {
  it('locks the personal project ID so a same-name shared project in another workspace gets zero writes', async () => {
    const personalProjId = await createProject({ name: '展览' })
    const sharedProjId = await createProject({ name: '展览' })
    await db.projects.update(sharedProjId, { workspace_id: 'ws-team' })
    const mShared = makeMembership(sharedProjId, 'editor', 1)
    const memberships = new Map<string, Membership>([[sharedProjId, mShared]])
    await db.memberships.put(mShared)

    const tId = await createTask({ title: '布展清单', due: { date: '2026-12-24' } })
    const tasks = await db.tasks.toArray()
    const visiblePersonalOnly = [(await db.projects.get(personalProjId))!]

    const result = await planCalendarAgentRequest(baseAgentOpts({
      text: '把选中的移到展览',
      selectedDays: ['2026-12-24'],
      selectedTasks: tasks,
      allTasks: tasks,
      projects: visiblePersonalOnly,
      memberships,
    }))
    expect(result.mode).toBe('workflow')
    if (result.mode !== 'workflow') return
    expect(result.workflow.operations[0].projectId).toBe(personalProjId)
    expect(result.workflow.operations[0].targetShared).toBe(false)

    const count = await executeCalendarWorkflow(result.workflow, ZONE)
    expect(count).toBe(1)
    expect((await db.tasks.get(tId))?.project_id).toBe(personalProjId)
    expect(await db.tasks.where('project_id').equals(sharedProjId).count()).toBe(0)

    const allProjs = await db.projects.toArray()
    const labelShared = formatProjectScopeLabel(
      allProjs.find((p) => p.id === sharedProjId)!,
      memberships,
      new Map([['ws-team', '设计团队']]),
    )
    expect(labelShared).toContain('设计团队 / 展览')
    expect(labelShared).toContain('2 人可见')
  })

  it('refuses ambiguous same-name writable projects in the same visible pool and detects permission drift at execution', async () => {
    const p1 = await createProject({ name: '展览' })
    const p2 = await createProject({ name: '展览' })
    await db.projects.update(p2, { workspace_id: 'ws-team' })
    const m2 = makeMembership(p2, 'editor', 1)
    const memberships = new Map<string, Membership>([[p2, m2]])
    await db.memberships.put(m2)
    const tId = await createTask({ title: '核对展签', due: { date: '2026-12-24' } })
    const tasks = await db.tasks.toArray()
    const allProjects = await db.projects.toArray()

    const ambiguous = await planCalendarAgentRequest(baseAgentOpts({
      text: '把选中的移到展览',
      selectedDays: ['2026-12-24'],
      selectedTasks: tasks,
      allTasks: tasks,
      projects: allProjects,
      memberships,
    }))
    expect(ambiguous.mode).toBe('answer')

    const lockedPlan = await planCalendarAgentRequest(baseAgentOpts({
      text: '把选中的移到展览',
      selectedDays: ['2026-12-24'],
      selectedTasks: tasks,
      allTasks: tasks,
      projects: [allProjects.find((p) => p.id === p2)!],
      memberships,
    }))
    expect(lockedPlan.mode).toBe('workflow')
    if (lockedPlan.mode !== 'workflow') return
    await db.memberships.put(makeMembership(p2, 'viewer', 1))
    await expect(executeCalendarWorkflow(lockedPlan.workflow, ZONE)).rejects.toBeInstanceOf(WorkflowTargetChangedError)
    expect((await db.tasks.get(tId))?.project_id).toBeNull()
    expect(p1).toBeTruthy()
  })

  it('rolls back a 3-level parent -> child -> grandchild cross-scope move completely with zero target leftovers', async () => {
    const sharedProjId = await createProject({ name: '星光展览' })
    await db.projects.update(sharedProjId, { workspace_id: 'ws-team' })
    const mShared = makeMembership(sharedProjId, 'editor', 1)
    const memberships = new Map<string, Membership>([[sharedProjId, mShared]])
    await db.memberships.put(mShared)

    const rootId = await createTask({ title: '一级母任务', due: { date: '2026-12-24' } })
    const childId = await createTask({ title: '二级子任务', parent_id: rootId })
    const grandId = await createTask({ title: '三级孙任务', parent_id: childId })

    const tasks = await db.tasks.toArray()
    const projects = [(await db.projects.get(sharedProjId))!]

    const planned = await planCalendarAgentRequest(baseAgentOpts({
      text: '移入星光展览',
      selectedDays: ['2026-12-24'],
      selectedTasks: [(await db.tasks.get(rootId))!],
      allTasks: tasks,
      projects,
      memberships,
    }))
    expect(planned.mode).toBe('workflow')
    if (planned.mode !== 'workflow') return
    await executeCalendarWorkflow(planned.workflow, ZONE)
    expect(await db.tasks.where('project_id').equals(sharedProjId).filter((t) => !t.deleted_at).count()).toBeGreaterThanOrEqual(3)

    const ok = await rollbackCalendarWorkflow()
    expect(ok).toBe(true)
    const liveInTarget = await db.tasks.where('project_id').equals(sharedProjId).filter((t) => !t.deleted_at).toArray()
    expect(liveInTarget).toHaveLength(0)

    const rootAfter = await db.tasks.get(rootId)
    const childAfter = await db.tasks.get(childId)
    const grandAfter = await db.tasks.get(grandId)
    expect(rootAfter?.deleted_at).toBeNull()
    expect(rootAfter?.project_id).toBeNull()
    expect(childAfter?.deleted_at).toBeNull()
    expect(childAfter?.parent_id).toBe(rootId)
    expect(grandAfter?.deleted_at).toBeNull()
    expect(grandAfter?.parent_id).toBe(childId)
  })
})

describe('P0-3: only_device preserved across cross-device edits & guarded in push-sw.js', () => {
  it('preserves original only_device=dev-a when Device B only toggles normal -> urgent', async () => {
    const taskId = await createTask({ title: '仅Mac提醒', due: { date: '2026-12-24', time: '09:00', tz: ZONE } })
    const remId = await addReminder(taskId, {
      kind: 'absolute',
      fire_at: Date.parse('2026-12-24T00:45:00Z'),
      urgent: false,
      only_device: 'dev-a',
    })
    await setMeta('device', 'dev-b')
    resetDeviceId()

    const task = (await db.tasks.get(taskId))!
    const liveRems = await db.reminders.where('task_id').equals(taskId).toArray()
    const sessionB = createDraftSession(taskId, buildTaskDetailDraft(task, liveRems, DEFAULT_METEOR_PREFS, ZONE), true)
    expect(sessionB.draft.reminders[0].onlyDevice).toBe('dev-a')
    const editedB = applyLocalDraftPatch(sessionB, {
      reminders: sessionB.draft.reminders.map((r) => ({ ...r, urgent: true })),
    })
    await commitTaskDetailDraft({
      task,
      reminderRows: liveRems,
      draft: editedB.draft,
      baseline: editedB.baseline,
      dirtyFields: editedB.dirtyFields,
      remindersLoaded: true,
      prefs: DEFAULT_METEOR_PREFS,
      zone: ZONE,
      projects: [],
      toggleComplete: vi.fn(),
    })

    const saved = (await db.reminders.where('task_id').equals(taskId).toArray()).filter((r) => !r.deleted_at)
    expect(saved).toHaveLength(1)
    expect(saved[0].id).toBe(remId)
    expect(saved[0].urgent).toBe(true)
    expect(saved[0].only_device).toBe('dev-a')
  })

  it('checks onlyDevice / only_device against local deviceId in web/src/push-sw.js', () => {
    const swSource = readFileSync(resolve(__dirname, '../../push-sw.js'), 'utf8')
    expect(swSource).toContain("meta.get('device')")
    expect(swSource).toContain('onlyDevice')
    expect(swSource).toContain('only_device')
  })
})

describe('P0-4: Calendar Agent batch set_reminder preserves deadline/other-device & rolls back on mid-batch error', () => {
  it('shows actual existing reminders in preview and preserves deadline + other-device reminders in default mode', async () => {
    const taskId = await createTask({
      title: '高数课',
      due: { date: '2026-12-24', time: '10:00', tz: ZONE },
      deadline: '2026-12-24',
      recurrence: 'every thursday',
    })
    const dlRemId = await addReminder(taskId, { kind: 'deadline', offset_minutes: -60 })
    const devBRemId = await addReminder(taskId, { kind: 'relative', offset_minutes: -30, only_device: 'dev-other' })
    const normalRemId = await addReminder(taskId, { kind: 'relative', offset_minutes: -10 })

    const tasks = await db.tasks.toArray()
    const planned = await planCalendarAgentRequest(baseAgentOpts({
      text: '提前15分钟提醒',
      selectedDays: ['2026-12-24'],
      selectedTasks: tasks,
      allTasks: tasks,
    }))
    expect(planned.mode).toBe('workflow')
    if (planned.mode !== 'workflow') return
    expect(planned.workflow.items[0].beforeText).not.toBe('原提醒设置')
    expect(planned.workflow.items[0].beforeText).toContain('截止')

    await executeCalendarWorkflow(planned.workflow, ZONE)
    const after = (await db.reminders.where('task_id').equals(taskId).toArray()).filter((r) => !r.deleted_at)
    expect(after.map((r) => r.id)).toContain(dlRemId)
    expect(after.map((r) => r.id)).toContain(devBRemId)
    expect(after.map((r) => r.id)).not.toContain(normalRemId)
    expect(after.some((r) => r.offset_minutes === -15)).toBe(true)
  })

  it('leaves original reminders intact across all tasks when addReminder fails mid-batch', async () => {
    const t1 = await createTask({ title: '课1', due: { date: '2026-12-24', time: '09:00', tz: ZONE } })
    const t2 = await createTask({ title: '课2', due: { date: '2026-12-24', time: '14:00', tz: ZONE } })
    await addReminder(t1, { kind: 'relative', offset_minutes: -10 })
    const orig2 = await addReminder(t2, { kind: 'relative', offset_minutes: -20 })

    const tasks = await db.tasks.toArray()
    const planned = await planCalendarAgentRequest(baseAgentOpts({
      text: '提前15分钟提醒',
      selectedDays: ['2026-12-24'],
      selectedTasks: tasks,
      allTasks: tasks,
    }))
    expect(planned.mode).toBe('workflow')
    if (planned.mode !== 'workflow') return

    const realAdd = remindersMod.addReminder
    let calls = 0
    vi.spyOn(remindersMod, 'addReminder').mockImplementation(async (...args) => {
      calls++
      if (calls === 2) throw new Error('Simulated reminder write failure')
      return realAdd(...args)
    })

    await expect(executeCalendarWorkflow(planned.workflow, ZONE)).rejects.toThrow('Simulated reminder write failure')

    const live1 = (await db.reminders.where('task_id').equals(t1).toArray()).filter((r) => !r.deleted_at)
    const live2 = (await db.reminders.where('task_id').equals(t2).toArray()).filter((r) => !r.deleted_at)
    expect(live1.some((r) => r.offset_minutes === -10)).toBe(true)
    expect(live2.some((r) => r.id === orig2 || r.offset_minutes === -20)).toBe(true)
  })
})

describe('P1-1: Collaboration shared project save succeeds with raw workspace scopeKey and still rejects workspace switch', () => {
  it('saves a capture draft targeting a shared project when scopeKey matches live workspace state', async () => {
    await storeWorkspaces([
      { id: 'ws-default', name: '个人', icon: '', color: '', default: true, role: 'owner', ownerId: 'u-me', members: [], groups: [] },
      { id: 'ws-other', name: '另一团队', icon: '', color: '', default: false, role: 'member', ownerId: 'u-peer-1', members: [], groups: [] },
    ])
    const sharedProjId = await createProject({ name: '星光展览' })
    const mShared = makeMembership(sharedProjId, 'editor', 1)
    await db.memberships.put(mShared)
    const state = await readWorkspaceState()
    const rawScopeKey = JSON.stringify(['u-me', state.current, !!state.all])

    const analyzed = analyzeDraftBatch(
      [{ title: '确认展板尺寸', notes: '', project: '', projectId: sharedProjId, shared: true, due: '2026-12-24', reminderMinutes: null, urgent: false }],
      {
        rawText: '确认展板尺寸',
        tasks: [],
        memberships: new Map([[sharedProjId, mShared]]),
        labelNames: new Map(),
        zone: ZONE,
        weekendDefault: 'ask',
        writeScope: { kind: 'collab' },
      },
    )

    const outcome = await applyCapturePlan(analyzed, rawScopeKey, undefined, { kind: 'collab' })
    expect(outcome.created).toBe(1)
    const saved = await db.tasks.where('project_id').equals(sharedProjId).toArray()
    expect(saved).toHaveLength(1)
    expect(saved[0].title).toBe('确认展板尺寸')

    // Switching workspace before commit still raises DestinationChanged!
    await setMeta(CURRENT_WORKSPACE_KEY, 'ws-other')
    await expect(applyCapturePlan(analyzed, rawScopeKey, undefined, { kind: 'collab' }))
      .rejects.toBeInstanceOf(DestinationChanged)
  })
})

describe('P1-2: Detail drawer -> wide handoff & ReleaseNotice dirty-work guard', () => {
  it('preserves unsaved notes via handoff and flags dirty work cleanly', () => {
    const task = makeTaskRow({ id: 't-handoff', title: '展开测试', description: '旧备注' })
    const s0 = createDraftSession('t-handoff', buildTaskDetailDraft(task, [], DEFAULT_METEOR_PREFS, ZONE), true)
    const sDirty = applyLocalDraftPatch(s0, { description: '未保存的新备注' })
    stashDetailDraftHandoff(sDirty)
    const consumed = consumeDetailDraftHandoff('t-handoff')
    expect(consumed?.draft.description).toBe('未保存的新备注')
    expect(consumeDetailDraftHandoff('t-handoff')).toBeNull()

    expect(hasDirtyMeteorWork()).toBe(false)
    markMeteorWorkDirty('detail:t-handoff', true)
    expect(hasDirtyMeteorWork()).toBe(true)
    markMeteorWorkDirty('detail:t-handoff', false)
    expect(hasDirtyMeteorWork()).toBe(false)
  })
})

describe('P1-3: ReminderHealthCard never reports green when Notification is missing and preserves privacy on failed push', () => {
  it('shows warning instead of ready when window.Notification is undefined (WebKit)', async () => {
    const origNotif = (globalThis as { Notification?: unknown }).Notification
    Object.defineProperty(globalThis, 'Notification', { value: undefined, configurable: true, writable: true })
    try {
      const health = await readDeviceNotifHealth(false)
      expect(health).toBe('unsupported')

      const r = await render(<ReminderHealthCard userId="u-me" variant="hub" />)
      try {
        await waitFor(() => !!document.querySelector('[data-testid="meteor-reminder-health-hub"]'))
        const card = document.querySelector('[data-testid="meteor-reminder-health-hub"]')!
        expect(card.className).toContain('is-warn')
        expect(card.className).not.toContain('is-ready')
        expect(card.textContent).not.toContain('已开启')
      } finally {
        await r.unmount()
      }
    } finally {
      Object.defineProperty(globalThis, 'Notification', { value: origNotif, configurable: true, writable: true })
    }
  })

  it('reports local-only when Notification is granted without push subscription and preserves saved includeContent=false', async () => {
    await setMeta('push:includeContent', false)
    const origNotif = (globalThis as { Notification?: unknown }).Notification
    Object.defineProperty(globalThis, 'Notification', {
      value: { permission: 'granted', requestPermission: vi.fn().mockResolvedValue('granted') },
      configurable: true,
      writable: true,
    })
    try {
      const health = await readDeviceNotifHealth(false)
      expect(health).toBe('local-only')
      expect(await readStoredPushIncludeContent()).toBe(false)
      expect(await db.meta.get('push:enabled')).toBeUndefined()
    } finally {
      Object.defineProperty(globalThis, 'Notification', { value: origNotif, configurable: true, writable: true })
    }
  })
})

describe('P1-4: Cascading reschedule "保留周六" updates preview, downstream dates, deadlines & DB save', () => {
  it('switches 2026-12-25 +1 day back to 2026-12-26, cascades grandchild + deadline warning, and saves 2026-12-26', async () => {
    const anchorId = await createTask({ title: '主节点', due: { date: '2026-12-24' } })
    const childId = await createTask({ title: '后置事项1', due: { date: '2026-12-25' } })
    await updateTask(childId, { schedule_link: serializeScheduleLink({ anchor: anchorId, offset: 1 }) })
    const grandId = await createTask({ title: '后置事项2', due: { date: '2026-12-27' }, deadline: '2026-12-27' })
    await updateTask(grandId, { schedule_link: serializeScheduleLink({ anchor: childId, offset: 2 }) })

    const tasks = await db.tasks.toArray()
    const anchor = tasks.find((t) => t.id === anchorId)!
    const preview = computeReschedulePreview({
      anchor,
      newDue: { date: '2026-12-25' },
      tasks,
      memberships: new Map(),
      zone: ZONE,
      weekendDefault: 'prev',
    })
    const childRowBefore = preview.rows.find((r) => r.taskId === childId)!
    const grandRowBefore = preview.rows.find((r) => r.taskId === grandId)!
    expect(childRowBefore.rawDate).toBe('2026-12-26')
    expect(effectiveRescheduleDate(childRowBefore)).toBe('2026-12-25')
    expect(grandRowBefore.warning).toBeUndefined()

    const recomputed = recomputeReschedulePreview(preview, (row) =>
      row.taskId === childId ? { shiftWeekendEarly: false } : undefined,
    )
    const childRowAfter = recomputed.rows.find((r) => r.taskId === childId)!
    const grandRowAfter = recomputed.rows.find((r) => r.taskId === grandId)!
    expect(effectiveRescheduleDate(childRowAfter)).toBe('2026-12-26')
    expect(childRowAfter.newDate).toBe('2026-12-26')
    expect(grandRowAfter.rawDate).toBe('2026-12-28')
    expect(grandRowAfter.newDate).toBe('2026-12-28')
    expect(grandRowAfter.warning).toContain('晚于截止日期 2026-12-27')

    const state = await readWorkspaceState()
    const scopeKey = JSON.stringify(['u-me', state.current, !!state.all])
    const analyzed = analyzeDraftBatch(
      [{ title: '主节点', notes: '', project: '', due: '2026-12-25', reminderMinutes: null, urgent: false }],
      { rawText: '主节点改到12月25日', tasks, memberships: new Map(), labelNames: new Map(), zone: ZONE, weekendDefault: 'prev' },
    )
    const updateItem = {
      ...analyzed[0],
      action: 'update' as const,
      matchedTaskId: anchorId,
      reschedulePreview: recomputed,
    }
    await applyCapturePlan([updateItem], scopeKey)
    expect((await db.tasks.get(childId))?.due?.date).toBe('2026-12-26')
  })
})

describe('P1-5: BatchRecurrenceBar preserves even-week-only first class date when clicking 启用 8 周', () => {
  it('updates until without shifting even-week due from 2027-01-11 to 2027-01-18', async () => {
    let revised: Array<{ due: string; recurrence?: string }> = []
    const tasks = [{
      title: '算法实践',
      notes: '',
      project: '学习',
      due: '2027-01-11T08:00',
      recurrence: 'every 2 weeks on monday',
      weekParity: 'even' as const,
      reminderMinutes: 15,
      urgent: false,
    }]
    const r = await render(<BatchRecurrenceBar tasks={tasks} busy={false} onRevise={(next) => { revised = next }} />)
    try {
      const btn8 = document.querySelector<HTMLButtonElement>('[data-batch-weeks="8"]')!
      expect(btn8).toBeTruthy()
      await act(async () => { btn8.click() })
      expect(revised).toHaveLength(1)
      expect(revised[0].due).toBe('2027-01-11T08:00')
      expect(revised[0].recurrence).toContain('until 2027-02-28')
    } finally {
      await r.unmount()
    }
  })
})

describe('P1-6: Offline Chinese recurrence parser protects clock digits and lands on valid weekday', () => {
  it('parses 每周三 14:00 上课 and 每周一 09:00 组会 accurately on Wed morning 2026-12-23', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-23T01:00:00Z'))

    const wed = await parseCapture({
      text: '每周三 14:00 上课',
      useAI: false,
      autoClassify: false,
      projects: [],
      defaultMinutes: 15,
      defaultUrgent: false,
      zone: ZONE,
    })
    expect(wed.tasks).toHaveLength(1)
    expect(wed.tasks[0].title).toBe('上课')
    expect(wed.tasks[0].due).toBe('2026-12-23T14:00')
    expect(wed.tasks[0].recurrence).toBe('every wednesday')

    const mon = await parseCapture({
      text: '每周一 09:00 组会',
      useAI: false,
      autoClassify: false,
      projects: [],
      defaultMinutes: 15,
      defaultUrgent: false,
      zone: ZONE,
    })
    expect(mon.tasks).toHaveLength(1)
    expect(mon.tasks[0].title).toBe('组会')
    expect(mon.tasks[0].due).toBe('2026-12-28T09:00')
    expect(mon.tasks[0].recurrence).toBe('every monday')

    const ext = extractLocalChineseRecurrence('每周三 14:00 上课', '2026-12-23')
    expect(ext?.recurrence).toBe('every wednesday')
    expect(ext?.stripped).toContain('14:00')
  })
})

describe('P1-7: Cross-year 35-day projection consistency, skipped exceptions & same-day due+deadline dedup', () => {
  it('projects daily task all the way to 2027-01-31 across 2026-12-28..2027-01-31 in agenda and Calendar Agent', () => {
    expect(rangeProjectionCap('2026-12-28', '2027-01-31')).toBeGreaterThanOrEqual(35)
    const series = makeTaskRow({
      id: 'daily-1',
      title: '每日打卡',
      due: { date: '2026-12-28', time: '08:00', tz: ZONE },
      recurrence: 'every day',
    })
    const skippedJan5 = makeTaskRow({
      id: occurrenceId('daily-1', '2027-01-05'),
      title: '每日打卡',
      series_id: 'daily-1',
      occurrence_date: '2027-01-05',
      due: { date: '2027-01-05', time: '08:00', tz: ZONE },
      completed_at: 2000,
      skipped: true,
    })
    const sameDayDueAndDeadline = makeTaskRow({
      id: 'both-1',
      title: '同日截止事项',
      due: { date: '2027-01-10', time: '15:00', tz: ZONE },
      deadline: '2027-01-10',
    })
    const all = [series, skippedJan5, sameDayDueAndDeadline]

    const jan31Agenda = schedule(all, '2027-01-31', '2026-12-28', ZONE, false)
    expect(jan31Agenda.open.some((r) => r.task.id === 'daily-1')).toBe(true)
    expect(jan31Agenda.marked.has('2027-01-31')).toBe(true)

    const jan5Agenda = schedule(all, '2027-01-05', '2026-12-28', ZONE, false)
    expect(jan5Agenda.open.some((r) => r.task.id === 'daily-1' || r.task.id === skippedJan5.id)).toBe(false)

    const jan10Agenda = schedule(all, '2027-01-10', '2026-12-28', ZONE, false)
    expect(jan10Agenda.open.filter((r) => r.task.id === 'both-1')).toHaveLength(1)

    const grouped = buildGroupedCalendarSelection(
      { selectedDays: ['2027-01-05', '2027-01-31'], selectedTaskIds: [], boxMode: 'day', multiSelectMode: false, visibleFrom: '2026-12-28', visibleTo: '2027-01-31' },
      all,
      ZONE,
    )
    expect(grouped.groups.find((g) => g.date === '2027-01-31')?.tasks.some((t) => t.id === 'daily-1')).toBe(true)
    expect(grouped.groups.find((g) => g.date === '2027-01-05')?.tasks.some((t) => t.id === 'daily-1')).toBeFalsy()
  })
})

describe('P1-8: Repeating task extra reminders edit relative lead accurately & reject post-due times', () => {
  it('saves edited 2nd relative reminder (09:05 = 55 min lead) and rejects post-due 10:30 instead of clamping to 0', async () => {
    const taskId = await createTask({
      title: '每日例会',
      due: { date: '2026-12-24', time: '10:00', tz: ZONE },
      recurrence: 'every day',
    })
    const r1 = await addReminder(taskId, { kind: 'relative', offset_minutes: -30 })
    const r2 = await addReminder(taskId, { kind: 'relative', offset_minutes: -15 })
    const task = (await db.tasks.get(taskId))!
    const liveRems = await db.reminders.where('task_id').equals(taskId).toArray()

    const session = createDraftSession(taskId, buildTaskDetailDraft(task, liveRems, DEFAULT_METEOR_PREFS, ZONE), true)
    const updatedRems = session.draft.reminders.map((r) =>
      r.existingId === r2 ? { ...r, kind: 'relative' as const, offsetMinutes: 55, civil: '2026-12-24T09:05' } : r,
    )
    expect(validateTaskDetailDraft({ ...session.draft, reminders: updatedRems }, ZONE)).toBe('')
    await commitTaskDetailDraft({
      task,
      reminderRows: liveRems,
      draft: { ...session.draft, reminders: updatedRems },
      baseline: session.baseline,
      dirtyFields: ['reminders'],
      remindersLoaded: true,
      prefs: DEFAULT_METEOR_PREFS,
      zone: ZONE,
      projects: [],
      toggleComplete: vi.fn(),
    })
    const savedRems = (await db.reminders.where('task_id').equals(taskId).toArray()).filter((r) => !r.deleted_at)
    expect(savedRems.find((r) => r.id === r1)?.offset_minutes).toBe(-30)
    expect(savedRems.find((r) => r.id === r2)?.offset_minutes).toBe(-55)

    const invalidRems = [
      ...updatedRems,
      { key: 'draft-bad', kind: 'relative' as const, offsetMinutes: -30, civil: '2026-12-24T10:30', urgent: false, scope: 'sync' as const, onlyDevice: '' },
    ]
    const err = validateTaskDetailDraft({ ...session.draft, reminders: invalidRems }, ZONE)
    expect(err).toContain('晚于开始时间')
  })
})

describe('P1-9: Photo + text draft vault survives roundtrip to settings and clears on reset', () => {
  it('preserves text, photos, and imagesUnsupported state scoped by [userId, scopeKey, source]', () => {
    const k1 = photoVaultKey('u-me', 'personal', 'capture')
    const k2 = photoVaultKey('u-other', 'personal', 'capture')
    writePhotoVaultPhotos(
      k1,
      [{ id: 'p1', mediaType: 'image/jpeg', data: 'abc', preview: 'blob:p1', width: 800, height: 600, bytes: 1024 }],
      true,
    )
    writePhotoVaultText(k1, '按图片录入本学期课表')

    const hit = readPhotoVault(k1)
    expect(hit?.text).toBe('按图片录入本学期课表')
    expect(hit?.photos).toHaveLength(1)
    expect(hit?.imagesUnsupported).toBe(true)
    expect(readPhotoVault(k2)).toBeNull()

    clearPhotoVault(k1)
    expect(readPhotoVault(k1)).toBeNull()
  })
})

describe('P1-10: Calendar Agent offline Chinese numbers, cancel-limit vs clear, daily rule & projected Q&A', () => {
  it('parses 十六周 / 十五分钟, 取消重复限制, 改成每天, and answers Q&A with selected projected date', async () => {
    expect(parseCnNumber('十六')).toBe(16)
    expect(parseCnNumber('十五')).toBe(15)
    expect(parseCnNumber('一百二十')).toBe(120)

    const course = makeTaskRow({
      id: 'course-1',
      title: '高等数学',
      due: { date: '2026-12-28', time: '08:00', tz: ZONE },
      recurrence: 'every monday until 2027-02-28',
    })
    const optsBase = baseAgentOpts({
      selectedDays: ['2027-01-11'],
      selectedTasks: [course],
      allTasks: [course],
      visibleFrom: '2026-12-28',
      visibleTo: '2027-01-31',
    })

    const p16 = await planCalendarAgentRequest({ ...optsBase, text: '改成启用十六周' })
    expect(p16.mode).toBe('workflow')
    if (p16.mode === 'workflow') {
      expect(p16.workflow.operations[0].kind).toBe('set_recurrence')
      expect(p16.workflow.operations[0].recurrence).toContain('until 2027-04-18')
    }

    const pRem15 = await planCalendarAgentRequest({ ...optsBase, text: '提前十五分钟提醒' })
    expect(pRem15.mode).toBe('workflow')
    if (pRem15.mode === 'workflow') {
      expect(pRem15.workflow.operations[0].kind).toBe('set_reminder')
      expect(pRem15.workflow.operations[0].reminderMinutes).toBe(15)
    }

    const pForever = await planCalendarAgentRequest({ ...optsBase, text: '取消重复限制' })
    expect(pForever.mode).toBe('workflow')
    if (pForever.mode === 'workflow') {
      expect(pForever.workflow.operations[0].kind).toBe('set_recurrence')
      expect(pForever.workflow.operations[0].clearRecurrence).toBeFalsy()
      expect(pForever.workflow.operations[0].recurrence).toBe('every monday')
    }

    const pDaily = await planCalendarAgentRequest({ ...optsBase, text: '改成每天' })
    expect(pDaily.mode).toBe('workflow')
    if (pDaily.mode === 'workflow') {
      expect(pDaily.workflow.operations[0].kind).toBe('set_recurrence')
      expect(pDaily.workflow.operations[0].recurrence).toBe('every day')
    }

    const qa = await planCalendarAgentRequest({ ...optsBase, text: '这天要准备什么' })
    expect(qa.mode).toBe('answer')
    if (qa.mode === 'answer') {
      expect(qa.reply).toContain('2027-01-11')
    }
  })
})

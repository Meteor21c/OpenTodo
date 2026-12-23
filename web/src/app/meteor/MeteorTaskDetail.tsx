// Redesigned Meteor Task Detail drawer (Option A floating right-side sheet
// on desktop) and full-width/phone Meteor card page (`/task/<id>`), with
// buffered draft editing and an explicit top-right "保存" button so edits never
// mutate live storage by accident before confirmation
// (meteor-task-detail-and-subpages, meteor-mobile-polish-and-buffered-detail).
import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { useWorkspaceIdOfTask } from '../../lib/allWorkspaces'
import { composing } from '../../lib/composeKey'
import { viewerZone } from '../../lib/dates'
import { formatMinutes, parseDuration } from '../../lib/duration'
import { messageOf } from '../../lib/errorText'
import { FeatureScopeProvider } from '../../lib/features'
import { t } from '../../lib/i18n'
import { createLabel } from '../../lib/labels'
import { useLabels, useLoadedReminderRows } from '../../lib/localData'
import { categoryColor } from '../../lib/meteorAgenda'
import { useMeteorPrefs } from '../../lib/meteorPrefs'
import { MOVE_TO_WAITLIST_LABEL, requestConfirmDelete } from '../../lib/meteorTaskActions'
import type { EditPlan } from '../../lib/nlp/edit'
import { PRIORITY_RING } from '../../lib/priority'
import { visibleProjects } from '../../lib/projects'
import { isReusable } from '../../lib/reusable'
import { isSample } from '../../lib/sampleTasks'
import { assigneeOptions, canEditTask, memberName, roleOf } from '../../lib/sharing'
import { keysOf } from '../../lib/shortcuts'
import { duplicateTask } from '../../lib/templates'
import type { Label, Priority, Project, Task } from '../../lib/types'
import { useAction } from '../../lib/useAction'
import {
  ComboboxPanel,
  DESKTOP_HEADER_QUERY,
  Dialog,
  ErrorText,
  focusInto,
  hueFor,
  Icon,
  IconButton,
  Menu,
  MenuItem,
  MenuSeparator,
  overlayDepth,
  PageBody,
  PageHeader,
  playExit,
  Tooltip,
  useMediaQuery,
} from '../../ui'
import { act } from '../actionError'
import { showBulkToast } from '../bulk/toastStore'
import { startFocusOn } from '../focus/startFocus'
import { LabelChip } from '../LabelPicker'
import { LinkedRefs, Markdown } from '../Markdown'
import { closePanel, panelTaskId, setPanelCovering } from '../panel'
import { PersonAvatar } from '../PersonAvatar'
import { ProjectMark } from '../ProjectMark'
import { navigate } from '../router'
import { SampleNotice } from '../SampleNotice'
import { useShortcutScope } from '../shortcuts'
import { requestAttach } from '../task-detail/attachRequest'
import { AttachmentsRow } from '../task-detail/AttachmentsRow'
import { useFollowing, useOccurrenceView } from '../task-detail/occurrenceView'
import { Subtasks } from '../task-detail/Subtasks'
import { showTaskDialog } from '../task-detail/taskDialogs'
import { TaskRelations } from '../task-detail/TaskHead'
import type { TaskPageNav } from '../task-detail/taskPageProps'
import { TaskTimeline } from '../task-detail/TaskTimeline'
import { usePropertiesModel } from '../task-detail/usePropertiesModel'
import { useTaskDetail, type TaskDetailModel } from '../task-detail/useTaskDetail'
import { TitleField } from '../TitleField'
import { markMeteorWorkDirty } from './dirtyGuard'
import { meteorStyle, useLook } from './Elements'
import { taskDetailCopy } from './meteorTaskDetailCopy'
import {
  applyLocalDraftPatch,
  areTaskDetailDraftsEqual,
  buildTaskDetailDraft,
  commitTaskDetailDraft,
  consumeDetailDraftHandoff,
  createDraftSession,
  rebaseDraftSession,
  resolveDraftConflict,
  stashDetailDraftHandoff,
  validateTaskDetailDraft,
  type DetailDraftSession,
  type DraftFieldConflict,
  type DraftFieldKey,
  type TaskDetailDraft,
} from './meteorTaskDraft'
import MeteorTaskLocationCard from './MeteorTaskLocationCard'
import MeteorTaskReminderCard from './MeteorTaskReminderCard'
import MeteorTaskScheduleCard from './MeteorTaskScheduleCard'

export interface MeteorTaskDetailProps {
  taskId: string
  initial?: Task
  userId?: string
  readOnly?: boolean
  projects: Project[]
  labelMap: Map<string, Label>
  variant: 'drawer' | 'page'
  entering?: boolean
  nav?: TaskPageNav
  onClose?: () => void
  onDismiss?: () => void
  onOpen?: (id: string) => void
  onToggleComplete?: (task: Task) => void
}

const UNASSIGNED_KEY = '__unassigned'

interface AssigneeChoice {
  id: string
  name: string
  email: string
}

function DraftLabelDialog({
  selected,
  onToggle,
  onClose,
}: {
  selected: readonly string[]
  onToggle: (labelId: string, forceAdd?: boolean) => void
  onClose: () => void
}) {
  const labels = useLabels()
  const { error, run } = useAction({ describe: messageOf, concurrent: true })
  return (
    <Dialog title={taskDetailCopy.labelPopoverTitle} size="sm" onClose={onClose}>
      <div>
        <ComboboxPanel<Label>
          label={t('Label')}
          placeholder={t('Type to find or create a label…')}
          source={labels}
          getKey={(l) => l.id}
          getLabel={(l) => l.name}
          multiple
          selected={selected}
          rankContext="label"
          emptyText={t('No labels yet. Type a name and press Enter.')}
          renderLeading={(l) => (
            <span aria-hidden="true" className="h-2 w-2 rounded-full bg-hue-solid" data-hue={hueFor(l.color)} />
          )}
          onPick={(l) => onToggle(l.id)}
          onCreate={(name) =>
            run(async () => {
              const newId = await createLabel({ name })
              onToggle(newId, true)
            })
          }
          onClose={onClose}
        />
        {error && <ErrorText className="mt-1">{error}</ErrorText>}
      </div>
    </Dialog>
  )
}

function DraftAssigneeDialog({
  projectId,
  assigneeId,
  userId,
  memberships,
  onSelect,
  onClose,
}: {
  projectId: string | null
  assigneeId: string | null
  userId: string
  memberships: NonNullable<TaskDetailModel['memberships']>
  onSelect: (nextId: string | null) => void
  onClose: () => void
}) {
  const people = useMemo<AssigneeChoice[]>(
    () => [
      { id: UNASSIGNED_KEY, name: taskDetailCopy.unassignedLabel, email: '' },
      ...assigneeOptions(projectId, memberships, { id: userId, name: taskDetailCopy.youLabel, email: '' }).map((p) => ({
        id: p.userId,
        name: p.userId === userId ? taskDetailCopy.youLabel : p.name || p.email,
        email: p.userId === userId ? '' : p.kind === 'agent' ? t('Agent') : p.email,
      })),
    ],
    [projectId, memberships, userId],
  )

  return (
    <Dialog title={taskDetailCopy.assignDialogTitle} size="sm" onClose={onClose}>
      <ComboboxPanel<AssigneeChoice>
        label={taskDetailCopy.assignDialogTitle}
        placeholder={t('Assign to…')}
        source={people}
        getKey={(p) => p.id}
        getLabel={(p) => p.name}
        getSecondary={(p) => p.email || undefined}
        pinned={[UNASSIGNED_KEY, userId]}
        selected={[assigneeId ?? UNASSIGNED_KEY]}
        rankContext={`assignee:${projectId ?? 'personal'}`}
        emptyText={t('No member matches.')}
        renderLeading={(p) =>
          p.id === UNASSIGNED_KEY ? (
            <span className="flex h-6 w-6 items-center justify-center text-faint">
              <Icon name="circle" />
            </span>
          ) : (
            <PersonAvatar id={p.id} name={p.name} size="sm" />
          )
        }
        onPick={(p) => {
          onSelect(p.id === UNASSIGNED_KEY ? null : p.id)
          onClose()
        }}
        onClose={onClose}
      />
    </Dialog>
  )
}

function MeteorTaskActionsMenu({
  m,
  draft,
  onMoveToWaitlistDraft,
  readOnly,
  isPage,
  onOpen,
  onExpandWide,
}: {
  m: TaskDetailModel
  draft: TaskDetailDraft
  onMoveToWaitlistDraft: () => void
  readOnly: boolean
  isPage: boolean
  onOpen?: (id: string) => void
  onExpandWide?: () => void
}) {
  const { task } = m
  if (!task) return null
  const done = draft.completed
  const shared = !!(draft.projectId && m.memberships?.has(draft.projectId))

  return (
    <Menu
      kind="menu"
      label={taskDetailCopy.actionsMenuAria}
      trigger={<Icon name="ellipsis" size="md" />}
      triggerClassName="mt-td-head-icon"
      width="sm:w-56"
    >
      {!isPage && onExpandWide && (
        <MenuItem label={taskDetailCopy.expandWideLabel} icon="external-link" onSelect={onExpandWide} />
      )}
      {!readOnly && !done && !task.deleted_at && (
        <MenuItem
          label={taskDetailCopy.actionStartFocus}
          icon="clock"
          onSelect={() => act(startFocusOn(task.id))}
        />
      )}
      {!readOnly && (
        <MenuItem
          label={taskDetailCopy.actionDuplicate}
          icon="copy"
          onSelect={() =>
            void duplicateTask(task.id).then((newId) => {
              showBulkToast(taskDetailCopy.duplicatedToast, null)
              onOpen?.(newId)
            })
          }
        />
      )}
      <MenuItem label={taskDetailCopy.actionCopyLink} icon="link" onSelect={m.copyLink} />
      <MenuItem
        label={taskDetailCopy.actionHistory}
        icon="history"
        onSelect={() => requestAnimationFrame(() => showTaskDialog(task.id, 'history'))}
      />
      {!readOnly && !done && !task.deleted_at && !!draft.due && (
        <MenuItem
          label={MOVE_TO_WAITLIST_LABEL}
          icon="inbox"
          onSelect={onMoveToWaitlistDraft}
        />
      )}
      {!readOnly && (
        <>
          <MenuSeparator />
          <MenuItem
            label={taskDetailCopy.actionDelete}
            icon="trash-2"
            danger
            onSelect={() =>
              requestConfirmDelete({ id: task.id, title: task.title, shared, onConfirm: m.remove })
            }
          />
        </>
      )}
    </Menu>
  )
}

function titlePlanPatch(plan: EditPlan, draftLabels: readonly string[], labelList: readonly Label[]): Partial<TaskDetailDraft> {
  const nextPatch: Partial<TaskDetailDraft> = {}
  if (typeof plan.patch.title === 'string' && plan.patch.title.trim()) nextPatch.title = plan.patch.title.trim()
  if (plan.patch.due !== undefined) nextPatch.due = plan.patch.due
  if (plan.patch.deadline !== undefined) nextPatch.deadline = plan.patch.deadline ?? null
  if (plan.patch.priority !== undefined) nextPatch.priority = plan.patch.priority
  if (plan.patch.recurrence !== undefined) nextPatch.recurrence = plan.patch.recurrence
  if (plan.patch.estimate_minutes !== undefined) nextPatch.estimateMinutes = plan.patch.estimate_minutes
  if (plan.patch.project_id !== undefined) nextPatch.projectId = plan.patch.project_id
  if (plan.labels.length > 0) {
    const merged = [...draftLabels]
    for (const name of plan.labels) {
      const found = labelList.find((l) => l.name.toLowerCase() === name.toLowerCase())
      if (found && !merged.includes(found.id)) merged.push(found.id)
    }
    nextPatch.labels = merged
  }
  return nextPatch
}

function MeteorHeroCard({
  m,
  task,
  draft,
  patchDraft,
  userId,
  readOnly,
  locked,
  projects,
  labelMap,
  onOpen,
}: {
  m: TaskDetailModel
  task: Task
  draft: TaskDetailDraft
  patchDraft: (patch: Partial<TaskDetailDraft>) => void
  userId?: string
  readOnly: boolean
  locked: boolean
  projects: Project[]
  labelMap: Map<string, Label>
  onOpen?: (id: string) => void
}) {
  const [showLabels, setShowLabels] = useState(false)
  const [showAssign, setShowAssign] = useState(false)
  const notesRef = useRef<HTMLTextAreaElement>(null)
  const done = draft.completed

  const taskLabels = useMemo(
    () => draft.labels.map((id) => labelMap.get(id)).filter((l): l is Label => !!l),
    [draft.labels, labelMap],
  )
  const currentProject = draft.projectId ? projects.find((p) => p.id === draft.projectId) : undefined
  const memberships = m.memberships
  const isShared = !!(draft.projectId && memberships?.has(draft.projectId))
  const accent = categoryColor(taskLabels[0]?.name || currentProject?.name || '')

  const writableProjects = useMemo(() => {
    if (!memberships) return []
    return visibleProjects(projects).filter(
      (p) => (!isReusable(p) && canEditTask({ project_id: p.id }, memberships)) || p.id === draft.projectId,
    )
  }, [projects, memberships, draft.projectId])

  const assigneeText = !draft.assigneeId
    ? taskDetailCopy.unassignedLabel
    : draft.assigneeId === userId
      ? taskDetailCopy.youLabel
      : (memberships ? memberName(draft.assigneeId, memberships) : null) ?? taskDetailCopy.formerMemberLabel

  useLayoutEffect(() => {
    const el = notesRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.max(44, Math.min(260, el.scrollHeight))}px`
  }, [draft.description])

  function handleProjectChange(nextId: string) {
    const targetId = nextId || null
    if (targetId === draft.projectId || locked) return
    const nextIsShared = !!(targetId && memberships?.has(targetId))
    patchDraft({
      projectId: targetId,
      ...(nextIsShared ? {} : { assigneeId: null, urgentPush: false }),
    })
  }

  function toggleDraftLabel(labelId: string, forceAdd = false) {
    if (readOnly) return
    const exists = draft.labels.includes(labelId)
    if (exists && !forceAdd) {
      patchDraft({ labels: draft.labels.filter((id) => id !== labelId) })
    } else if (!exists) {
      patchDraft({ labels: [...draft.labels, labelId] })
    }
  }

  function applyTitlePlanToDraft(plan: EditPlan) {
    if (locked) return
    const nextPatch = titlePlanPatch(plan, draft.labels, m.labelList)
    if (Object.keys(nextPatch).length > 0) patchDraft(nextPatch)
  }

  return (
    <section
      className="mt-td-card is-hero"
      style={{ '--category': accent } as React.CSSProperties}
      data-testid="meteor-task-hero-card"
    >
      <div className="mt-td-title-row">
        <TitleField
          multiline
          title={task.title}
          due={draft.due}
          value={draft.title}
          onChange={(next) => patchDraft({ title: next })}
          onCommit={applyTitlePlanToDraft}
          projects={projects}
          labels={m.labelList}
          readOnly={readOnly}
          fieldRef={m.titleField}
          className={`mt-td-title-input ${done ? 'is-done' : ''}`}
          ariaLabel={taskDetailCopy.untitledPlaceholder}
          placeholder={taskDetailCopy.untitledPlaceholder}
          dataAttrs={{ 'data-task-title': true }}
        />

        <button
          type="button"
          aria-label={taskDetailCopy.completeAria(done)}
          aria-pressed={done}
          disabled={locked}
          data-panel-complete=""
          data-meteor-check-right=""
          className={'mt-td-complete' + (done ? ' is-done' : '')}
          onClick={() => patchDraft({ completed: !done })}
        >
          <span className={`mt-td-complete-ring ${done ? '' : PRIORITY_RING[draft.priority] ?? ''}`}>
            {done && <Icon name="check" size={13} />}
          </span>
        </button>
      </div>

      {m.copied && <p role="status" className="text-meta text-accent">{taskDetailCopy.linkCopied}</p>}
      <TaskRelations m={m} onOpen={onOpen} readOnly={readOnly} />

      <div className="mt-td-meta-row">
        <div className="mt-rem-proj">
          {currentProject ? <ProjectMark project={currentProject} size="xs" /> : <Icon name="folder" size={13} />}
          <select
            disabled={locked}
            aria-label={taskDetailCopy.projectSelectAria}
            value={draft.projectId ?? ''}
            onChange={(e) => handleProjectChange(e.target.value)}
          >
            <option value="">{taskDetailCopy.noProjectOption}</option>
            {writableProjects.map((p) => (
              <option key={p.id} value={p.id}>
                {memberships?.has(p.id) ? taskDetailCopy.sharedPrefix : ''}
                {p.name}
              </option>
            ))}
          </select>
        </div>

        {isShared && userId && (
          <button
            type="button"
            disabled={readOnly}
            className="mt-td-pill-btn"
            data-testid="meteor-detail-assignee-btn"
            onClick={() => setShowAssign(true)}
          >
            <Icon name="user-check" size={13} />
            <span>{taskDetailCopy.assigneeBtnPrefix}{assigneeText}</span>
          </button>
        )}

        {taskLabels.map((lbl) => (
          <LabelChip
            key={lbl.id}
            label={lbl}
            onRemove={!readOnly ? () => toggleDraftLabel(lbl.id) : undefined}
          />
        ))}

        {!readOnly && (
          <button
            type="button"
            className="mt-td-pill-btn"
            data-testid="meteor-detail-add-label-btn"
            onClick={() => setShowLabels(true)}
          >
            <Icon name="tag" size={12} />
            <span>+{taskDetailCopy.addLabelBtn}</span>
          </button>
        )}
      </div>

      <div className="mt-td-notes" data-task-notes-block="">
        {locked ? (
          <div className="notes-host">
            <div className="notes-editor">
              {draft.description ? (
                <Markdown source={draft.description} />
              ) : (
                <p className="text-faint">{taskDetailCopy.notesPlaceholder}</p>
              )}
            </div>
          </div>
        ) : (
          <textarea
            ref={notesRef}
            rows={2}
            value={draft.description}
            placeholder={taskDetailCopy.notesPlaceholder}
            aria-label={taskDetailCopy.notesHeading}
            data-testid="meteor-task-notes-input"
            className="mt-td-notes-input"
            onChange={(e) => patchDraft({ description: e.target.value })}
          />
        )}
        <LinkedRefs kind="task" id={task.id} />
      </div>

      {showLabels && (
        <DraftLabelDialog
          selected={draft.labels}
          onToggle={toggleDraftLabel}
          onClose={() => setShowLabels(false)}
        />
      )}
      {showAssign && userId && memberships && (
        <DraftAssigneeDialog
          projectId={draft.projectId}
          assigneeId={draft.assigneeId}
          userId={userId}
          memberships={memberships}
          onSelect={(nextAssignee) => patchDraft({ assigneeId: nextAssignee })}
          onClose={() => setShowAssign(false)}
        />
      )}
    </section>
  )
}

function MeteorMoreOptionsCard({
  task,
  draft,
  patchDraft,
  userId,
  readOnly,
  projects,
  labelMap,
  parent,
  childCount,
  onOpen,
}: {
  task: Task
  draft: TaskDetailDraft
  patchDraft: (patch: Partial<TaskDetailDraft>) => void
  userId?: string
  readOnly: boolean
  projects: Project[]
  labelMap: Map<string, Label>
  parent?: Task
  childCount: number
  onOpen?: (id: string) => void
}) {
  const pm = usePropertiesModel({ task, userId, readOnly, projects, labelMap, parent, childCount, onOpen })
  const hasActiveValues =
    draft.priority < 4 || draft.estimateMinutes != null || draft.blockedBy.length > 0
  const [expanded, setExpanded] = useState(hasActiveValues)
  const [showBlockerDialog, setShowBlockerDialog] = useState(false)
  const [estInput, setEstInput] = useState(() =>
    draft.estimateMinutes ? formatMinutes(draft.estimateMinutes) : '',
  )
  const [estError, setEstError] = useState<string | null>(null)

  useEffect(() => {
    setEstInput(draft.estimateMinutes ? formatMinutes(draft.estimateMinutes) : '')
    setEstError(null)
  }, [draft.estimateMinutes])

  const draftBlockers = useMemo(() => {
    const byId = new Map<string, Task>()
    for (const item of pm.blockerItems) byId.set(item.id, item)
    for (const item of pm.blockers) byId.set(item.id, item)
    return draft.blockedBy.map((id) => byId.get(id)).filter((t): t is Task => !!t)
  }, [draft.blockedBy, pm.blockerItems, pm.blockers])

  function applyEstimateMinutes(minutes: number | null) {
    setEstError(null)
    patchDraft({ estimateMinutes: minutes })
    setEstInput(minutes ? formatMinutes(minutes) : '')
  }

  function handleEstimateTextChange(raw: string) {
    setEstInput(raw)
    const trimmed = raw.trim()
    if (!trimmed) {
      setEstError(null)
      patchDraft({ estimateMinutes: null })
      return
    }
    const parsed = parseDuration(trimmed)
    if (parsed !== null) {
      setEstError(null)
      patchDraft({ estimateMinutes: parsed })
    }
  }

  function validateEstimateOnBlur() {
    const trimmed = estInput.trim()
    if (!trimmed) return
    const parsed = parseDuration(trimmed)
    if (parsed === null) {
      setEstError(taskDetailCopy.estimateInvalidError)
    } else {
      setEstError(null)
      setEstInput(formatMinutes(parsed))
    }
  }

  function toggleDraftBlocker(blockerId: string) {
    if (readOnly) return
    const exists = draft.blockedBy.includes(blockerId)
    patchDraft({
      blockedBy: exists
        ? draft.blockedBy.filter((id) => id !== blockerId)
        : [...draft.blockedBy, blockerId],
    })
  }

  if (readOnly && !hasActiveValues) return null

  return (
    <section className="mt-td-card" data-testid="meteor-task-more-card">
      <button
        type="button"
        className="mt-td-collapse-head"
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
      >
        <span className="mt-td-card-title">
          <Icon name="sliders-horizontal" size={15} />
          <strong>{taskDetailCopy.moreOptionsTitle}</strong>
        </span>
        <span className="mt-td-collapse-meta">
          <span>{taskDetailCopy.moreOptionsSummary}</span>
          <Icon name="chevron-down" size={15} className={expanded ? 'rotate-180 transition-transform' : 'transition-transform'} />
        </span>
      </button>

      {expanded && (
        <div className="mt-td-stack pt-2">
          <div className="mt-td-field-row">
            <span className="mt-td-field-label">
              <Icon name="flag" size={13} />
              {taskDetailCopy.priorityLabel}
            </span>
            <div className="mt-chip-row" role="group" aria-label={taskDetailCopy.priorityLabel}>
              {taskDetailCopy.priorityChoices.map((item) => (
                <button
                  key={item.p}
                  type="button"
                  disabled={readOnly}
                  aria-pressed={draft.priority === item.p}
                  className="mt-chip"
                  onClick={() => patchDraft({ priority: item.p as Priority })}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-td-field-row">
            <span className="mt-td-field-label">
              <Icon name="clock" size={13} />
              {taskDetailCopy.estimateLabel}
            </span>
            <div className="mt-chip-row">
              {taskDetailCopy.estimatePresets.map((preset) => (
                <button
                  key={preset.minutes}
                  type="button"
                  disabled={readOnly}
                  aria-pressed={draft.estimateMinutes === preset.minutes}
                  className="mt-chip"
                  onClick={() => applyEstimateMinutes(preset.minutes)}
                >
                  {preset.label}
                </button>
              ))}
              {draft.estimateMinutes != null && !readOnly && (
                <button type="button" className="mt-chip" onClick={() => applyEstimateMinutes(null)}>
                  {taskDetailCopy.clearEstimateBtn}
                </button>
              )}
            </div>
          </div>

          {!readOnly && (
            <div className="space-y-1">
              <input
                className="ui-input w-full tabular-nums"
                aria-label={taskDetailCopy.estimateLabel}
                placeholder={taskDetailCopy.estimateInputPlaceholder}
                value={estInput}
                onChange={(e) => handleEstimateTextChange(e.target.value)}
                onBlur={validateEstimateOnBlur}
                onKeyDown={(e) => {
                  if (composing(e)) return
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    validateEstimateOnBlur()
                  }
                }}
              />
              {estError && <ErrorText>{estError}</ErrorText>}
            </div>
          )}

          <div className="mt-td-field-row">
            <span className="mt-td-field-label">
              <Icon name="lock" size={13} />
              {taskDetailCopy.blockerLabel}
            </span>
            <div className="mt-chip-row">
              {draftBlockers.map((blk) => (
                <span key={blk.id} className="mt-wait-tag">
                  <button type="button" className="hover:underline" onClick={() => onOpen?.(blk.id)}>
                    {blk.title}
                  </button>
                  {!readOnly && (
                    <button type="button" aria-label={blk.title} onClick={() => toggleDraftBlocker(blk.id)}>
                      <Icon name="x" size={11} />
                    </button>
                  )}
                </span>
              ))}
              {!readOnly && (
                <button type="button" className="mt-chip" onClick={() => setShowBlockerDialog(true)}>
                  <Icon name="plus" size={12} />
                  {taskDetailCopy.addBlockerBtn}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {showBlockerDialog && (
        <Dialog title={taskDetailCopy.blockerDialogTitle} size="sm" onClose={() => setShowBlockerDialog(false)}>
          <div className="space-y-2">
            <ComboboxPanel<Task>
              label={taskDetailCopy.blockerLabel}
              placeholder={taskDetailCopy.blockerPlaceholder}
              source={pm.blockerItems}
              getKey={(tk) => tk.id}
              getLabel={(tk) => tk.title || taskDetailCopy.pageTitleFallback}
              getPath={(tk) => [pm.projectName(tk)]}
              multiple
              selected={draft.blockedBy}
              rankContext="task.blocked-by"
              emptyText={taskDetailCopy.blockerEmpty}
              onPick={(tk) => toggleDraftBlocker(tk.id)}
              onClose={() => setShowBlockerDialog(false)}
            />
            {pm.blockError && <ErrorText>{pm.blockError}</ErrorText>}
          </div>
        </Dialog>
      )}
    </section>
  )
}

function MeteorTaskDetailCards({
  m,
  task,
  draft,
  patchDraft,
  userId,
  viewer,
  readOnly,
  locked,
  projects,
  labelMap,
  rootRef,
  openTask,
}: {
  m: TaskDetailModel
  task: Task
  draft: TaskDetailDraft
  patchDraft: (patch: Partial<TaskDetailDraft>) => void
  userId?: string
  viewer: boolean
  readOnly: boolean
  locked: boolean
  projects: Project[]
  labelMap: Map<string, Label>
  rootRef: React.RefObject<HTMLDivElement | null>
  openTask: (id: string) => void
}) {
  return (
    <div className="mt-td-cards">
      {viewer && <p role="note" className="mt-td-readonly">{taskDetailCopy.readOnlyBanner}</p>}
      {isSample(task) && !readOnly && <SampleNotice />}

      <MeteorHeroCard
        m={m}
        task={task}
        draft={draft}
        patchDraft={patchDraft}
        userId={userId}
        readOnly={readOnly}
        locked={locked}
        projects={projects}
        labelMap={labelMap}
        onOpen={openTask}
      />

      <MeteorTaskScheduleCard
        due={draft.due}
        waitGroup={draft.waitGroup}
        recurrence={draft.recurrence}
        deadline={draft.deadline}
        completed={draft.completed}
        onChange={patchDraft}
        readOnly={locked}
      />
      <MeteorTaskReminderCard
        task={task}
        due={draft.due}
        recurrence={draft.recurrence}
        projectId={draft.projectId}
        reminders={draft.reminders}
        urgentPush={draft.urgentPush}
        onChangeReminders={(reminders) => patchDraft({ reminders })}
        onChangeUrgentPush={(urgentPush) => patchDraft({ urgentPush })}
        userId={userId}
        readOnly={locked}
      />
      <MeteorTaskLocationCard
        task={task}
        dueDate={draft.due?.date}
        value={draft.location}
        onChange={(location) => patchDraft({ location })}
        readOnly={locked}
      />

      <section className="mt-td-card" data-testid="meteor-task-subtasks-card" aria-label={taskDetailCopy.subtasksAndFilesTitle}>
        <div className="mt-td-card-head">
          <span className="mt-td-card-title">
            <Icon name="list-checks" size={15} />
            <strong>{taskDetailCopy.subtasksAndFilesTitle}</strong>
          </span>
          {!locked && (
            <div className="mt-td-head-end">
              <button type="button" className="mt-td-pill-btn" onClick={() => requestAttach(task.id)}>
                <Icon name="paperclip" size={12} />
                {taskDetailCopy.attachFileBtn}
              </button>
              <button type="button" className="mt-td-pill-btn" onClick={() => requestAttach(task.id, 'link')}>
                <Icon name="link" size={12} />
                {taskDetailCopy.attachLinkBtn}
              </button>
            </div>
          )}
        </div>
        <Subtasks
          task={task}
          items={m.children}
          progress={m.progress}
          readOnly={locked}
          onToggle={m.toggle}
          onOpen={openTask}
        />
        <div className="mt-2">
          <AttachmentsRow
            taskId={task.id}
            userId={userId}
            role={roleOf(task.project_id, m.memberships ?? new Map())}
            dropTarget={rootRef}
          />
        </div>
      </section>

      <MeteorMoreOptionsCard
        task={task}
        draft={draft}
        patchDraft={patchDraft}
        userId={userId}
        readOnly={locked}
        projects={projects}
        labelMap={labelMap}
        parent={m.parent ?? undefined}
        childCount={m.children.length}
        onOpen={openTask}
      />

      <section className="mt-td-card mt-td-comments" data-testid="meteor-task-comments-card">
        <TaskTimeline task={task} userId={userId} readOnly={readOnly} onOpen={openTask} />
      </section>
    </div>
  )
}

export default function MeteorTaskDetail(props: MeteorTaskDetailProps) {
  return (
    <FeatureScopeProvider value={useWorkspaceIdOfTask(props.taskId)}>
      <MeteorTaskDetailInner {...props} />
    </FeatureScopeProvider>
  )
}

function MeteorTaskDrawerShell({
  rootRef,
  taskId,
  theme,
  entering,
  saveButton,
  actionsMenu,
  onExpandWide,
  onClose,
  onKeyDownCapture,
  children,
}: {
  rootRef: React.RefObject<HTMLDivElement | null>
  taskId: string
  theme: ReturnType<typeof useLook>
  entering: boolean
  saveButton: React.ReactNode
  actionsMenu: React.ReactNode
  onExpandWide: () => void
  onClose: () => void
  onKeyDownCapture: (e: ReactKeyboardEvent<HTMLElement>) => void
  children: React.ReactNode
}) {
  return (
    <aside
      ref={rootRef}
      aria-label={taskDetailCopy.drawerAria}
      data-detail-for={taskId}
      data-detail-variant="panel"
      data-testid="meteor-task-detail-drawer"
      data-meteor-mode={theme.mode}
      style={meteorStyle(theme)}
      className={`meteor-ui mt-td-drawer ${entering ? 'panel-enter' : ''}`}
      onKeyDownCapture={onKeyDownCapture}
    >
      <header className="mt-td-drawer-head" data-panel-header="">
        <span className="mt-td-drawer-brand">
          <span className="mt-orb" aria-hidden="true"><b /><b /><b /><i /></span>
          <strong>{taskDetailCopy.pageTitleFallback}</strong>
        </span>
        <div className="mt-td-drawer-tools">
          {saveButton}
          <Tooltip label={taskDetailCopy.expandWideAria}>
            <button
              type="button"
              className="mt-td-head-icon"
              aria-label={taskDetailCopy.expandWideAria}
              data-testid="meteor-task-expand-wide"
              onClick={onExpandWide}
            >
              <Icon name="external-link" size={15} />
            </button>
          </Tooltip>
          {actionsMenu}
          <button
            type="button"
            className="mt-td-head-icon"
            aria-label={taskDetailCopy.closeAria}
            data-overlay-close=""
            onClick={onClose}
          >
            <Icon name="x" size={16} />
          </button>
        </div>
      </header>
      <div className="mt-td-drawer-scroll" data-panel-body="">
        {children}
      </div>
    </aside>
  )
}

function MeteorTaskPageShell({
  rootRef,
  taskId,
  theme,
  desktop,
  nav,
  saveButton,
  actionsMenu,
  onClose,
  onKeyDownCapture,
  children,
}: {
  rootRef: React.RefObject<HTMLDivElement | null>
  taskId: string
  theme: ReturnType<typeof useLook>
  desktop: boolean
  nav?: TaskPageNav
  saveButton: React.ReactNode
  actionsMenu: React.ReactNode
  onClose: () => void
  onKeyDownCapture: (e: ReactKeyboardEvent<HTMLElement>) => void
  children: React.ReactNode
}) {
  const stepper = nav?.position && (
    <>
      <span className="px-1 text-meta tabular-nums text-muted" data-task-position="">
        {nav.position.index + 1} / {nav.position.total}
      </span>
      <IconButton
        icon="arrow-up"
        size="sm"
        label={taskDetailCopy.prevTaskAria}
        shortcut={keysOf('task.prev')}
        disabled={!nav.hasPrev}
        onClick={() => nav.onStep(-1)}
        data-task-prev=""
      />
      <IconButton
        icon="arrow-down"
        size="sm"
        label={taskDetailCopy.nextTaskAria}
        shortcut={keysOf('task.next')}
        disabled={!nav.hasNext}
        onClick={() => nav.onStep(1)}
        data-task-next=""
      />
    </>
  )

  return (
    <PageBody
      ref={rootRef}
      width="list"
      data-task-page={taskId}
      data-detail-for={taskId}
      data-detail-variant="page"
      data-testid="meteor-task-detail-page"
      data-meteor-mode={theme.mode}
      style={meteorStyle(theme)}
      className="meteor-ui mt-td-page"
      onKeyDownCapture={onKeyDownCapture}
    >
      <PageHeader
        title={taskDetailCopy.pageTitleFallback}
        back={{
          label: nav?.backLabel ? `${taskDetailCopy.backFallback}${nav.backLabel}` : taskDetailCopy.backFallback,
          onClick: onClose,
        }}
        barActions
        menu={<Suspense fallback={null}>{actionsMenu}</Suspense>}
        actions={
          <>
            {stepper}
            {saveButton}
            {desktop && (
              <IconButton
                icon="x"
                size="sm"
                label={taskDetailCopy.closeAria}
                shortcut="Esc"
                onClick={onClose}
                data-task-close=""
              />
            )}
          </>
        }
      />
      {children}
    </PageBody>
  )
}

const EMPTY_REMINDERS: readonly import('../../lib/types').Reminder[] = []

function DetailConflictBanner({
  conflicts,
  onResolve,
}: {
  conflicts: readonly DraftFieldConflict[]
  onResolve: (field: DraftFieldKey, choice: 'remote' | 'local') => void
}) {
  if (!conflicts.length) return null
  return (
    <section className="mt-td-card is-conflict" role="alert" data-testid="meteor-task-conflict-banner">
      <strong>{taskDetailCopy.conflictTitle}</strong>
      <p className="text-meta text-muted">{taskDetailCopy.conflictHint}</p>
      <div className="space-y-2 mt-2">
        {conflicts.map((c) => (
          <div key={c.field} className="flex flex-wrap items-center justify-between gap-2" data-conflict-field={c.field}>
            <span className="text-body">{taskDetailCopy.conflictItemLine(c.label, c.remoteSummary)}</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                className="mt-chip"
                data-conflict-use-remote={c.field}
                onClick={() => onResolve(c.field, 'remote')}
              >
                {taskDetailCopy.conflictUseRemoteBtn}
              </button>
              <button
                type="button"
                className="mt-chip is-primary"
                data-conflict-keep-mine={c.field}
                onClick={() => onResolve(c.field, 'local')}
              >
                {taskDetailCopy.conflictKeepMineBtn}
              </button>
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}

function useDetailDraftSession(
  taskId: string,
  task: Task | null | undefined,
  liveDraft: TaskDetailDraft | null,
  remindersLoaded: boolean,
  zone: string,
) {
  const [session, setSession] = useState<DetailDraftSession | null>(() => {
    const handed = consumeDetailDraftHandoff(taskId)
    if (handed && handed.taskId === taskId) return handed
    return task && liveDraft ? createDraftSession(task.id, liveDraft, remindersLoaded) : null
  })
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')

  useEffect(() => {
    if (!task || !liveDraft) return
    setSession((prev) => {
      if (!prev || prev.taskId !== task.id) {
        const handed = consumeDetailDraftHandoff(task.id)
        if (handed && handed.taskId === task.id) {
          return rebaseDraftSession(handed, liveDraft, remindersLoaded, zone)
        }
        return createDraftSession(task.id, liveDraft, remindersLoaded)
      }
      return rebaseDraftSession(prev, liveDraft, remindersLoaded, zone)
    })
  }, [task, liveDraft, remindersLoaded, zone])

  const activeSession = session && task && session.taskId === task.id ? session : null
  const activeDraft = activeSession ? activeSession.draft : liveDraft
  const conflicts = activeSession ? activeSession.conflicts : []
  const validationError = activeDraft ? validateTaskDetailDraft(activeDraft, zone) : ''
  const isDirty = !!(
    activeSession &&
    activeSession.dirtyFields.length > 0 &&
    !areTaskDetailDraftsEqual(activeSession.draft, activeSession.baseline)
  )

  useEffect(() => {
    const key = `detail:${taskId}`
    markMeteorWorkDirty(key, isDirty || saving)
    return () => markMeteorWorkDirty(key, false)
  }, [taskId, isDirty, saving])

  function patchDraft(patch: Partial<TaskDetailDraft>) {
    if (!task || !liveDraft) return
    setSaveError('')
    setSession((prev) => {
      const cur = prev && prev.taskId === task.id ? prev : createDraftSession(task.id, liveDraft, remindersLoaded)
      return applyLocalDraftPatch(cur, patch)
    })
  }

  function handleResolveConflict(field: DraftFieldKey, choice: 'remote' | 'local') {
    setSaveError('')
    setSession((prev) => (prev ? resolveDraftConflict(prev, field, choice) : null))
  }

  return {
    activeSession,
    activeDraft,
    conflicts,
    validationError,
    isDirty,
    saving,
    setSaving,
    saveError,
    setSaveError,
    setSession,
    patchDraft,
    handleResolveConflict,
  }
}

function MeteorTaskDetailInner({
  taskId,
  initial,
  userId,
  readOnly: viewer = false,
  projects,
  labelMap,
  variant,
  entering = false,
  nav,
  onClose,
  onDismiss,
  onOpen,
  onToggleComplete,
}: MeteorTaskDetailProps) {
  const isDrawer = variant === 'drawer'
  const rootRef = useRef<HTMLDivElement>(null)
  const theme = useLook()
  const desktop = useMediaQuery(DESKTOP_HEADER_QUERY)
  const closeFn = onClose ?? nav?.onBack ?? (() => navigate({ view: 'today' }))
  const zone = viewerZone()
  const prefs = useMeteorPrefs()
  const loadedRems = useLoadedReminderRows(taskId)
  const remindersLoaded = loadedRems?.taskId === taskId
  const reminderRows = remindersLoaded ? loadedRems.rows : EMPTY_REMINDERS

  const m = useTaskDetail({
    taskId,
    initial,
    readOnly: viewer,
    projects,
    labelMap,
    onClose: closeFn,
    onOpen,
    onToggleComplete,
    scope: rootRef,
  })
  const occurrence = useOccurrenceView(m.task)
  const readOnly = viewer || !!occurrence
  const following = useFollowing(m.task)
  const locked = readOnly || !!following

  const liveDraft = useMemo(
    () => (m.task ? buildTaskDetailDraft(m.task, reminderRows, prefs, zone) : null),
    [m.task, reminderRows, prefs, zone],
  )
  const {
    activeSession,
    activeDraft,
    conflicts,
    validationError,
    isDirty,
    saving,
    setSaving,
    saveError,
    setSaveError,
    setSession,
    patchDraft,
    handleResolveConflict,
  } = useDetailDraftSession(taskId, m.task, liveDraft, remindersLoaded, zone)

  useLayoutEffect(() => {
    const el = rootRef.current
    return () => {
      if (isDrawer && panelTaskId() === null) playExit(el, { className: 'panel-exit' })
    }
  }, [isDrawer])

  const covers = !desktop && isDrawer
  const shown = !!m.task
  useEffect(() => {
    const el = rootRef.current
    if (!covers || !shown || !el) return
    setPanelCovering(true, el)
    if (overlayDepth() === 0) focusInto(el)
    return () => setPanelCovering(false)
  }, [covers, shown])

  useShortcutScope(
    'view',
    {
      'task.next': () => (nav?.hasNext ? nav.onStep(1) : false),
      'task.prev': () => (nav?.hasPrev ? nav.onStep(-1) : false),
      'task.escape': (e) => {
        if ((e.target as HTMLElement | null)?.closest('[data-overlay], [data-overlay-root]')) return false
        ;(onDismiss ?? closeFn)()
      },
    },
    isDrawer ? { within: () => rootRef.current } : { view: 'task' },
  )

  const { task } = m
  if (!task || !activeDraft) return null
  const openTask = (id: string) => (onOpen ? onOpen(id) : navigate({ view: 'task', id }))
  const expandWide = () => {
    if (activeSession && isDirty) stashDetailDraftHandoff(activeSession)
    closePanel()
    navigate({ view: 'task', id: task.id })
  }

  async function handleSave() {
    if (!task || !activeDraft || !activeSession || !isDirty || locked || saving || conflicts.length > 0 || !!validationError) return
    setSaving(true)
    setSaveError('')
    try {
      const savedId = await commitTaskDetailDraft({
        task,
        reminderRows,
        draft: activeDraft,
        baseline: activeSession.baseline,
        dirtyFields: activeSession.dirtyFields,
        remindersLoaded: activeSession.baselineRemindersLoaded,
        prefs,
        zone,
        projects,
        toggleComplete: m.toggle,
        onMovedId: (movedId) => openTask(movedId),
      })
      setSession(createDraftSession(savedId, activeDraft, activeSession.baselineRemindersLoaded))
      showBulkToast(taskDetailCopy.savedToast, null)
    } catch (err) {
      setSaveError(messageOf(err))
    } finally {
      setSaving(false)
    }
  }

  function handleSaveKeyDown(e: ReactKeyboardEvent<HTMLElement>) {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 's') {
      e.preventDefault()
      void handleSave()
    }
  }

  const saveButton = !locked && (
    <button
      type="button"
      disabled={!isDirty || saving || conflicts.length > 0 || !!validationError}
      aria-label={taskDetailCopy.saveAria}
      data-testid="meteor-task-save-btn"
      className={'mt-td-save-btn' + (isDirty && !conflicts.length && !validationError ? ' is-dirty' : '')}
      onClick={() => void handleSave()}
    >
      {saving ? taskDetailCopy.savingBtn : taskDetailCopy.saveBtn}
    </button>
  )

  const cards = (
    <>
      <DetailConflictBanner conflicts={conflicts} onResolve={handleResolveConflict} />
      {saveError && (
        <p className="mt-late px-3" role="alert" data-testid="meteor-task-save-error">
          {saveError}
        </p>
      )}
      <MeteorTaskDetailCards
        m={m}
        task={task}
        draft={activeDraft}
        patchDraft={patchDraft}
        userId={userId}
        viewer={viewer}
        readOnly={readOnly}
        locked={locked}
        projects={projects}
        labelMap={labelMap}
        rootRef={rootRef}
        openTask={openTask}
      />
    </>
  )

  const actionsMenu = (
    <MeteorTaskActionsMenu
      m={m}
      draft={activeDraft}
      onMoveToWaitlistDraft={() => patchDraft({ due: null, recurrence: null })}
      readOnly={locked}
      isPage={!isDrawer}
      onOpen={openTask}
      onExpandWide={isDrawer ? expandWide : undefined}
    />
  )

  if (isDrawer) {
    return (
      <MeteorTaskDrawerShell
        rootRef={rootRef}
        taskId={task.id}
        theme={theme}
        entering={entering}
        saveButton={saveButton}
        actionsMenu={actionsMenu}
        onExpandWide={expandWide}
        onClose={onDismiss ?? closeFn}
        onKeyDownCapture={handleSaveKeyDown}
      >
        {cards}
      </MeteorTaskDrawerShell>
    )
  }

  return (
    <MeteorTaskPageShell
      rootRef={rootRef}
      taskId={task.id}
      theme={theme}
      desktop={desktop}
      nav={nav}
      saveButton={saveButton}
      actionsMenu={actionsMenu}
      onClose={closeFn}
      onKeyDownCapture={handleSaveKeyDown}
    >
      {cards}
    </MeteorTaskPageShell>
  )
}

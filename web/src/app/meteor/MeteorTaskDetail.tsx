// Redesigned Meteor Task Detail drawer (Option A floating right-side sheet
// on desktop) and full-width/phone Meteor card page (`/task/<id>`), replacing the
// legacy two-column `TaskPageView` / `TaskFacts` / `PhoneTaskPage` in Meteor builds
// (meteor-task-detail-and-subpages).
import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useWorkspaceIdOfTask } from '../../lib/allWorkspaces'
import { FeatureScopeProvider } from '../../lib/features'
import { removeLabel } from '../../lib/labels'
import { categoryColor } from '../../lib/meteorAgenda'
import { MOVE_TO_WAITLIST_LABEL, requestConfirmDelete, requestMoveToWaitlist } from '../../lib/meteorTaskActions'
import { PRIORITY_RING } from '../../lib/priority'
import { visibleProjects } from '../../lib/projects'
import { isReusable } from '../../lib/reusable'
import { isSample } from '../../lib/sampleTasks'
import { canEditTask, memberName, roleOf } from '../../lib/sharing'
import { keysOf } from '../../lib/shortcuts'
import { duplicateTask } from '../../lib/templates'
import type { Label, Priority, Project, Task } from '../../lib/types'
import { estimateUndoable, priorityUndoable } from '../../lib/undoActions'
import {
  ComboboxPanel,
  DESKTOP_HEADER_QUERY,
  Dialog,
  ErrorText,
  focusInto,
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
import { AssigneePicker } from '../AssigneePicker'
import { showBulkToast } from '../bulk/toastStore'
import { EstimateField } from '../EstimateField'
import { startFocusOn } from '../focus/startFocus'
import { LabelChip, LabelPicker } from '../LabelPicker'
import { closePanel, panelTaskId, setPanelCovering } from '../panel'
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
import { TaskNotes } from '../task-detail/TaskNotes'
import type { TaskPageNav } from '../task-detail/taskPageProps'
import { TaskTimeline } from '../task-detail/TaskTimeline'
import { usePropertiesModel } from '../task-detail/usePropertiesModel'
import { useTaskDetail, type TaskDetailModel } from '../task-detail/useTaskDetail'
import { TitleField } from '../TitleField'
import { moveWithUndo } from '../undoable'
import { meteorStyle, useLook } from './Elements'
import { taskDetailCopy } from './meteorTaskDetailCopy'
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

function MeteorTaskActionsMenu({
  m,
  readOnly,
  isPage,
  onOpen,
  onExpandWide,
}: {
  m: TaskDetailModel
  readOnly: boolean
  isPage: boolean
  onOpen?: (id: string) => void
  onExpandWide?: () => void
}) {
  const { task } = m
  if (!task) return null
  const done = !!task.completed_at
  const shared = !!(task.project_id && m.memberships?.has(task.project_id))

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
      {!readOnly && !done && !task.deleted_at && !!task.due && (
        <MenuItem
          label={MOVE_TO_WAITLIST_LABEL}
          icon="inbox"
          onSelect={() =>
            requestMoveToWaitlist({ id: task.id, title: task.title, currentWaitGroup: task.wait_group })
          }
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

function MeteorHeroCard({
  m,
  task,
  userId,
  readOnly,
  locked,
  projects,
  labelMap,
  onOpen,
}: {
  m: TaskDetailModel
  task: Task
  userId?: string
  readOnly: boolean
  locked: boolean
  projects: Project[]
  labelMap: Map<string, Label>
  onOpen?: (id: string) => void
}) {
  const [showLabels, setShowLabels] = useState(false)
  const [showAssign, setShowAssign] = useState(false)
  const done = !!task.completed_at

  const taskLabels = useMemo(
    () => task.labels.map((id) => labelMap.get(id)).filter((l): l is Label => !!l),
    [task.labels, labelMap],
  )
  const currentProject = task.project_id ? projects.find((p) => p.id === task.project_id) : undefined
  const memberships = m.memberships
  const isShared = !!(task.project_id && memberships?.has(task.project_id))
  const accent = categoryColor(taskLabels[0]?.name || currentProject?.name || '')

  const writableProjects = useMemo(() => {
    if (!memberships) return []
    return visibleProjects(projects).filter(
      (p) => (!isReusable(p) && canEditTask({ project_id: p.id }, memberships)) || p.id === task.project_id,
    )
  }, [projects, memberships, task.project_id])

  const assigneeText = !task.assignee_id
    ? taskDetailCopy.unassignedLabel
    : task.assignee_id === userId
      ? taskDetailCopy.youLabel
      : (memberships ? memberName(task.assignee_id, memberships) : null) ?? taskDetailCopy.formerMemberLabel

  async function handleProjectChange(nextId: string) {
    const targetId = nextId || null
    if (targetId === (task.project_id ?? null) || locked) return
    const targetName = targetId
      ? projects.find((p) => p.id === targetId)?.name ?? ''
      : taskDetailCopy.noProjectOption
    const movedId = await moveWithUndo(task.id, targetId, targetName)
    if (movedId && movedId !== task.id) onOpen?.(movedId)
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
          due={task.due}
          value={m.title}
          onChange={m.setTitle}
          onCommit={m.commitTitle}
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
          onClick={() => m.toggle(task)}
        >
          <span className={`mt-td-complete-ring ${done ? '' : PRIORITY_RING[task.priority] ?? ''}`}>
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
            value={task.project_id ?? ''}
            onChange={(e) => void handleProjectChange(e.target.value)}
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
            onRemove={!readOnly ? () => act(removeLabel(task.id, lbl.id)) : undefined}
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
        <TaskNotes task={task} readOnly={locked} />
      </div>

      {showLabels && (
        <Dialog title={taskDetailCopy.labelPopoverTitle} size="sm" onClose={() => setShowLabels(false)}>
          <LabelPicker taskId={task.id} onClose={() => setShowLabels(false)} />
        </Dialog>
      )}
      {showAssign && userId && (
        <Dialog title={taskDetailCopy.assignDialogTitle} size="sm" onClose={() => setShowAssign(false)}>
          <AssigneePicker taskId={task.id} userId={userId} onClose={() => setShowAssign(false)} />
        </Dialog>
      )}
    </section>
  )
}

function MeteorMoreOptionsCard({
  task,
  userId,
  readOnly,
  projects,
  labelMap,
  parent,
  childCount,
  onOpen,
}: {
  task: Task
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
    task.priority < 4 || task.estimate_minutes != null || (task.blocked_by?.length ?? 0) > 0
  const [expanded, setExpanded] = useState(hasActiveValues)
  const [showBlockerDialog, setShowBlockerDialog] = useState(false)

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
                  aria-pressed={task.priority === item.p}
                  className="mt-chip"
                  onClick={() => act(priorityUndoable(task.id, item.p as Priority))}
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
                  aria-pressed={task.estimate_minutes === preset.minutes}
                  className="mt-chip"
                  onClick={() => act(estimateUndoable(task.id, preset.minutes))}
                >
                  {preset.label}
                </button>
              ))}
              {task.estimate_minutes != null && !readOnly && (
                <button type="button" className="mt-chip" onClick={() => act(estimateUndoable(task.id, null))}>
                  {taskDetailCopy.clearEstimateBtn}
                </button>
              )}
            </div>
            {!readOnly && <EstimateField task={task} />}
          </div>

          <div className="mt-td-field-row">
            <span className="mt-td-field-label">
              <Icon name="lock" size={13} />
              {taskDetailCopy.blockerLabel}
            </span>
            <div className="mt-chip-row">
              {pm.blockers.map((blk) => (
                <span key={blk.id} className="mt-wait-tag">
                  <button type="button" className="hover:underline" onClick={() => onOpen?.(blk.id)}>
                    {blk.title}
                  </button>
                  {!readOnly && (
                    <button type="button" aria-label={blk.title} onClick={() => void pm.toggleBlocker(blk.id)}>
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
              selected={task.blocked_by ?? []}
              rankContext="task.blocked-by"
              emptyText={taskDetailCopy.blockerEmpty}
              onPick={(tk) => pm.toggleBlocker(tk.id)}
              onCreate={(title) => pm.createBlocker(title)}
              onClose={() => setShowBlockerDialog(false)}
            />
            {pm.blockError && <ErrorText>{pm.blockError}</ErrorText>}
          </div>
        </Dialog>
      )}
    </section>
  )
}

export default function MeteorTaskDetail(props: MeteorTaskDetailProps) {
  return (
    <FeatureScopeProvider value={useWorkspaceIdOfTask(props.taskId)}>
      <MeteorTaskDetailInner {...props} />
    </FeatureScopeProvider>
  )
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
  if (!task) return null
  const openTask = (id: string) => (onOpen ? onOpen(id) : navigate({ view: 'task', id }))
  const expandWide = () => {
    closePanel()
    navigate({ view: 'task', id: task.id })
  }

  const cards = (
    <div className="mt-td-cards">
      {viewer && <p role="note" className="mt-td-readonly">{taskDetailCopy.readOnlyBanner}</p>}
      {isSample(task) && !readOnly && <SampleNotice />}

      <MeteorHeroCard
        m={m}
        task={task}
        userId={userId}
        readOnly={readOnly}
        locked={locked}
        projects={projects}
        labelMap={labelMap}
        onOpen={openTask}
      />

      <MeteorTaskScheduleCard task={task} readOnly={locked} />
      <MeteorTaskReminderCard task={task} userId={userId} readOnly={locked} />
      <MeteorTaskLocationCard task={task} readOnly={locked} />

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

  if (isDrawer) {
    return (
      <aside
        ref={rootRef}
        aria-label={taskDetailCopy.drawerAria}
        data-detail-for={task.id}
        data-detail-variant="panel"
        data-testid="meteor-task-detail-drawer"
        data-meteor-mode={theme.mode}
        style={meteorStyle(theme)}
        className={`meteor-ui mt-td-drawer ${entering ? 'panel-enter' : ''}`}
      >
        <header className="mt-td-drawer-head" data-panel-header="">
          <span className="mt-td-drawer-brand">
            <span className="mt-orb" aria-hidden="true"><b /><b /><b /><i /></span>
            <strong>{taskDetailCopy.pageTitleFallback}</strong>
          </span>
          <div className="mt-td-drawer-tools">
            <Tooltip label={taskDetailCopy.expandWideAria}>
              <button
                type="button"
                className="mt-td-head-icon"
                aria-label={taskDetailCopy.expandWideAria}
                data-testid="meteor-task-expand-wide"
                onClick={expandWide}
              >
                <Icon name="external-link" size={15} />
              </button>
            </Tooltip>
            <MeteorTaskActionsMenu m={m} readOnly={locked} isPage={false} onOpen={openTask} onExpandWide={expandWide} />
            <button
              type="button"
              className="mt-td-head-icon"
              aria-label={taskDetailCopy.closeAria}
              data-overlay-close=""
              onClick={onDismiss ?? closeFn}
            >
              <Icon name="x" size={16} />
            </button>
          </div>
        </header>
        <div className="mt-td-drawer-scroll" data-panel-body="">
          {cards}
        </div>
      </aside>
    )
  }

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
      data-task-page={task.id}
      data-detail-for={task.id}
      data-detail-variant="page"
      data-testid="meteor-task-detail-page"
      data-meteor-mode={theme.mode}
      style={meteorStyle(theme)}
      className="meteor-ui mt-td-page"
    >
      <PageHeader
        title={taskDetailCopy.pageTitleFallback}
        back={{
          label: nav?.backLabel ? `${taskDetailCopy.backFallback}${nav.backLabel}` : taskDetailCopy.backFallback,
          onClick: closeFn,
        }}
        barActions
        menu={<Suspense fallback={null}><MeteorTaskActionsMenu m={m} readOnly={locked} isPage onOpen={openTask} /></Suspense>}
        actions={<>{stepper}{desktop && <IconButton icon="x" size="sm" label={taskDetailCopy.closeAria} shortcut="Esc" onClick={closeFn} data-task-close="" />}</>}
      />
      {cards}
    </PageBody>
  )
}

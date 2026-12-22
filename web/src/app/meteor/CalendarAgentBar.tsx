// Concise, low-context Calendar Management Agent bar for Meteor Calendar views:
// grouped-by-day selection summary & expandable drawer, offline quick batch triggers,
// structured zero-fluff workflow confirmation card, single-step short-window rollback
// (auto-invalidated on any subsequent edit), location-aware preparation Q&A, and
// selected-day default task creation / multi-day ambiguity clarification.
import * as words from './messages'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useCalendarLiveTasks } from '../../lib/allWorkspaces'
import { composing } from '../../lib/composeKey'
import { addDaysISO, logicalToday, viewerZone } from '../../lib/dates'
import { useLivePlaces } from '../../lib/locations'
import { useLabels, useMembershipMap, useProjectsLoaded } from '../../lib/localData'
import { compactDate, dayIndex, weekNames } from '../../lib/meteorAgenda'
import {
  buildDirectQuickWorkflow,
  buildGroupedCalendarSelection,
  clearCalendarSelection,
  executeCalendarWorkflow,
  meteorCalendarSelection,
  planCalendarAgentRequest,
  rollbackCalendarWorkflow,
  setCalendarVisibleRange,
  toggleCalendarTaskSelection,
  toggleWholeDaySelection,
  useActiveCalendarRollback,
  type CalendarAgentOutcome,
  type CalendarWorkflowPreview,
  type ResolvedCalendarSelection,
} from '../../lib/meteorCalendarAgent'
import { captureError, saveCapture } from '../../lib/meteorCapture'
import { inferLocationContext, type InferredLocationContext } from '../../lib/meteorLocations'
import { useMeteorPrefs } from '../../lib/meteorPrefs'
import { useNoteRows } from '../../lib/noteRows'
import { isReusable } from '../../lib/reusable'
import { canEditTask } from '../../lib/sharing'
import type { Label, Membership, Project, Task, User } from '../../lib/types'
import type { CaptureTask } from '../../meteor/parse'
import { Button, DESKTOP_HEADER_QUERY, Icon, Input, Select, Tooltip, useMediaQuery } from '../../ui'
import { showBulkToast } from '../bulk/toastStore'
import { navigate, type Route } from '../router'
import { connectionRoute } from './connection'
import DraftLocationBar from './DraftLocationBar'
import { calendarUpgradeCopy } from './r25Copy'
import { refreshCaptureAccess, useCaptureAccess } from './useCaptureAccess'

function formatDayHeading(iso: string): string {
  if (!/^\d{4}-\d\d-\d\d$/.test(iso)) return iso
  return `${compactDate(iso)} 周${weekNames[dayIndex(iso)]}`
}

function SelectionSummaryBar({
  selection,
  resolved,
  allTasks,
  projects,
  labels,
  memberships,
  zone,
  phone,
  busy,
  onPreviewWorkflow,
}: {
  selection: ReturnType<typeof meteorCalendarSelection.use>
  resolved: ResolvedCalendarSelection
  allTasks: readonly Task[]
  projects: readonly Project[]
  labels: readonly Label[]
  memberships: Map<string, Membership>
  zone: string
  phone: boolean
  busy: boolean
  onPreviewWorkflow: (wf: CalendarWorkflowPreview) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const [quickKind, setQuickKind] = useState<'project' | 'label' | null>(null)

  const writableProjects = useMemo(
    () => projects.filter((p) => !p.archived && !p.deleted_at && !isReusable(p) && canEditTask({ project_id: p.id }, memberships)),
    [projects, memberships],
  )
  const labelChoices = useMemo(
    () => [...new Set(['科研', '教学', '学习', '工作', '生活', '其他', ...labels.map((l) => l.name)])],
    [labels],
  )

  const isSingleWholeDay = selection.selectedDays.length === 1 && selection.selectedTaskIds.length === 0
  const summaryText = phone
    ? isSingleWholeDay
      ? calendarUpgradeCopy.phoneSingleDaySelectedHint(selection.selectedDays[0], resolved.totalTasks)
      : calendarUpgradeCopy.phoneSelectionSummary(resolved.totalDays, resolved.totalTasks)
    : isSingleWholeDay
      ? calendarUpgradeCopy.singleDaySelectedHint(selection.selectedDays[0], resolved.totalTasks)
      : calendarUpgradeCopy.selectionSummary(resolved.totalDays, resolved.totalTasks)
  const canExpandGroups = !phone || resolved.groups.length > 1 || selection.selectedTaskIds.length > 0

  function triggerQuick(kind: 'set_project' | 'set_labels' | 'shift_plus_1' | 'move_waitlist', param?: string) {
    const wf = buildDirectQuickWorkflow(
      kind,
      resolved.allSelectedTasks,
      allTasks,
      projects,
      labels,
      memberships,
      zone,
      param,
    )
    setQuickKind(null)
    if (wf) onPreviewWorkflow(wf)
  }

  return (
    <div className={'mt-agent-sel' + (phone ? ' is-phone' : '')} data-testid="meteor-calendar-selection-bar">
      <div className="mt-agent-sel-top">
        <span className="mt-agent-sel-title">
          <Icon name="calendar-check" size={14} />
          <strong>{summaryText}</strong>
        </span>
        <div className="mt-agent-sel-acts">
          {canExpandGroups && (
            <button
              type="button"
              className="mt-agent-mini-btn"
              aria-expanded={expanded}
              data-testid="meteor-calendar-selection-expand"
              onClick={() => setExpanded((v) => !v)}
            >
              {phone
                ? expanded
                  ? calendarUpgradeCopy.phoneCollapseSelection
                  : calendarUpgradeCopy.phoneExpandSelection
                : expanded
                  ? calendarUpgradeCopy.collapseSelection
                  : calendarUpgradeCopy.expandSelection}
            </button>
          )}
          <button
            type="button"
            className="mt-agent-mini-btn"
            disabled={busy}
            data-testid="meteor-calendar-selection-clear"
            onClick={() => {
              setExpanded(false)
              setQuickKind(null)
              clearCalendarSelection()
            }}
          >
            {phone ? calendarUpgradeCopy.phoneClearSelection : calendarUpgradeCopy.clearSelection}
          </button>
        </div>
      </div>

      {!phone && resolved.totalTasks > 0 && (
        <div className="mt-agent-quick" data-testid="meteor-calendar-quick-actions">
          {writableProjects.length > 0 && (
            <button
              type="button"
              className="mt-chip"
              disabled={busy}
              aria-pressed={quickKind === 'project'}
              onClick={() => setQuickKind((cur) => (cur === 'project' ? null : 'project'))}
            >
              <Icon name="folder" size={12} />
              {calendarUpgradeCopy.quickMoveProject}
            </button>
          )}
          <button
            type="button"
            className="mt-chip"
            disabled={busy}
            aria-pressed={quickKind === 'label'}
            onClick={() => setQuickKind((cur) => (cur === 'label' ? null : 'label'))}
          >
            <Icon name="tag" size={12} />
            {calendarUpgradeCopy.quickSetLabel}
          </button>
          <button type="button" className="mt-chip" disabled={busy} onClick={() => triggerQuick('shift_plus_1')}>
            <Icon name="arrow-right" size={12} />
            {calendarUpgradeCopy.quickShiftPlus1}
          </button>
          <button type="button" className="mt-chip" disabled={busy} onClick={() => triggerQuick('move_waitlist')}>
            <Icon name="inbox" size={12} />
            {calendarUpgradeCopy.quickToWaitlist}
          </button>
        </div>
      )}

      {!phone && quickKind === 'project' && (
        <div className="mt-agent-quick-picker">
          <Select
            aria-label={calendarUpgradeCopy.quickMoveProject}
            value=""
            onChange={(e) => {
              if (e.target.value === '__clear__') triggerQuick('set_project', '')
              else if (e.target.value) triggerQuick('set_project', e.target.value)
            }}
          >
            <option value="">{calendarUpgradeCopy.chooseTargetProject}</option>
            <option value="__clear__">{calendarUpgradeCopy.clearProjectOption}</option>
            {writableProjects.map((p) => (
              <option key={p.id} value={p.name}>
                {memberships.has(p.id) ? '共享 · ' : ''}{p.name}
              </option>
            ))}
          </Select>
        </div>
      )}

      {!phone && quickKind === 'label' && (
        <div className="mt-agent-quick-picker">
          <div className="mt-chip-row">
            {labelChoices.slice(0, 10).map((name) => (
              <button key={name} type="button" className="mt-chip" onClick={() => triggerQuick('set_labels', name)}>
                {name}
              </button>
            ))}
          </div>
        </div>
      )}

      {expanded && (
        <div className="mt-agent-groups" data-testid="meteor-calendar-grouped-drawer">
          {resolved.groups.map((grp) => (
            <div key={grp.date} className="mt-agent-day-group" data-grouped-day={grp.date}>
              <div className="mt-agent-day-head">
                <strong>{formatDayHeading(grp.date)}</strong>
                {grp.wholeDay && (
                  <button
                    type="button"
                    className="mt-agent-remove"
                    aria-label={calendarUpgradeCopy.removeWholeDayAria(grp.date)}
                    onClick={() => toggleWholeDaySelection(grp.date, true)}
                  >
                    {calendarUpgradeCopy.wholeDayChosenRemove}
                  </button>
                )}
              </div>
              {grp.tasks.length === 0 ? (
                <span className="text-meta text-muted">{calendarUpgradeCopy.noTasksOnSelectedDay}</span>
              ) : (
                <div className="mt-agent-day-chips">
                  {grp.tasks.map((t) => (
                    <span key={t.id} className="mt-agent-item-chip">
                      <span>{t.title}</span>
                      <button
                        type="button"
                        aria-label={calendarUpgradeCopy.unselectTaskAria(t.title)}
                        onClick={() =>
                          toggleCalendarTaskSelection(
                            t.id,
                            grp.date,
                            grp.tasks.map((x) => x.id),
                            true,
                          )
                        }
                      >
                        <Icon name="x" size={12} />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function WorkflowConfirmCard({
  workflow,
  busy,
  onToggleItem,
  onConfirm,
  onCancel,
}: {
  workflow: CalendarWorkflowPreview
  busy: boolean
  onToggleItem: (taskId: string) => void
  onConfirm: () => void
  onCancel: () => void
}) {
  const includedCount = workflow.items.filter((i) => i.included).length
  return (
    <div className="mt-agent-card" role="region" aria-label={calendarUpgradeCopy.workflowTitle} data-testid="meteor-calendar-workflow-card">
      <div className="mt-agent-card-head">
        <div>
          <strong>{calendarUpgradeCopy.workflowTitle} · {workflow.summary}</strong>
          <p className="text-meta text-muted">{calendarUpgradeCopy.workflowSubtitle(includedCount)}</p>
        </div>
        <button type="button" className="mt-agent-close" aria-label={calendarUpgradeCopy.closeCardAria} onClick={onCancel}>
          <Icon name="x" size={15} />
        </button>
      </div>

      {workflow.sharedProjectWarning && (
        <p className="mt-agent-warn" role="alert">
          <Icon name="users" size={14} />
          <span>{calendarUpgradeCopy.workflowSharedWarn(workflow.sharedProjectWarning)}</span>
        </p>
      )}
      {workflow.skippedReadOnlyCount > 0 && (
        <p className="text-meta text-muted">{calendarUpgradeCopy.workflowReadOnlySkipped(workflow.skippedReadOnlyCount)}</p>
      )}

      <ul className="mt-agent-wf-list">
        {workflow.items.map((item) => (
          <li key={item.taskId} className={'mt-agent-wf-row' + (!item.included ? ' is-excluded' : '')}>
            <label className="mt-agent-wf-check">
              <input
                type="checkbox"
                checked={item.included}
                disabled={busy}
                onChange={() => onToggleItem(item.taskId)}
              />
              <strong>{item.title}</strong>
              {item.recurring && <em className="mt-agent-flag">{calendarUpgradeCopy.workflowRecurringFlag}</em>}
            </label>
            <span className="mt-agent-wf-diff">
              <del>{item.beforeText}</del>
              <Icon name="arrow-right" size={12} />
              <b>{item.afterText}</b>
            </span>
          </li>
        ))}
      </ul>

      <div className="mt-agent-card-foot">
        <Button size="sm" variant="secondary" disabled={busy} onClick={onCancel}>
          {calendarUpgradeCopy.workflowCancelBtn}
        </Button>
        <Button
          size="sm"
          variant="primary"
          busy={busy}
          disabled={includedCount === 0}
          data-testid="meteor-calendar-workflow-confirm"
          onClick={onConfirm}
        >
          {calendarUpgradeCopy.workflowConfirmBtn} ({includedCount})
        </Button>
      </div>
    </div>
  )
}

function ClarifyCard({
  question,
  suggestedDays,
  draftTitle,
  busy,
  onPickDay,
  onCancel,
}: {
  question: string
  suggestedDays: string[]
  draftTitle: string
  busy: boolean
  onPickDay: (day: string, time: string) => void
  onCancel: () => void
}) {
  const [time, setTime] = useState('')
  const [customDay, setCustomDay] = useState(suggestedDays[0] ?? '')
  return (
    <div className="mt-agent-card" data-testid="meteor-calendar-clarify-card">
      <div className="mt-agent-card-head">
        <strong>{calendarUpgradeCopy.clarifyTitle}</strong>
        <button type="button" className="mt-agent-close" aria-label={calendarUpgradeCopy.closeCardAria} onClick={onCancel}>
          <Icon name="x" size={15} />
        </button>
      </div>
      <p className="text-body text-default">{question}</p>
      <p className="text-meta text-muted">{calendarUpgradeCopy.clarifyTaskPrefix(draftTitle)}</p>
      <div className="flex flex-wrap items-center gap-2">
        <label className="inline-flex items-center gap-1.5 text-meta text-muted">
          <span>{calendarUpgradeCopy.clarifyTimeLabel}</span>
          <input
            type="time"
            value={time}
            onChange={(e) => setTime(e.target.value)}
            className="ui-input w-28"
          />
        </label>
        <input
          type="date"
          value={customDay}
          onChange={(e) => setCustomDay(e.target.value)}
          className="ui-input w-36"
        />
        {customDay && (
          <Button size="sm" variant="primary" disabled={busy} onClick={() => onPickDay(customDay, time)}>
            {calendarUpgradeCopy.clarifyConfirmDay(customDay)}
          </Button>
        )}
      </div>
      {suggestedDays.length > 0 && (
        <div className="mt-chip-row">
          {suggestedDays.map((d) => (
            <button
              key={d}
              type="button"
              className="mt-chip"
              disabled={busy}
              data-clarify-day={d}
              onClick={() => onPickDay(d, time)}
            >
              <Icon name="calendar-days" size={13} />
              {formatDayHeading(d)}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function CreateCard({
  drafts,
  locationContext,
  busy,
  onChangeDraft,
  onConfirm,
  onCancel,
}: {
  drafts: CaptureTask[]
  locationContext: InferredLocationContext
  busy: boolean
  onChangeDraft: (index: number, patch: Partial<CaptureTask>) => void
  onConfirm: () => void
  onCancel: () => void
}) {
  const err = drafts.map((d) => captureError(d)).find(Boolean) ?? ''
  return (
    <div className="mt-agent-card" data-testid="meteor-calendar-create-card">
      <div className="mt-agent-card-head">
        <strong>{calendarUpgradeCopy.createTitle}</strong>
        <button type="button" className="mt-agent-close" aria-label={calendarUpgradeCopy.closeCardAria} onClick={onCancel}>
          <Icon name="x" size={15} />
        </button>
      </div>
      <div className="space-y-2.5">
        {drafts.map((d, idx) => {
          const [date = '', time = ''] = d.due.split('T')
          return (
            <div key={idx} className="rounded-control border border-soft bg-subtle p-2.5 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  value={d.title}
                  onChange={(e) => onChangeDraft(idx, { title: e.target.value })}
                  className="min-w-40 flex-1 font-medium"
                />
                <input
                  type="date"
                  value={date}
                  onChange={(e) =>
                    onChangeDraft(idx, { due: e.target.value ? (time ? `${e.target.value}T${time}` : e.target.value) : '' })
                  }
                  className="ui-input w-36"
                />
                <input
                  type="time"
                  value={time}
                  disabled={!date}
                  onChange={(e) => onChangeDraft(idx, { due: e.target.value ? `${date}T${e.target.value}` : date })}
                  className="ui-input w-28"
                />
              </div>
              <DraftLocationBar
                task={d}
                locationContext={locationContext}
                busy={busy}
                onChange={(patch) => onChangeDraft(idx, patch)}
              />
            </div>
          )
        })}
      </div>
      {err && <p className="mt-late" role="alert">{err}</p>}
      <div className="mt-agent-card-foot">
        <Button size="sm" variant="secondary" disabled={busy} onClick={onCancel}>
          {calendarUpgradeCopy.workflowCancelBtn}
        </Button>
        <Button
          size="sm"
          variant="primary"
          busy={busy}
          disabled={!!err || drafts.length === 0}
          data-testid="meteor-calendar-create-confirm"
          onClick={onConfirm}
        >
          {calendarUpgradeCopy.createConfirmBtn}
        </Button>
      </div>
    </div>
  )
}

function AgentOutcomeCards({
  outcome,
  setOutcome,
  locationContext,
  zone,
  busy,
  onConfirmWorkflow,
  onConfirmCreate,
}: {
  outcome: CalendarAgentOutcome | null
  setOutcome: React.Dispatch<React.SetStateAction<CalendarAgentOutcome | null>>
  locationContext: InferredLocationContext
  zone: string
  busy: boolean
  onConfirmWorkflow: () => void
  onConfirmCreate: (tasks?: CaptureTask[]) => void
}) {
  if (!outcome) return null
  if (outcome.mode === 'answer') {
    return (
      <div className="mt-agent-card" data-testid="meteor-calendar-answer-card">
        <div className="mt-agent-card-head">
          <strong>{calendarUpgradeCopy.answerTitle}</strong>
          <button type="button" className="mt-agent-close" aria-label={calendarUpgradeCopy.closeCardAria} onClick={() => setOutcome(null)}>
            <Icon name="x" size={15} />
          </button>
        </div>
        <div className="mt-agent-answer">{outcome.reply}</div>
      </div>
    )
  }
  if (outcome.mode === 'workflow') {
    return (
      <WorkflowConfirmCard
        workflow={outcome.workflow}
        busy={busy}
        onToggleItem={(taskId) =>
          setOutcome((cur) =>
            cur?.mode === 'workflow'
              ? { ...cur, workflow: { ...cur.workflow, items: cur.workflow.items.map((it) => (it.taskId === taskId ? { ...it, included: !it.included } : it)) } }
              : cur,
          )
        }
        onConfirm={onConfirmWorkflow}
        onCancel={() => setOutcome(null)}
      />
    )
  }
  if (outcome.mode === 'clarify') {
    return (
      <ClarifyCard
        question={outcome.question}
        suggestedDays={outcome.suggestedDays}
        draftTitle={outcome.draftTitle}
        busy={busy}
        onPickDay={(day, time) => {
          onConfirmCreate([{ title: outcome.draftTitle, notes: '', project: '', due: time ? `${day}T${time}` : day, zone, reminderMinutes: null, urgent: false }])
        }}
        onCancel={() => setOutcome(null)}
      />
    )
  }
  return (
    <CreateCard
      drafts={outcome.drafts}
      locationContext={locationContext}
      busy={busy}
      onChangeDraft={(idx, patch) =>
        setOutcome((cur) => (cur?.mode === 'create' ? { ...cur, drafts: cur.drafts.map((d, i) => (i === idx ? { ...d, ...patch } : d)) } : cur))
      }
      onConfirm={() => onConfirmCreate()}
      onCancel={() => setOutcome(null)}
    />
  )
}

export default function CalendarAgentBar({ user, route }: { user: User; route: Route }) {
  const selection = meteorCalendarSelection.use()
  const rollback = useActiveCalendarRollback()
  const liveTasks = useCalendarLiveTasks()
  const allTasks = useMemo(() => (liveTasks ?? []).filter((t) => !t.deleted_at && !t.skipped), [liveTasks])
  const projects = useProjectsLoaded() ?? []
  const labels = useLabels()
  const places = useLivePlaces()
  const noteRows = useNoteRows()
  const memberships = useMembershipMap()
  const meteorPrefs = useMeteorPrefs()
  const access = useCaptureAccess(user)
  const zone = viewerZone()

  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [outcome, setOutcome] = useState<CalendarAgentOutcome | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => () => abortRef.current?.abort(), [])
  useEffect(() => {
    setOutcome(null)
    if (route.view === 'day') {
      const d = route.date ?? logicalToday()
      setCalendarVisibleRange(d, d)
    } else if (route.view === 'week') {
      const anchor = route.date ?? logicalToday()
      setCalendarVisibleRange(anchor, addDaysISO(anchor, 6))
    }
  }, [route])

  const resolved = useMemo(
    () => buildGroupedCalendarSelection(selection, allTasks, zone),
    [selection, allTasks, zone],
  )
  const locationContext = useMemo(
    () => inferLocationContext(allTasks, places, noteRows, selection.selectedDays[0]),
    [allTasks, places, noteRows, selection.selectedDays],
  )

  const useAI = access.available && access.choice === 'ai'
  const phone = !useMediaQuery(DESKTOP_HEADER_QUERY)
  const hasSelection = selection.selectedDays.length > 0 || selection.selectedTaskIds.length > 0
  const placeholder =
    selection.selectedDays.length === 1 && selection.selectedTaskIds.length === 0
      ? (phone
          ? calendarUpgradeCopy.agentPlaceholderPhoneSingleDay(selection.selectedDays[0])
          : calendarUpgradeCopy.agentPlaceholderSingleDay(selection.selectedDays[0]))
      : hasSelection
        ? (phone ? calendarUpgradeCopy.agentPlaceholderPhoneMulti : calendarUpgradeCopy.agentPlaceholderMulti)
        : (phone ? calendarUpgradeCopy.agentPlaceholderPhoneIdle : calendarUpgradeCopy.agentPlaceholderIdle)

  async function handleSubmit() {
    if (!text.trim() || busy) return
    const ctrl = new AbortController()
    abortRef.current = ctrl
    setBusy(true)
    try {
      const res = await planCalendarAgentRequest({
        text: text.trim(),
        useAI,
        connection: access.connection,
        zone,
        selectedDays: selection.selectedDays,
        selectedTasks: resolved.allSelectedTasks,
        allTasks,
        projects,
        labels,
        places,
        memberships,
        visibleFrom: selection.visibleFrom,
        visibleTo: selection.visibleTo,
        autoLocation: meteorPrefs.autoLocation,
        locationContext,
        signal: ctrl.signal,
      })
      if (ctrl.signal.aborted) return
      if (useAI && res.source === 'local') refreshCaptureAccess()
      setOutcome(res)
    } finally {
      if (abortRef.current === ctrl) abortRef.current = null
      if (!ctrl.signal.aborted) setBusy(false)
    }
  }

  async function handleConfirmWorkflow() {
    if (!outcome || outcome.mode !== 'workflow' || busy) return
    setBusy(true)
    try {
      const count = await executeCalendarWorkflow(outcome.workflow, zone)
      setOutcome(null)
      setText('')
      if (count > 0) showBulkToast(calendarUpgradeCopy.workflowExecutedToast(count), null)
    } finally {
      setBusy(false)
    }
  }

  async function handleRollback() {
    if (busy) return
    setBusy(true)
    try {
      const ok = await rollbackCalendarWorkflow()
      if (ok) showBulkToast(calendarUpgradeCopy.rollbackDoneToast, null)
    } finally {
      setBusy(false)
    }
  }

  async function handleConfirmCreate(tasksToSave?: CaptureTask[]) {
    const list = tasksToSave ?? (outcome?.mode === 'create' ? outcome.drafts : [])
    if (!list.length || list.some((d) => captureError(d)) || busy) return
    setBusy(true)
    try {
      const saved = await saveCapture(list)
      setOutcome(null)
      setText('')
      showBulkToast(saved.label, saved.undoId)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-entry-wrap mt-agent-wrap" data-testid="meteor-calendar-agent-bar">
      {rollback && (
        <div className="mt-agent-rollback" role="status" data-testid="meteor-calendar-rollback-bar">
          <span>
            <Icon name="circle-check-big" size={14} />
            {calendarUpgradeCopy.rollbackCountSuffix(rollback.summary, rollback.count)}
          </span>
          <button
            type="button"
            className="mt-agent-rollback-btn"
            disabled={busy}
            data-testid="meteor-calendar-rollback-btn"
            onClick={() => void handleRollback()}
          >
            <Icon name="undo-2" size={13} />
            {calendarUpgradeCopy.rollbackBtn}
          </button>
        </div>
      )}

      <AgentOutcomeCards
        outcome={outcome}
        setOutcome={setOutcome}
        locationContext={locationContext}
        zone={zone}
        busy={busy}
        onConfirmWorkflow={() => void handleConfirmWorkflow()}
        onConfirmCreate={(list) => void handleConfirmCreate(list)}
      />

      {hasSelection && (
        <SelectionSummaryBar
          selection={selection}
          resolved={resolved}
          allTasks={allTasks}
          projects={projects}
          labels={labels}
          memberships={memberships}
          zone={zone}
          phone={phone}
          busy={busy}
          onPreviewWorkflow={(wf) => setOutcome({ mode: 'workflow', workflow: wf, source: 'local' })}
        />
      )}

      <div className="mt-compose" data-busy={busy || undefined}>
        <span className="mt-spark" aria-hidden="true">
          <Icon name="sparkles" size={18} />
        </span>
        <textarea
          data-meteor-input=""
          aria-label={placeholder}
          rows={1}
          enterKeyHint="send"
          placeholder={placeholder}
          value={text}
          readOnly={busy}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (composing(e)) return
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              void handleSubmit()
            }
          }}
        />
        <Tooltip label={calendarUpgradeCopy.agentSubmitAria} side="top">
          <button
            type="button"
            className="mt-cta"
            disabled={!text.trim() || busy}
            aria-label={calendarUpgradeCopy.agentSubmitAria}
            onClick={() => void handleSubmit()}
          >
            <Icon name={text.trim() ? 'arrow-up' : 'sparkles'} size={19} />
          </button>
        </Tooltip>
      </div>

      <div className="mt-entry-info">
        <div className="mt-entry-mode">
          <button
            type="button"
            className="mt-ai-toggle"
            role="switch"
            aria-checked={useAI}
            aria-label={words.ai}
            disabled={!access.available || busy}
            onClick={() => {
              if (!access.available || busy) return
              access.choose(useAI ? 'local' : 'ai')
            }}
          >
            <Icon name="sparkles" size={15} />
            {words.ai}
            <span className="mt-switch" />
          </button>
          {(access.access === 'connect' || access.access === 'check') && (
            <button type="button" className="mt-connect" onClick={() => navigate(connectionRoute)}>
              {access.label}
              <Icon name="chevron-right" size={13} />
            </button>
          )}
        </div>
        <span className="mt-entry-hint">{calendarUpgradeCopy.agentFooterHint}</span>
      </div>
    </div>
  )
}

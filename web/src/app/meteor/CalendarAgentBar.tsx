import { usePersonalRules } from '../../lib/meteorMemory'
import { PlanningMemory } from './PlanningMemory'
import { intakeMode, independentText, reminderChange, type IntakeChoice } from '../../meteor/intake'
import { intakeCopy, MaterialQuestion, ModeSelector, ReviewInsights, type Supplement } from './IntakeReview'
// Concise, low-context Calendar Management Agent bar for Meteor Calendar views:
// grouped-by-day selection summary & expandable drawer, offline quick batch triggers,
// structured zero-fluff workflow confirmation card, single-step short-window rollback
// (auto-invalidated on any subsequent edit), location-aware preparation Q&A, and
// selected-day default task creation / multi-day ambiguity clarification.
import * as words from './messages'
import {
  prepareCalendarSubmission,
  setCalendarAgentStoredOutcome,
  startCalendarAgentJob,
  stopCalendarAgentJob,
  useCalendarAgentJob,
} from './calendarAgentRunner'
import * as smart from './smartMessages'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useCalendarLiveTasks } from '../../lib/allWorkspaces'
import { composing } from '../../lib/composeKey'
import { addDaysISO, logicalToday, viewerZone } from '../../lib/dates'
import { useLivePlaces } from '../../lib/locations'
import { useLabels, useMembershipMap, useProjectsLoaded, useWorkspaceStateLoaded } from '../../lib/localData'
import { compactDate, dayIndex, weekNames } from '../../lib/meteorAgenda'
import {
  buildDirectQuickWorkflow,
  buildGroupedCalendarSelection,
  clearCalendarSelection,
  executeCalendarWorkflow,
  formatProjectScopeLabel,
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
import { captureError, saveCapture, shareCandidatesPref, capturePrefs } from '../../lib/meteorCapture'
import { inferLocationContext, type InferredLocationContext } from '../../lib/meteorLocations'
import { useMeteorPrefs } from '../../lib/meteorPrefs'
import { formatRecurrenceChinese } from '../../lib/meteorRecurrence'
import { reviewKey } from '../../lib/meteorReview'
import { useNoteRows } from '../../lib/noteRows'
import { isReusable } from '../../lib/reusable'
import { canEditTask } from '../../lib/sharing'
import type { Label, Membership, Project, Task, User } from '../../lib/types'
import type { CaptureTask } from '../../meteor/parse'
import { Button, DESKTOP_HEADER_QUERY, Icon, Input, Select, Tooltip, useMediaQuery } from '../../ui'
import { showBulkToast } from '../bulk/toastStore'
import type { Route } from '../router'
import BatchRecurrenceBar from './BatchRecurrenceBar'
import { CaptureConnectionAction } from './CaptureConnectionAction'
import { markMeteorWorkDirty } from './dirtyGuard'
import DraftLocationBar from './DraftLocationBar'
import { photoVaultKey, readPhotoVault, writePhotoVaultText } from './meteorPhotoVault'
import { MeteorPhotoStrip, useMeteorPhotos } from './MeteorPhotoStrip'
import { calendarUpgradeCopy } from './r25Copy'
import { r31Copy } from './r31Copy'
import { needsAccessRefresh, refreshCaptureAccess, useCaptureAccess } from './useCaptureAccess'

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

  const wsState = useWorkspaceStateLoaded()
  const workspaceNames = useMemo(() => {
    const map = new Map<string, string>()
    for (const w of wsState?.list ?? []) map.set(w.id, w.name)
    return map
  }, [wsState])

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
      { workspaceNames },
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
              <option key={p.id} value={p.id}>
                {formatProjectScopeLabel(p, memberships, workspaceNames)}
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
  onReviseAll,
  onConfirm,
  onCancel,
}: {
  drafts: CaptureTask[]
  locationContext: InferredLocationContext
  busy: boolean
  onChangeDraft: (index: number, patch: Partial<CaptureTask>) => void
  onReviseAll: (next: CaptureTask[]) => void
  onConfirm: () => void
  onCancel: () => void
}) {
  const ready = drafts.filter(d => !d.needsAnswer)
  const err = ready.map((d) => captureError(d)).find(Boolean) ?? ''
  return (
    <div className="mt-agent-card" data-testid="meteor-calendar-create-card">
      <div className="mt-agent-card-head">
        <strong>{calendarUpgradeCopy.createTitle}（{drafts.length}）</strong>
        <button type="button" className="mt-agent-close" aria-label={calendarUpgradeCopy.closeCardAria} onClick={onCancel}>
          <Icon name="x" size={15} />
        </button>
      </div>
      <BatchRecurrenceBar tasks={drafts} busy={busy} onRevise={onReviseAll} />
      <div className="mt-agent-create-list space-y-2.5">
        {drafts.map((d, idx) => {
          if (d.needsAnswer) return <p key={idx} className="mt-note">{d.title} · {intakeCopy.required}</p>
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
              {(d.recurrence || d.reminderMinutes !== null) && (
                <div className="mt-chip-row">
                  {d.weekParity === 'odd' && <span className="mt-tag mt-parity-odd">{r31Copy.parityBadge.odd}</span>}
                  {d.weekParity === 'even' && <span className="mt-tag mt-parity-even">{r31Copy.parityBadge.even}</span>}
                  {d.recurrence && (
                    <span className="mt-agent-rec-badge">
                      <Icon name="repeat" size={12} />
                      {formatRecurrenceChinese(d.recurrence)}
                    </span>
                  )}
                  {d.reminderMinutes !== null && (
                    <span className="mt-agent-rec-badge">
                      <Icon name={d.urgent ? 'alarm-clock' : 'bell'} size={12} />
                      {r31Copy.relativeLeadShort(d.reminderMinutes)}
                    </span>
                  )}
                </div>
              )}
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
          disabled={!!err || ready.length === 0}
          data-testid="meteor-calendar-create-confirm"
          onClick={onConfirm}
        >
          {ready.length < drafts.length ? smart.saveReadyCount(ready.length) : calendarUpgradeCopy.createConfirmBtn}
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
      onReviseAll={(next) =>
        setOutcome((cur) => (cur?.mode === 'create' ? { ...cur, drafts: next } : cur))
      }
      onConfirm={() => onConfirmCreate()}
      onCancel={() => setOutcome(null)}
    />
  )
}

function AgentComposeBox({
  text,
  setText,
  placeholder,
  busy,
  photoCount,
  onAddPhotos,
  onSubmit,
  onStop,
  running,
}: {
  text: string
  setText: (v: string) => void
  placeholder: string
  busy: boolean
  photoCount: number
  onAddPhotos: (files: File[]) => void
  onSubmit: () => void
  onStop?: () => void
  running?: boolean
}) {
  const fileInputRef = useRef<HTMLInputElement>(null)
  return (
    <div
      className="mt-compose"
      data-busy={busy || undefined}
      onDragOver={(e) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault() }}
      onDrop={(e) => {
        if (busy) return
        const dropped = [...(e.dataTransfer?.files ?? [])].filter((f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|gif|heic|heif)$/i.test(f.name))
        if (dropped.length) { e.preventDefault(); onAddPhotos(dropped) }
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        data-testid="meteor-agent-photo-input"
        onChange={(e) => {
          const list = [...(e.target.files ?? [])]
          e.target.value = ''
          if (list.length) onAddPhotos(list)
        }}
      />
      <Tooltip label={r31Copy.attachPhotoBtn} side="top">
        <button
          type="button"
          className={'mt-entry-plus' + (photoCount > 0 ? ' is-has-photo' : '')}
          aria-label={r31Copy.attachPhotoBtn}
          data-testid="meteor-agent-photo-btn"
          disabled={busy}
          onClick={() => fileInputRef.current?.click()}
        >
          <Icon name="image" size={18} />
        </button>
      </Tooltip>
      <textarea
        data-meteor-input=""
        aria-label={placeholder}
        rows={1}
        enterKeyHint="send"
        placeholder={placeholder}
        value={text}
        readOnly={busy}
        onPaste={(e) => {
          if (busy) return
          const pasted = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'))
          if (pasted.length) { e.preventDefault(); onAddPhotos(pasted) }
        }}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (composing(e)) return
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            onSubmit()
          }
        }}
      />
      {running && onStop ? (
        <button
          type="button"
          className="mt-cta"
          aria-label={words.stopParse}
          onClick={onStop}
        >
          <Icon name="x" size={19} />
        </button>
      ) : (
        <Tooltip label={calendarUpgradeCopy.agentSubmitAria} side="top">
          <button
            type="button"
            className="mt-cta"
            disabled={(!text.trim() && photoCount === 0) || busy}
            aria-label={calendarUpgradeCopy.agentSubmitAria}
            onClick={onSubmit}
          >
            <Icon name={text.trim() || photoCount > 0 ? 'arrow-up' : 'sparkles'} size={19} />
          </button>
        </Tooltip>
      )}
    </div>
  )
}

function AgentEntryFooter({
  intakeChoice, chooseMode, limit, access,
  useAI,
  busy,
  reconnecting,
  photoCount,
  selectedCount,
  totalTaskCount,
  selectedOnly,
  omitNotesAndLocation,
  onChangeSelectedOnly,
  onChangeOmitNotes,
}: {
  intakeChoice: IntakeChoice
  chooseMode: (choice: IntakeChoice) => void
  limit: number
  access: ReturnType<typeof useCaptureAccess>
  useAI: boolean
  busy: boolean
  reconnecting?: boolean
  photoCount: number
  selectedCount: number
  totalTaskCount: number
  selectedOnly: boolean
  omitNotesAndLocation: boolean
  onChangeSelectedOnly: (next: boolean) => void
  onChangeOmitNotes: (next: boolean) => void
}) {
  return (
    <div className="mt-entry-info">
      <div className="mt-entry-mode">
        {access.access === 'connect' || access.access === 'check' ? (
          <CaptureConnectionAction check={access.access === 'check'} description={access.label} />
        ) : (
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
        )}
        {useAI && <ModeSelector value={intakeChoice} onChange={chooseMode} busy={busy} />}
      </div>
      <div className="mt-entry-hint">
        {reconnecting ? (
          <span role="status">{smart.inlineReconnectingHint}</span>
        ) : useAI ? (
          <details className="inline-block" data-testid="meteor-agent-ai-context">
            <summary className="cursor-pointer">
              {calendarUpgradeCopy.agentContextSummary(photoCount, Math.min(limit, selectedOnly ? selectedCount : selectedCount || totalTaskCount))}
            </summary>
            <div className="mt-1 flex flex-wrap gap-3 text-meta">
              <label className="inline-flex items-center gap-1">
                <input
                  type="checkbox"
                  checked={selectedOnly}
                  onChange={(e) => onChangeSelectedOnly(e.target.checked)}
                />
                <span>{calendarUpgradeCopy.agentContextSelectedOnly}</span>
              </label>
              <label className="inline-flex items-center gap-1">
                <input
                  type="checkbox"
                  checked={omitNotesAndLocation}
                  onChange={(e) => onChangeOmitNotes(e.target.checked)}
                />
                <span>{calendarUpgradeCopy.agentContextOmitNotes}</span>
              </label>
            </div>
          </details>
        ) : (
          calendarUpgradeCopy.agentFooterHint
        )}
      </div>
    </div>
  )
}

function useAgentVaultAndDirty(vaultKey: string, hasOutcomeOrBusy: boolean) {
  const [text, setTextState] = useState(() => readPhotoVault(vaultKey)?.text ?? '')
  const setText = (next: string) => {
    setTextState(next)
    writePhotoVaultText(vaultKey, next)
  }
  useEffect(() => {
    const saved = readPhotoVault(vaultKey)
    setTextState(saved ? saved.text : '')
  }, [vaultKey])
  const dirty = !!text.trim() || hasOutcomeOrBusy
  useEffect(() => {
    markMeteorWorkDirty('calendar-agent', dirty)
    return () => markMeteorWorkDirty('calendar-agent', false)
  }, [dirty])
  return { text, setText }
}

function useAgentVisibleRange(route: Route) {
  useEffect(() => {
    if (route.view === 'day') {
      const d = route.date ?? logicalToday()
      setCalendarVisibleRange(d, d)
    } else if (route.view === 'week') {
      const anchor = route.date ?? logicalToday()
      setCalendarVisibleRange(anchor, addDaysISO(anchor, 6))
    }
  }, [route])
}

function useAgentPhotos(busy: boolean, vaultKey: string, job: ReturnType<typeof useCalendarAgentJob>) {
  const state = useMeteorPhotos(busy, vaultKey)
  const unsupported = job?.status === 'error' && !!job.imagesUnsupported && job.scope?.workspace === vaultKey
  useEffect(() => {
    if (unsupported && !state.imagesUnsupported) state.setImagesUnsupported(true)
  }, [unsupported, state])
  useEffect(() => {
    if (job?.status === 'error' && job.usedAI && needsAccessRefresh(job.outcome?.failureReason)) {
      refreshCaptureAccess()
    }
  }, [job])
  return state
}

function CalendarActionStatus({ rollback, execError, busy, onRollback }: {
  rollback: ReturnType<typeof useActiveCalendarRollback>; execError: string; busy: boolean; onRollback: () => void
}) {
  return <>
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
            onClick={() => onRollback()}
          >
            <Icon name="undo-2" size={13} />
            {calendarUpgradeCopy.rollbackBtn}
          </button>
        </div>
      )}

      {execError && (
        <p className="mt-late px-2 pb-1" role="alert" data-testid="meteor-calendar-exec-error">
          {execError}
        </p>
      )}

  </>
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

  const wsState = useWorkspaceStateLoaded()
  const vaultKey = useMemo(
    () => photoVaultKey(user.id, reviewKey(user.id, wsState?.current ?? '', !!wsState?.all), 'calendar-agent'),
    [user.id, wsState],
  )
  const [executing, setExecuting] = useState(false)
  const [execError, setExecError] = useState('')
  const [omitNotesAndLocation, setOmitNotesAndLocation] = useState(false)
  const [limited, setSelectedOnly] = useState(false)
  const [choice, chooseMode] = useState<IntakeChoice>('auto')
  const agentJob = useCalendarAgentJob(user.id)
  const scope = agentJob?.scope?.workspace === vaultKey ? agentJob.scope : undefined
  const selectedOnly = limited || !!scope?.selectedOnly
  const share = shareCandidatesPref(user.id) && !!wsState && !wsState.all
  const running = agentJob?.status === 'running' || agentJob?.status === 'reconnecting'
  const reconnecting = agentJob?.status === 'reconnecting'
  const busy = executing || !!running
  const outcome: CalendarAgentOutcome | null = agentJob?.status === 'ready' && (!agentJob.scope || scope) ? (agentJob.outcome ?? null) : null
  const setOutcome: React.Dispatch<React.SetStateAction<CalendarAgentOutcome | null>> = (next) => {
    const resolvedNext = typeof next === 'function' ? next(outcome) : next
    setCalendarAgentStoredOutcome(user.id, resolvedNext, route)
  }
  const photoState = useAgentPhotos(busy, vaultKey, agentJob)
  const { text, setText } = useAgentVaultAndDirty(vaultKey, photoState.photos.length > 0 || !!outcome || busy)
  useAgentVisibleRange(route)

  const resolved = useMemo(
    () => buildGroupedCalendarSelection(selection, allTasks, zone),
    [selection, allTasks, zone],
  )
  const useAI = access.available && access.choice === 'ai'
  const activeChoice = scope?.choice ?? choice
  const requestMode = intakeMode(choice, text, !!resolved.totalTasks)
  const [omitMemory, setOmitMemory] = useState(false)
  const rules = usePersonalRules(!!wsState && !wsState.all && !selectedOnly && !resolved.totalTasks && !scope?.selectedIds.length)
  useEffect(() => { if (!text && !outcome && !busy) setOmitMemory(false) }, [text, outcome, busy])
  const omit = omitNotesAndLocation || !share || !useAI
  const hideLocation = omit || !!scope?.omit || !meteorPrefs.autoLocation || scope?.autoLocation === false || scope?.share === false
  const locationContext = useMemo(
    () => !hideLocation && !selectedOnly && requestMode === 'check' ? inferLocationContext(allTasks, places, noteRows, selection.selectedDays[0]) : { recentCities: [], savedPlaces: [], frequentArea: '' },
    [hideLocation, selectedOnly, requestMode, allTasks, places, noteRows, selection.selectedDays],
  )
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

  function handleSubmit(supplement?: Supplement, action: 'send' | 'retry' | 'local' = 'send') {
    const retry = action === 'retry'
    const repeat = action === 'send' && agentJob?.status === 'error' && text.trim() === agentJob.text
    const sentence = (retry ? agentJob?.text ?? '' : supplement?.text ?? text).trim()
    const send = useAI && action !== 'local'
    if (busy || photoState.preparing || ((supplement || retry) && !send) || (retry && !scope)) return
    const { scope: next, selected, images, lostImage } = prepareCalendarSubmission({
      workspace: vaultKey, prior: retry || repeat || supplement || (scope?.needsSource && sentence === agentJob?.text) ? scope : undefined, retry, supplement, text: sentence,
      choice, selectedOnly: limited, omit, share, selection, selectedTasks: resolved.allSelectedTasks, allTasks,
      autoLocation: meteorPrefs.autoLocation, photos: photoState.photos, zone,
    })
    if (lostImage) { photoState.setPhotoError(intakeCopy.missingImage); return }
    if (!sentence && !images?.length && !next.needsSource) return
    if (supplement) setText(sentence)
    setExecError(''); photoState.setPhotoError(''); photoState.setImagesUnsupported(false)
    if (!send && !next.needsSource && outcome?.mode === 'create' && !supplement) {
      const changed = reminderChange(sentence, outcome.drafts, capturePrefs(user.id).defaultMinutes)
      if (changed) { setOutcome({ ...outcome, drafts: changed, disclosure: '仅在本机调整提醒' }); return }
    }
    const prior = retry || repeat ? agentJob?.previous : outcome
    const pendingReminders = send && !supplement && !images?.length && scope && prior?.mode === 'create' && prior.source === 'ai' &&
      prior.drafts.length && prior.drafts.every(t => t.due.includes('T') && !t.needsAnswer)
      ? { drafts: prior.drafts, defaultMinutes: capturePrefs(user.id).defaultMinutes } : undefined
    startCalendarAgentJob({
      userId: user.id, text: sentence, hasImages: !!images?.length, usedAI: send && !next.needsSource, originRoute: route, scope: next,
      run: ({ signal, onJobId, onPhase }) => next.needsSource ? Promise.resolve<CalendarAgentOutcome>({
        mode: 'clarify', source: 'local', requestMode: next.mode, rawInput: sentence, suggestedDays: [], draftTitle: '',
        question: '原先选中的日程已完成或不再可用。请重新选择日程，或粘贴要整理的内容。',
        actions: next.share ? ['choose_source', 'paste'] : ['paste'],
      }) : planCalendarAgentRequest({
        text: sentence, images, pendingReminders, useAI: send, connection: access.connection, zone,
        omitMemory, modeChoice: next.mode, sourceProvided: next.sourceProvided, shareCandidates: next.share,
        selectedDays: next.selectedDays, selectedTasks: selected, allTasks: liveTasks ?? [], projects, labels, places, memberships,
        visibleFrom: next.visibleFrom, visibleTo: next.visibleTo, autoLocation: next.autoLocation,
        locationContext, omitNotesAndLocation: next.omit, selectedOnly: next.selectedOnly, signal, onJobId, onPhase,
      }),
    })
  }

  async function handleConfirmWorkflow() {
    if (!outcome || outcome.mode !== 'workflow' || busy) return
    setExecuting(true)
    setExecError('')
    try {
      const count = await executeCalendarWorkflow(outcome.workflow, zone)
      photoState.clear()
      setOutcome(null)
      setText('')
      if (count > 0) showBulkToast(calendarUpgradeCopy.workflowExecutedToast(count), null)
    } catch (err) {
      setExecError(err instanceof Error ? err.message : '执行失败，已保留原数据，请重新预览后再试。')
    } finally {
      setExecuting(false)
    }
  }

  async function handleRollback() {
    if (busy) return
    setExecuting(true)
    try {
      const ok = await rollbackCalendarWorkflow()
      if (ok) showBulkToast(calendarUpgradeCopy.rollbackDoneToast, null)
    } finally {
      setExecuting(false)
    }
  }

  async function handleConfirmCreate(tasksToSave?: CaptureTask[]) {
    const current = tasksToSave ?? (outcome?.mode === 'create' ? outcome.drafts : [])
    const list = current.filter(t => !t.needsAnswer)
    if (!list.length || list.some((d) => captureError(d)) || busy) return
    setExecuting(true)
    try {
      const saved = await saveCapture(list)
      if (outcome?.mode === 'create' && list.length < current.length) {
        setOutcome({ ...outcome, drafts: current.filter(t => t.needsAnswer) }); showBulkToast(saved.label, saved.undoId); return
      }
      photoState.clear()
      setOutcome(null)
      setText('')
      showBulkToast(saved.label, saved.undoId)
    } finally {
      setExecuting(false)
    }
  }

  const activeText = scope ? agentJob?.text || text : text
  const mode = outcome?.requestMode ?? scope?.mode ?? requestMode
  const allowedIds = new Set(scope?.selectedIds ?? resolved.allSelectedTasks.map(t => t.id))
  const existing = (liveTasks ?? []).filter(t => !t.deleted_at && (!(selectedOnly || !!scope?.selectedIds.length) || allowedIds.has(t.id) || (!!t.series_id && allowedIds.has(t.series_id))))
  const question = outcome?.question && (outcome.actions?.length || outcome.mode === 'create') ? outcome.question : ''
  const planning = running && agentJob?.usedAI && mode === 'plan' && scope?.workspace === vaultKey
  const preview = outcome && !question && !outcome.failed && outcome.source === 'ai' && outcome.mode !== 'workflow' && outcome.mode !== 'clarify'
  const manual = () => setOutcome({ mode: 'create', source: 'local', drafts: [{ title: text.trim().slice(0, 180), project: '', notes: '', due: selection.selectedDays[0] || '', reminderMinutes: null, urgent: false }] })
  return (
    <div className="mt-entry-wrap mt-agent-wrap" data-testid="meteor-calendar-agent-bar">
      <CalendarActionStatus rollback={rollback} execError={execError} busy={busy} onRollback={() => void handleRollback()} />
      <div className="mt-intake-calendar">
      {agentJob?.status === 'error' && (!agentJob.scope || scope) && <div className="mt-agent-card">
        <p role="alert" className="mt-late">{agentJob.error}</p><div className="mt-intake-actions">
          {agentJob.previous && <button type="button" onClick={() => setOutcome(agentJob.previous!)}>{intakeCopy.restoring}</button>}
          {useAI && <button type="button" onClick={() => handleSubmit(undefined, 'retry')}>{intakeCopy.retry}</button>}
          <button type="button" onClick={manual}>{intakeCopy.manual}</button>
          {!photoState.photos.length && independentText(text) && <button type="button" onClick={() => handleSubmit(undefined, 'local')}>{intakeCopy.local}</button>}
        </div></div>}
      {question && outcome && <div className="mt-agent-card"><MaterialQuestion key={JSON.stringify([activeText, question])} question={question} actions={outcome.actions || ['reply']} replies={outcome.quickReplies}
        text={activeText} source={outcome.questionSource ?? outcome.source} mode={mode} disclosure={outcome.disclosure} lockedQuick={activeChoice === 'quick'} photos={photoState} busy={busy} enabled={useAI} existing={scope?.needsSource ? allTasks : existing} zone={zone} showPhotos={false} share={share && scope?.share !== false && activeChoice !== 'quick'}
        submit={v => handleSubmit(v)} close={() => setOutcome(null)} /></div>}
      {(preview || planning) && <ReviewInsights isShared={t => !!t.project_id && !!memberships?.has(t.project_id)} rules={omitMemory ? [] : rules} mode={mode} drafts={outcome?.mode === 'create' ? outcome.drafts : []} existing={mode === 'quick' ? [] : existing}
        places={places} zone={zone} text={activeText} selectedDay={scope?.day} disclosure={outcome?.disclosure} effort={outcome?.effort}
        travel={!planning && !hideLocation && !!scope?.share} canEditExisting={t => !busy && canEditTask(t, memberships)}
        onChange={(idx, next) => setOutcome(cur => cur?.mode === 'create' ? { ...cur, drafts: cur.drafts.map((d, i) => i === idx ? next : d) } : cur)} />}
      <AgentOutcomeCards
        outcome={question && outcome?.mode === 'clarify' ? null : outcome}
        setOutcome={setOutcome}
        locationContext={{ ...locationContext, disableRemote: hideLocation }}
        zone={zone}
        busy={busy}
        onConfirmWorkflow={() => void handleConfirmWorkflow()}
        onConfirmCreate={(list) => void handleConfirmCreate(list)}
      />

      {mode === 'plan' && outcome?.mode === 'answer' && useAI && <MaterialQuestion key={activeText} text={activeText} question={intakeCopy.continuePlan}
        actions={['reply']} replies={outcome.quickReplies} photos={photoState} busy={busy} enabled existing={existing} zone={zone} showPhotos={false}
        submit={v => handleSubmit({ ...v, textOnly: true })} />}
      </div>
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

      <MeteorPhotoStrip
        photos={photoState.photos}
        busy={busy}
        preparing={photoState.preparing}
        photoError={photoState.photoError}
        imagesUnsupported={photoState.imagesUnsupported}
        needAIWarning={photoState.photos.length > 0 && !useAI}
        onRemove={photoState.remove}
        onClearAll={photoState.clear}
      />

      <AgentComposeBox
        text={text}
        setText={setText}
        placeholder={placeholder}
        busy={busy || photoState.preparing}
        running={!!running}
        photoCount={photoState.photos.length}
        onAddPhotos={(files) => void photoState.addFiles(files)}
        onSubmit={() => handleSubmit()}
        onStop={() => stopCalendarAgentJob(user.id)}
      />

      {requestMode === 'plan' && <PlanningMemory rules={rules} text={text} day={selection.selectedDays[0]} zone={zone} omit={omitMemory}
        onChange={setOmitMemory} share={share && useAI} busy={busy} />}
      <AgentEntryFooter
        intakeChoice={choice} chooseMode={chooseMode} limit={!share || requestMode === 'quick' ? 0 : requestMode === 'plan' ? 12 : 5}
        access={access}
        useAI={useAI}
        busy={busy}
        reconnecting={reconnecting}
        photoCount={photoState.photos.length}
        selectedCount={resolved.totalTasks}
        totalTaskCount={allTasks.length}
        selectedOnly={limited}
        omitNotesAndLocation={omitNotesAndLocation}
        onChangeSelectedOnly={setSelectedOnly}
        onChangeOmitNotes={setOmitNotesAndLocation}
      />
    </div>
  )
}

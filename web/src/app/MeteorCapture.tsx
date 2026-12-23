// The composer never sends keystrokes. A submission may use AI only on an
// available, consented account. The separate review owns the one write action.
import * as words from './meteor/messages'
import * as smart from './meteor/smartMessages'
import { Suspense, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { instantToLocalDue, viewerZone } from '../lib/dates'
import { withoutArchived } from '../lib/dayLists'
import { useEncryption } from '../lib/e2ee'
import { lazy } from '../lib/lazy'
import { useLiveTasks } from '../lib/liveTasks'
import { useLivePlaces } from '../lib/locations'
import { useLabels, useMembershipMapOrLoading, useProjectsLoaded, useWorkspaceState } from '../lib/localData'
import {
  DestinationChanged,
  TargetChanged,
  applyCapturePlan,
  captureDue,
  captureError,
  capturePrefs,
  resolveCaptureReminder,
  saveCapturePrefs,
  saveShareCandidatesPref,
  shareCandidatesPref,
  type CapturePrefs,
  type CaptureWriteScope,
} from '../lib/meteorCapture'
import {
  inferLocationContext,
  toServerLocationContext,
  type InferredLocationContext,
} from '../lib/meteorLocations'
import {
  analyzeDraftBatch,
  refreshEditedDraft,
  selectUpdateTarget,
  shortlistCandidatesForAI,
  type MatchSnapshot,
  type ReviewedDraft,
} from '../lib/meteorMatch'
import { useMeteorPrefs, writeMeteorPrefs } from '../lib/meteorPrefs'
import { useNoteRows } from '../lib/noteRows'
import {
  defaultCaptureReminderAt,
  dismissReminderGuide,
  needsReminderGuide,
  reminderScopePref,
  saveReminderScopePref,
  type ReminderMode,
  type ReminderScope,
} from '../lib/meteorReminders'
import { focusMeteorInput, meteorPrefill, meteorRequest, meteorSelection, meteorTarget } from '../lib/meteorRequest'
import { createReview, type Destination } from '../lib/meteorReview'
import { visibleProjects } from '../lib/projects'
import { isReusable } from '../lib/reusable'
import { canEditTask } from '../lib/sharing'
import type { Route } from './router'
import type { Task, User } from '../lib/types'
import { parseCapture, type CaptureDraftSummary, type CaptureTask, type CaptureTurn } from '../meteor/parse'
import { Button, Dialog, DialogFooter, ErrorText, Field, Icon, IconButton, Input, Select, Switch, Textarea } from '../ui'
import CaptureCards from './meteor/CaptureCards'
import { MAX_CAPTURE_ROUNDS, type CaptureRound } from './meteor/CaptureRoundPanel'
import DraftLocationBar from './meteor/DraftLocationBar'
import { resolveInitialReminderAt } from './meteor/DraftReminderBar'
import { markMeteorWorkDirty } from './meteor/dirtyGuard'
import { mapsCopy, scopedAiCopy } from './meteor/r25Copy'
import { photoVaultKey, readPhotoVault, writePhotoVaultText } from './meteor/meteorPhotoVault'
import { useMeteorPhotos } from './meteor/MeteorPhotoStrip'
import { r31Copy } from './meteor/r31Copy'
import RecurrenceRuleEditor from './meteor/RecurrenceRuleEditor'
import { collabLabels, inlineHints, modeLabels, scopeFullLabels } from './meteor/reminderCopy'
import { allWaitCategories, DEFAULT_WAIT_GROUP, resolveWaitGroupId } from '../lib/meteorWaitlist'
import { captureExtraCopy } from './meteor/waitlistCopy'
import { refreshCaptureAccess, useCaptureAccess } from './meteor/useCaptureAccess'
import { targetChoices } from './meteor/targets'
import { showBulkToast } from './bulk/toastStore'
import { QUICK_ADD_DRAFT_KEYS, readQuickAddDraft, writeQuickAddDraft } from './quickadd/draft'

const ReminderGuideModal = lazy(() => import('./meteor/ReminderGuideModal'))

const categories = ['科研', '教学', '学习', '工作', '生活', '其他']
const example = '明天下午三点开组会，提前半小时用闹钟提醒我，备注带上实验数据。周五提交论文。'
const presets = [0, 5, 10, 15, 30, 60, 1440]

function extractKeyword(title: string): string {
  const clean = title.trim().replace(/[，,。；;：:！!？?\s]+/g, '')
  return clean.slice(0, Math.min(clean.length, 6))
}

function Preferences({
  value,
  change,
  autoLocation,
  onAutoLocationChange,
  shareCandidates,
  encrypted,
  onShareCandidatesChange,
}: {
  value: CapturePrefs
  change: (p: CapturePrefs) => void
  autoLocation: boolean
  onAutoLocationChange: (enabled: boolean) => void
  shareCandidates: boolean
  encrypted: boolean
  onShareCandidatesChange: (enabled: boolean) => void
}) {
  return <details className="rounded-control border border-default px-3 py-2">
    <summary className="cursor-pointer text-body font-medium">{words.preferences}</summary>
    <div className="mt-3 space-y-3">
      <Switch label={words.autoLabel} checked={value.autoClassify}
        onChange={(autoClassify) => change({ ...value, autoClassify })} />
      <Switch label={mapsCopy.autoLocationLabel} checked={autoLocation}
        onChange={onAutoLocationChange} />
      <Field label={words.defaultReminder}>
        <Select value={value.defaultMinutes ?? ''} onChange={(e) => change({
          ...value, defaultMinutes: e.target.value === '' ? null : Number(e.target.value),
        })}>
          <option value="">{words.noReminder}</option>
          {presets.map((n) => <option key={n} value={n}>{n === 0 ? words.atTime : n === 1440 ? smart.leadOneDay : smart.leadMinutesOption(n)}</option>)}
        </Select>
      </Field>
      <Switch label={words.defaultAlarm} checked={value.defaultUrgent} disabled={value.defaultMinutes === null}
        onChange={(defaultUrgent) => change({ ...value, defaultUrgent })} />
      <Switch label={smart.shareCandidates} checked={!encrypted && shareCandidates} disabled={encrypted}
        onChange={onShareCandidatesChange} />
      <p className="text-meta text-muted">{encrypted ? smart.shareCandidatesEncrypted : smart.shareCandidatesHint}</p>
    </div>
  </details>
}

function ReminderPreview({ task }: { task: CaptureTask }) {
  if (captureError(task)) return null
  const resolved = resolveCaptureReminder(task)
  if (!resolved.at || resolved.ms === null) return null
  const due = captureDue(task.due, task.zone)
  const when = instantToLocalDue(resolved.ms, due?.tz ?? task.zone)
  return <p className="text-meta text-muted">
    {task.urgent ? smart.alarmShort : smart.notifyShort} · {when.date} {when.time}{words.zoneName(due?.tz ?? task.zone)}
    {resolved.ms <= Date.now() && <span className="text-danger">{' ' + words.pastReminder}</span>}
  </p>
}

function TaskEditor({
  task,
  index,
  userId,
  choices,
  locationContext,
  writeScope,
  change,
  remove,
  rememberedRules,
  onRememberCategory,
  onSelectMode,
  onOpenGuide,
}: {
  task: CaptureTask
  index: number
  userId: string
  choices: string
  locationContext: InferredLocationContext
  writeScope?: CaptureWriteScope
  change: (patch: Partial<CaptureTask>) => void
  remove: () => void
  rememberedRules?: Record<string, string>
  onRememberCategory?: (keyword: string, category: string) => void
  onSelectMode?: (mode: ReminderMode) => void
  onOpenGuide?: (view: 'guide' | 'tutorial', mode?: ReminderMode) => void
}) {
  const [date, time = ''] = task.due.split('T')
  const meteorPrefs = useMeteorPrefs()
  const projects = useProjectsLoaded(), memberships = useMembershipMapOrLoading()
  const available = projects && memberships ? visibleProjects(projects).filter(p => {
    if (isReusable(p) || !canEditTask({ project_id: p.id }, memberships)) return false
    if (writeScope?.kind === 'project') return p.id === writeScope.projectId
    if (writeScope?.kind === 'collab') return memberships.has(p.id)
    return true
  }) : []
  const projectLocked = writeScope?.kind === 'project'
  const collabOnly = writeScope?.kind === 'collab'
  const members = task.projectId && memberships?.get(task.projectId)?.members
  const missing = task.projectId && !available.some(p => p.id === task.projectId)
  const resolved = resolveCaptureReminder(task)
  const isRecurring = !!task.recurrence?.trim()
  const activeLead = task.reminderMinutes ?? 0
  const mode: 'none' | 'notify' | 'alarm' = isRecurring
    ? (task.reminderMinutes === null && !task.reminderAt?.trim() ? 'none' : task.urgent ? 'alarm' : 'notify')
    : (resolved.at === null ? 'none' : task.urgent ? 'alarm' : 'notify')
  const [remDate = '', remTime = ''] = (resolved.at ?? '').split('T')
  const scope: ReminderScope = task.reminderScope ?? reminderScopePref(userId)
  const error = captureError(task, writeScope)
  const keyword = extractKeyword(task.title)
  const cat = task.project.trim()
  const canRemember = !!onRememberCategory && !!keyword && !!cat && rememberedRules?.[keyword] !== cat

  return <fieldset className="min-w-0 space-y-3 border-t border-default py-4">
    <div className="flex items-center gap-2">
      <span className="text-meta tabular-nums text-muted">{index + 1}</span>
      <Field label={words.taskName} hideLabel className="min-w-0 flex-1">
        <Input value={task.title} required className="font-medium" onChange={(e) => change({ title: e.target.value })} />
      </Field>
      <IconButton icon="x" label={smart.removeDraftAria(index + 1)} onClick={remove} />
    </div>
    <div className="grid grid-cols-2 gap-3">
      <Field label={words.date} className="min-w-0"><Input type="date" className="min-w-0" value={date} onChange={(e) => {
        const next = e.target.value
        change(next ? { due: time ? next + 'T' + time : next } : { due: '', ...(task.reminderAt ? {} : { reminderMinutes: null, urgent: false }) })
      }} /></Field>
      <Field label={words.time + words.zoneName(task.zone)} className="min-w-0">
        <Input type="time" className="min-w-0" disabled={!date} value={time}
          onChange={(e) => change({ due: e.target.value ? date + 'T' + e.target.value : date })} />
      </Field>
      <Field label={words.reminder}>
        <Select value={mode} onChange={(e) => {
          const val = e.target.value
          if (val === 'none') {
            change({ reminderMinutes: null, reminderAt: undefined, urgent: false })
            return
          }
          const nextMode: ReminderMode = val === 'alarm' ? 'urgent' : 'normal'
          if (isRecurring) {
            change({
              reminderMinutes: task.reminderMinutes ?? 15,
              reminderAt: undefined,
              urgent: nextMode === 'urgent',
              reminderScope: scope,
            })
          } else {
            change({
              reminderMinutes: null,
              reminderAt: resolveInitialReminderAt(task, Date.now()),
              urgent: nextMode === 'urgent',
              reminderScope: scope,
            })
          }
          onSelectMode?.(nextMode)
        }}>
          <option value="none">{modeLabels.none}</option>
          <option value="notify">{modeLabels.normal}</option>
          <option value="alarm">{modeLabels.urgent}</option>
        </Select>
      </Field>
      <Field label={inlineHints.reminderScopeAria}>
        <Select disabled={mode === 'none'} value={scope} onChange={(e) => {
          const next = e.target.value === 'device' ? 'device' : 'sync'
          saveReminderScopePref(userId, next)
          change({ reminderScope: next })
        }}>
          <option value="sync">{scopeFullLabels.sync}</option>
          <option value="device">{scopeFullLabels.device}</option>
        </Select>
      </Field>
      {mode !== 'none' && (isRecurring ? (
        <Field label={r31Copy.relativeLeadAria} className="col-span-2 min-w-0">
          <Select
            value={r31Copy.relativeLeadPresets.some((p) => p.value === activeLead) ? String(activeLead) : 'custom'}
            onChange={(e) => {
              const n = Number(e.target.value)
              if (Number.isInteger(n) && n >= 0) change({ reminderMinutes: n, reminderAt: undefined })
            }}
          >
            {!r31Copy.relativeLeadPresets.some((p) => p.value === activeLead) && (
              <option value="custom">{r31Copy.relativeLeadShort(activeLead)}</option>
            )}
            {r31Copy.relativeLeadPresets.map((p) => (
              <option key={p.value} value={String(p.value)}>{p.label}</option>
            ))}
          </Select>
        </Field>
      ) : <>
        <Field label={inlineHints.reminderDateAria} className="min-w-0">
          <Input type="date" className="min-w-0" value={remDate} onChange={(e) => {
            if (!e.target.value) return
            const fallbackTime = defaultCaptureReminderAt(Date.now(), task.zone || viewerZone()).split('T')[1] || '09:00'
            change({ reminderMinutes: null, reminderAt: `${e.target.value}T${remTime || fallbackTime}` })
          }} />
        </Field>
        <Field label={inlineHints.reminderTimeAria} className="min-w-0">
          <Input type="time" className="min-w-0" value={remTime} onChange={(e) => {
            if (!e.target.value) return
            const fallbackDate = defaultCaptureReminderAt(Date.now(), task.zone || viewerZone()).split('T')[0]
            change({ reminderMinutes: null, reminderAt: `${remDate || fallbackDate}T${e.target.value}` })
          }} />
        </Field>
      </>)}
    </div>
    {date && (
      <RecurrenceRuleEditor
        compact
        value={task.recurrence}
        dueDate={date}
        onChange={(nextRec) =>
          change({
            recurrence: nextRec ?? undefined,
            ...(!nextRec ? { weekParity: undefined } : {}),
            ...(nextRec && task.reminderAt ? { reminderMinutes: task.reminderMinutes ?? 15, reminderAt: undefined } : {}),
          })
        }
      />
    )}
    {mode !== 'none' && onOpenGuide && (
      <div className="flex items-center justify-between gap-2">
        <ReminderPreview task={task} />
        <button type="button" className="mt-chip" onClick={() => onOpenGuide('guide', mode === 'alarm' ? 'urgent' : 'normal')}>
          <Icon name="circle-help" size={13} />{inlineHints.guideTrigger}
        </button>
      </div>
    )}
    {mode !== 'none' && !onOpenGuide && <ReminderPreview task={task} />}
    <Field label={words.deadline}><Input type="date" value={task.deadline ?? ''} onChange={e => change({ deadline: e.target.value })} /></Field>
    {!date && <Field label={captureExtraCopy.waitGroupLabel}>
      <Select aria-label={captureExtraCopy.waitGroupAria} value={resolveWaitGroupId(task.waitGroup, meteorPrefs)} onChange={e => change({ waitGroup: e.target.value })}>
        {allWaitCategories(meteorPrefs).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
      </Select>
    </Field>}
    {task.deadline && date > task.deadline && <p className="mt-late">{words.lateSchedule}</p>}
    {(!!available.length || !!task.projectId || collabOnly) && <div className="grid grid-cols-2 gap-3">
      <Field label={words.project} className="min-w-0">
        <Select disabled={projectLocked} value={task.projectId ?? ''} onChange={e => {
          const id = e.target.value
          const isShared = !!id && !!memberships?.has(id)
          change({ projectId: id || undefined, shared: isShared, assigneeId: undefined, ...(!isShared ? { collabUrgentPush: false } : {}) })
        }}>
          {!projectLocked && <option value="">{collabOnly ? scopedAiCopy.collabChooseProjectOption : words.personalProject}</option>}
          {missing && <option value={task.projectId} disabled>{words.chooseAgain}</option>}
          {available.map(p => <option key={p.id} value={p.id}>{memberships?.has(p.id) ? smart.sharedPrefix : ''}{p.name}</option>)}
        </Select>
      </Field>
      <Field label={words.assignee} className="min-w-0">
        <Select disabled={!members} value={task.assigneeId ?? ''} onChange={e => change({ assigneeId: e.target.value || undefined })}>
          <option value="">{members ? words.unclaimed : smart.selfAssignee}</option>
          {members && members.map(m => <option key={m.userId} value={m.userId}>{m.name || m.email}</option>)}
        </Select>
      </Field>
    </div>}
    {task.shared && <Field label={collabLabels.heading}>
      <Select value={task.collabUrgentPush ? 'urgent' : 'normal'} onChange={e => change({ collabUrgentPush: e.target.value === 'urgent' })}>
        <option value="normal">{collabLabels.normal}</option>
        <option value="urgent">{collabLabels.urgent}</option>
      </Select>
    </Field>}
    {task.shared && <p className="mt-note">{words.shareHint}</p>}
    <DraftLocationBar task={task} locationContext={locationContext} busy={false} onChange={change} />
    <div className="grid gap-3 sm:grid-cols-3">
      <Field label={words.category}><Input list={choices} maxLength={48} placeholder={words.uncategorized} value={task.project}
        onChange={(e) => change({ project: e.target.value })} /></Field>
      <Field label={words.note} className="sm:col-span-2">
        <Textarea rows={1} className="min-h-0 resize-y" placeholder={words.optional} value={task.notes} onChange={(e) => change({ notes: e.target.value })} />
      </Field>
    </div>
    {canRemember && <button type="button" className="mt-chip" onClick={() => onRememberCategory(keyword, cat)}>
      <Icon name="sparkles" size={13} />{smart.rememberCategory(cat)}
    </button>}
    <Field label={smart.waitingForLabel}>
      <Input maxLength={80} placeholder={smart.waitingForPlaceholder} value={task.waitingFor ?? ''}
        onChange={(e) => change({ waitingFor: e.target.value })} />
    </Field>
    <Switch label={smart.fixedDateLabel} checked={!!task.fixedDate}
      onChange={(fixedDate) => change({ fixedDate })} />
    {error && <ErrorText>{error}</ErrorText>}
  </fieldset>
}

function ModalCaptureDialog({
  userId,
  text,
  setText,
  setError,
  preview,
  busy,
  ready,
  canAI,
  privacy,
  error,
  choices,
  locationContext,
  suggestions,
  preferences,
  rememberedRules,
  onRememberCategory,
  parse,
  save,
  revise,
  close,
}: {
  userId: string
  text: string
  setText: (v: string) => void
  setError: (e: string) => void
  preview: { tasks: CaptureTask[]; source: 'ai' | 'local'; warning?: string } | null
  busy: 'parse' | 'save' | null
  ready: boolean
  canAI: boolean
  privacy: string
  error: string
  choices: string
  locationContext: InferredLocationContext
  suggestions: ReactNode
  preferences: ReactNode
  rememberedRules: Record<string, string>
  onRememberCategory: (k: string, c: string) => void
  parse: (useAI: boolean) => void
  save: () => void
  revise: (tasks: CaptureTask[]) => void
  close: () => void
}) {
  const [guideModal, setGuideModal] = useState<{ view: 'guide' | 'tutorial'; mode?: ReminderMode } | null>(null)
  return <><Dialog title={preview ? smart.confirmDialogTitle(preview.tasks.length) : words.capture} testId="meteor-capture"
    size="lg" onClose={close} dismissable={!text && !busy} onEscape={preview ? () => revise([]) : close}>
    {!preview ? <div className="space-y-4">
      <Field label={words.prompt}>
        <Textarea data-autofocus rows={5} value={text} placeholder={example} disabled={!!busy}
          onChange={(e) => { setText(e.target.value); setError('') }} />
      </Field>
      <div className="flex items-center justify-between gap-2">
        <Button variant="ghost" size="sm" icon="sparkles" disabled={!!text || !!busy} onClick={() => setText(example)}>{words.example}</Button>
        <span className={'text-meta tabular-nums ' + (text.length > 2000 ? 'text-danger' : 'text-muted')}>{text.length} / 2000</span>
      </div>
      {preferences}
      <p className="text-meta text-muted">{privacy}</p>
      <DialogFooter>
        <Button variant={canAI ? 'secondary' : 'primary'} disabled={!ready} onClick={() => parse(false)}>{words.local}</Button>
        {canAI && <Button variant="primary" icon="sparkles" disabled={!ready} onClick={() => parse(true)}>{busy === 'parse' ? words.parsing : words.ai}</Button>}
      </DialogFooter>
    </div> : <div>
      {suggestions}
      <p role="status" className="mb-3 text-meta text-muted">
        {preview.source === 'ai' ? words.aiComplete : words.localComplete} · {words.reviewHint}{preview.warning}
      </p>
      {preview.tasks.map((task, index) => <TaskEditor key={index} task={task} index={index} userId={userId} choices={choices}
        locationContext={locationContext}
        rememberedRules={rememberedRules}
        onRememberCategory={onRememberCategory}
        onSelectMode={(m) => { if (needsReminderGuide(userId, m)) setGuideModal({ view: 'guide', mode: m }) }}
        onOpenGuide={(v, m) => setGuideModal({ view: v, mode: m })}
        remove={() => revise(preview.tasks.filter((_, i) => i !== index))}
        change={(patch) => revise(preview.tasks.map((t, i) => i === index ? { ...t, ...patch } : t))} />)}
      {preview.tasks.some((t) => t.urgent && (t.reminderMinutes !== null || !!t.reminderAt?.trim())) && <p className="mb-3 flex items-start gap-2 text-meta text-muted">
        <Icon name="bell" size="sm" />{words.alarmHint}
      </p>}
      <DialogFooter className="sticky bottom-0 z-raised -mx-4 border-t border-soft bg-surface px-4 pt-3 pb-[max(0.75rem,var(--safe-bottom))]">
        <Button variant="ghost" onClick={() => revise([])} disabled={!!busy}>{words.backToInput}</Button>
        <Button variant="primary" disabled={!!busy || preview.tasks.some((t) => !!captureError(t))} onClick={save}>{busy === 'save' ? words.adding : words.confirm}</Button>
      </DialogFooter>
    </div>}
    {error && <ErrorText className="mt-3" size="body">{error}</ErrorText>}
  </Dialog>
  {guideModal && <Suspense fallback={null}><ReminderGuideModal initialView={guideModal.view} mode={guideModal.mode} onClose={(perm) => {
    if (guideModal.view === 'guide' && guideModal.mode) dismissReminderGuide(userId, guideModal.mode, perm)
    setGuideModal(null)
  }} /></Suspense>}</>
}

type ReviewedState = {
  preview: { tasks: CaptureTask[]; source: 'ai' | 'local'; warning?: string }
  items: ReviewedDraft[]
  refToTaskId?: Map<string, string>
}

function resolveRouteScope(inline: boolean, route: Route | undefined, projectId?: string, projectName?: string): {
  writeScope: CaptureWriteScope
  placeholderText?: string
  scopeBadge?: string
} {
  if (!inline || !route) return { writeScope: { kind: 'all' } }
  if (route.view === 'project' && projectId) {
    return {
      writeScope: { kind: 'project', projectId },
      placeholderText: scopedAiCopy.projectPlaceholder(projectName || words.project),
      scopeBadge: scopedAiCopy.projectScopeBadge(projectName || words.project),
    }
  }
  if (route.view === 'assigned') {
    return {
      writeScope: { kind: 'collab' },
      placeholderText: scopedAiCopy.collabPlaceholder,
      scopeBadge: scopedAiCopy.collabScopeBadge,
    }
  }
  return { writeScope: { kind: 'all' } }
}

function mapParsedTasksForScope(
  tasks: CaptureTask[],
  rawInput: string,
  target: Destination,
  writeScope: CaptureWriteScope,
  personalList: { id: string; name: string }[],
  writableSharedProjects: { id: string; name: string }[],
  defaultCollabProject: { id: string; name: string } | undefined,
  memberships: Map<string, unknown> | null | undefined,
  defaultScopePref: ReminderScope,
): CaptureTask[] {
  return tasks.map(task => {
    const matchedPersonal = !target.projectId && writeScope.kind === 'all' && task.targetProject
      ? personalList.find(p => p.name === task.targetProject)
      : undefined
    const matchedCollab = !target.projectId && writeScope.kind === 'collab'
      ? (writableSharedProjects.find(p => rawInput.includes(p.name)) ?? defaultCollabProject)
      : undefined
    const resolvedProjId = writeScope.kind === 'project'
      ? writeScope.projectId
      : target.projectId ?? matchedCollab?.id ?? matchedPersonal?.id
    const resolvedShared = writeScope.kind === 'project'
      ? !!memberships?.has(writeScope.projectId)
      : resolvedProjId ? !!memberships?.has(resolvedProjId) : false
    return {
      ...task,
      project: target.label || task.project,
      projectId: resolvedProjId,
      shared: resolvedShared,
      assigneeId: target.projectId ? target.assigneeId : undefined,
      waitGroup: !task.due ? (task.waitGroup || DEFAULT_WAIT_GROUP) : task.waitGroup,
      reminderScope: task.reminderScope ?? defaultScopePref,
    }
  })
}

function toDraftSummaries(tasks: readonly CaptureTask[]): CaptureDraftSummary[] {
  return tasks.slice(0, 60).map(t => ({
    title: t.title,
    ...(t.due ? { due: t.due } : {}),
    ...(t.deadline ? { deadline: t.deadline } : {}),
    ...(t.recurrence ? { recurrence: t.recurrence } : {}),
    ...(t.weekParity ? { weekParity: t.weekParity } : {}),
    ...(t.project ? { project: t.project } : {}),
    ...(t.notes ? { notes: t.notes } : {}),
    reminderMinutes: t.reminderMinutes,
    ...(t.urgent ? { urgent: true } : {}),
  }))
}

async function executeSaveCapturePlan({
  reviewed,
  preview,
  adoptedRound,
  scopeKey,
  refToTaskId,
  writeScope,
  sheet,
  inline,
  capture,
  setReviewedState,
  onFinished,
}: {
  reviewed: ReviewedDraft[]
  preview: { tasks: CaptureTask[]; source: 'ai' | 'local'; warning?: string }
  adoptedRound?: number
  scopeKey?: string
  refToTaskId?: Map<string, string>
  writeScope: CaptureWriteScope
  sheet: { value: string; notes?: string | null } | null
  inline: boolean
  capture: ReturnType<typeof createReview>
  setReviewedState: (s: ReviewedState | null) => void
  onFinished: () => void
}) {
  const readyItems = reviewed.filter(r => r.action !== 'skip' && r.action !== 'resolve')
  const unresolvedItems = reviewed.filter(r => r.action === 'resolve')
  if (!readyItems.length && !unresolvedItems.length) {
    showBulkToast(smart.keptOriginalsToast, null)
    setReviewedState(null)
    onFinished()
    capture.change({ preview: null, text: '', saving: false, editing: null, destination: {}, error: '' })
    if (!inline) meteorRequest.set(null)
    return
  }
  if (!readyItems.length || readyItems.some(r => captureError(r.task, r.action === 'update' ? undefined : writeScope))) return
  capture.change({ saving: true, error: '' })
  try {
    const result = await applyCapturePlan(reviewed, scopeKey, refToTaskId, writeScope)
    if (sheet?.value && !sheet.notes && readQuickAddDraft(QUICK_ADD_DRAFT_KEYS.sheet)?.value === sheet.value) {
      writeQuickAddDraft(QUICK_ADD_DRAFT_KEYS.sheet, { value: '' })
    }
    if (result.undoId || result.created > 0 || result.updated > 0) {
      const toastText = adoptedRound ? smart.adoptToastPrefix(adoptedRound, result.label) : result.label
      showBulkToast(toastText, result.undoId)
    }
    if (result.remaining.length > 0) {
      const nextPreview = { ...preview, tasks: result.remaining.map(r => r.task) }
      setReviewedState({ preview: nextPreview, items: result.remaining, refToTaskId })
      capture.change({ preview: nextPreview, saving: false, editing: null, error: smart.partialRemainingHint(result.remaining.length) })
    } else {
      setReviewedState(null)
      onFinished()
      capture.change({ preview: null, text: '', saving: false, editing: null, destination: {}, error: '' })
      if (!inline) meteorRequest.set(null)
    }
  } catch (err) {
    capture.change({
      saving: false,
      error: err instanceof TargetChanged ? smart.targetChangedError :
        err instanceof DestinationChanged ? smart.destinationChangedError : smart.saveFailedError,
    })
  }
}

function useCaptureBusEffects(opts: {
  inline: boolean
  active: boolean
  hasDraft: boolean
  text: string
  target: Destination
  contextKey: string
  capture: ReturnType<typeof createReview>
  setPending: (next: { key: string; value: Destination } | null) => void
}) {
  const { inline, active, hasDraft, text, target, contextKey, capture, setPending } = opts
  const requestedTarget = meteorTarget.use()
  const prefill = meteorPrefill.use()
  useEffect(() => {
    if (inline && window.meteorDesktop?.protocol === 1) {
      void window.meteorDesktop.publish({ kind: 'draft', dirty: hasDraft }).catch(() => undefined)
    }
  }, [hasDraft, inline])
  useEffect(() => {
    if (!inline || !requestedTarget) return
    const nextDest: Destination = { ...target, targetTaskId: requestedTarget.id, targetTaskTitle: requestedTarget.title }
    if (text) capture.change({ destination: nextDest, error: '' })
    else setPending({ key: contextKey, value: nextDest })
    meteorTarget.set(null)
    requestAnimationFrame(() => focusMeteorInput())
  }, [inline, requestedTarget, text, target, contextKey, capture, setPending])
  useEffect(() => {
    if (!inline || !active || !prefill) return
    capture.change({ text: prefill, preview: null, editing: null, minimised: false, error: '' })
    meteorPrefill.set(null)
    requestAnimationFrame(() => focusMeteorInput())
  }, [inline, active, prefill, capture])
}

function useCaptureDirtyAndVault(vaultKey: string | undefined, effectiveDraftKey: string | undefined, text: string, hasDraft: boolean) {
  useEffect(() => {
    if (vaultKey) writePhotoVaultText(vaultKey, text)
  }, [vaultKey, text])

  useEffect(() => {
    const dirtyKey = `capture:${effectiveDraftKey ?? 'modal'}`
    markMeteorWorkDirty(dirtyKey, hasDraft)
    return () => markMeteorWorkDirty(dirtyKey, false)
  }, [effectiveDraftKey, hasDraft])
}

function resolveTargetDestination(
  writeScope: CaptureWriteScope,
  rawTarget: Destination,
  memberships: ReadonlyMap<string, unknown> | undefined,
  defaultCollabProject: { id: string } | undefined,
): Destination {
  if (writeScope.kind === 'project') {
    return { ...rawTarget, projectId: writeScope.projectId, shared: !!memberships?.has(writeScope.projectId) }
  }
  if (writeScope.kind === 'collab' && rawTarget.projectId && !memberships?.has(rawTarget.projectId)) {
    return { ...rawTarget, projectId: defaultCollabProject?.id, shared: defaultCollabProject ? true : undefined }
  }
  return rawTarget
}

async function runCaptureParseOrRefine(opts: {
  text: string
  instruction?: string
  baseRound?: CaptureRound
  history?: CaptureTurn[]
  useAI: boolean
  userId: string
  prefs: CapturePrefs
  target: Destination
  writeScope: CaptureWriteScope
  allWorkspaces: boolean
  options: string[]
  shareCandidates: boolean
  encrypted: boolean
  visibleTasks: readonly Task[]
  projects: ReturnType<typeof useProjectsLoaded>
  memberships: ReturnType<typeof useMembershipMapOrLoading>
  labelNames: ReadonlyMap<string, string>
  writableSharedProjects: { id: string; name: string }[]
  defaultCollabProject: { id: string; name: string } | undefined
  locationContext: InferredLocationContext
  meteorPrefs: ReturnType<typeof useMeteorPrefs>
  connection?: string
  images?: ReturnType<ReturnType<typeof useMeteorPhotos>['toWireImages']>
  signal: AbortSignal
}) {
  const {
    text, instruction, baseRound, history, useAI, userId, prefs, target, writeScope, allWorkspaces,
    options, shareCandidates, encrypted, visibleTasks, projects, memberships, labelNames,
    writableSharedProjects, defaultCollabProject, locationContext, meteorPrefs, connection, images, signal,
  } = opts
  const zone = viewerZone()
  const projectHints = prefs.autoClassify && !target.label ? allWorkspaces && useAI ? categories : options : []
  const canSendCandidates = useAI && shareCandidates && !encrypted && !allWorkspaces && visibleTasks.length > 0
  const queryText = instruction ? `${text.trim()} ${instruction}` : text.trim()
  const shortlist = canSendCandidates
    ? shortlistCandidatesForAI(queryText, visibleTasks, memberships ?? new Map(), labelNames, zone, target.targetTaskId, target.day, writeScope)
    : { candidates: [], refToTaskId: new Map<string, string>() }
  const personalList = projects && memberships && writeScope.kind === 'all'
    ? visibleProjects(projects).filter(p => !isReusable(p) && !memberships.has(p.id) && canEditTask({ project_id: p.id }, memberships))
    : []
  const personalProjectNames = !target.projectId && writeScope.kind === 'all' ? personalList.map(p => p.name) : []
  const locCtxForParse = meteorPrefs.autoLocation
    ? (useAI && shareCandidates && !encrypted ? toServerLocationContext(locationContext) : { savedPlaces: locationContext.savedPlaces })
    : undefined
  const result = await parseCapture({
    text: text.trim(),
    images,
    projects: projectHints,
    personalProjects: personalProjectNames,
    ...prefs,
    autoLocation: meteorPrefs.autoLocation,
    locationContext: locCtxForParse,
    zone,
    selectedDay: target.day,
    useAI,
    connection,
    signal,
    candidates: shortlist.candidates,
    categoryRules: meteorPrefs.categoryRules,
    ...(instruction && baseRound ? { currentDrafts: toDraftSummaries(baseRound.tasks), history, instruction } : {}),
  })
  if (signal.aborted || result.imagesUnsupported || !result.tasks.length) {
    return { result, shortlist, mapped: null as CaptureTask[] | null, analyzed: null as ReviewedDraft[] | null, warning: result.warning }
  }
  const defaultScopePref = reminderScopePref(userId)
  const rawCombined = instruction ? `${text}\n${instruction}` : text
  const mapped = mapParsedTasksForScope(result.tasks, rawCombined, target, writeScope, personalList, writableSharedProjects, defaultCollabProject, memberships, defaultScopePref)
  const collabWarn = writeScope.kind === 'collab' && writableSharedProjects.length === 0 ? scopedAiCopy.collabNoSharedWarning : undefined
  const warning = [result.warning, collabWarn].filter(Boolean).join(' ') || undefined
  const analyzed = analyzeDraftBatch(mapped, {
    rawText: text.trim(), tasks: visibleTasks, memberships: memberships ?? new Map(), labelNames, zone,
    targetTaskId: target.targetTaskId, weekendDefault: meteorPrefs.weekendDefault, writeScope,
  }, shortlist.refToTaskId)
  return { result, shortlist, mapped, analyzed, warning }
}

function buildRefinementHistory(rounds: readonly CaptureRound[], upToIndex: number): CaptureTurn[] {
  const history: CaptureTurn[] = []
  for (let i = 0; i <= upToIndex; i++) {
    const r = rounds[i]
    if (r.instruction) history.push({ role: 'user', text: r.instruction.slice(0, 600) })
    const replyText = [r.summary, r.followUp].filter(Boolean).join(' ')
    if (replyText) history.push({ role: 'assistant', text: replyText.slice(0, 600) })
  }
  return history.slice(-6)
}

function useCaptureRoundOps(opts: {
  text: string
  preview: { tasks: CaptureTask[]; source: 'ai' | 'local'; warning?: string } | null
  busy: 'parse' | 'save' | null
  refining: boolean
  reviewed: ReviewedDraft[]
  reviewedState: ReviewedState | null
  effectiveRounds: CaptureRound[]
  safeRoundIndex: number
  visibleTasks: readonly Task[]
  memberships: ReturnType<typeof useMembershipMapOrLoading>
  meteorPrefs: ReturnType<typeof useMeteorPrefs>
  scopeKey?: string
  writeScope: CaptureWriteScope
  sheet: { value: string; notes?: string | null } | null
  inline: boolean
  capture: ReturnType<typeof createReview>
  setReviewedState: (s: ReviewedState | null) => void
  setRounds: React.Dispatch<React.SetStateAction<CaptureRound[]>>
  setActiveRoundIndex: (idx: number) => void
  setRefineError: (err: string) => void
  clearRoundsOnly: () => void
  clearPhotos: () => void
}) {
  const {
    text, preview, busy, refining, reviewed, reviewedState, effectiveRounds, safeRoundIndex,
    visibleTasks, memberships, meteorPrefs, scopeKey, writeScope, sheet, inline, capture,
    setReviewedState, setRounds, setActiveRoundIndex, setRefineError, clearRoundsOnly, clearPhotos,
  } = opts

  function syncActiveRound(nextItems: ReviewedDraft[], nextPreview: { tasks: CaptureTask[]; source: 'ai' | 'local'; warning?: string }, refMap?: Map<string, string>) {
    setReviewedState({ preview: nextPreview, items: nextItems, refToTaskId: refMap })
    setRounds(cur => {
      if (!cur.length) return cur
      const idx = Math.min(safeRoundIndex, cur.length - 1)
      return cur.map((r, i) => i === idx ? { ...r, tasks: nextPreview.tasks, reviewed: nextItems } : r)
    })
    capture.change({ preview: nextPreview, error: '' })
  }

  function selectRound(index: number) {
    if (busy || refining || index < 0 || index >= effectiveRounds.length) return
    const targetRound = effectiveRounds[index]
    const nextPreview = { tasks: targetRound.tasks, source: targetRound.source, warning: targetRound.warning }
    setActiveRoundIndex(index)
    setRefineError('')
    setReviewedState({ preview: nextPreview, items: targetRound.reviewed, refToTaskId: reviewedState?.refToTaskId })
    capture.change({ preview: nextPreview, editing: null, error: '' })
  }

  function commitReviewed(nextItems: ReviewedDraft[]) {
    if (!preview || busy || refining) return
    if (!nextItems.length) { clearRoundsOnly(); setReviewedState(null); capture.change({ preview: null, error: '' }); return }
    const nextPreview = { ...preview, tasks: nextItems.map(r => r.task) }
    syncActiveRound(nextItems, nextPreview, reviewedState?.refToTaskId)
  }

  function updateReviewedItem(index: number, updater: (item: ReviewedDraft) => ReviewedDraft) {
    if (!preview || busy || refining) return
    commitReviewed(reviewed.map((item, i) => i === index ? updater(item) : item))
  }

  function handleBulkDuplicates(action: 'create' | 'skip' | 'update') {
    if (!preview || busy || refining) return
    const zone = viewerZone(), m = memberships ?? new Map()
    commitReviewed(reviewed.map(item => {
      if (item.relation !== 'duplicate') return item
      if (action === 'update' && item.matchedSnapshot && !item.matchedSnapshot.readOnly) {
        return selectUpdateTarget(item, item.matchedSnapshot, text.trim(), visibleTasks, m, zone, meteorPrefs.weekendDefault, item.noteMode)
      }
      if (action === 'create' || action === 'skip') return { ...item, action }
      return item
    }))
  }

  function handleSelectCandidate(index: number, candidate: MatchSnapshot, noteMode?: 'append' | 'replace') {
    updateReviewedItem(index, item =>
      selectUpdateTarget(item, candidate, text.trim(), visibleTasks, memberships ?? new Map(), viewerZone(), meteorPrefs.weekendDefault, noteMode ?? item.noteMode),
    )
  }

  async function save() {
    if (busy || refining || capture.read().saving || !preview) return
    const adoptedRound = effectiveRounds.length >= 2 ? effectiveRounds[safeRoundIndex]?.round : undefined
    await executeSaveCapturePlan({
      reviewed, preview, adoptedRound, scopeKey, refToTaskId: reviewedState?.refToTaskId,
      writeScope, sheet, inline, capture, setReviewedState,
      onFinished: () => {
        clearPhotos()
        clearRoundsOnly()
      },
    })
  }

  function revise(tasks: CaptureTask[]) {
    if (!preview || busy || refining) return
    if (!tasks.length) { clearRoundsOnly(); setReviewedState(null); capture.change({ preview: null, error: '' }); return }
    if (tasks.length === reviewed.length) {
      const zone = viewerZone(), m = memberships ?? new Map()
      commitReviewed(reviewed.map((item, i) => tasks[i] === item.task ? item : refreshEditedDraft(item, tasks[i], visibleTasks, m, zone, meteorPrefs.weekendDefault)))
      return
    }
    const nextPreview = { ...preview, tasks }
    const nextItems = reviewed.filter(r => tasks.includes(r.task))
    if (nextItems.length === tasks.length) syncActiveRound(nextItems, nextPreview, reviewedState?.refToTaskId)
    else { setReviewedState(null); capture.change({ preview: nextPreview, error: '' }) }
  }

  return { selectRound, updateReviewedItem, handleBulkDuplicates, handleSelectCandidate, save, revise }
}

function buildCaptureContextText(opts: {
  sharedProject: { name: string; memberCount: number } | undefined
  writeScope: CaptureWriteScope
  project: { name: string } | undefined
  target: Destination
  targetName: string | undefined
  person: { name?: string; email?: string } | undefined
  allWorkspaces: boolean
}): string {
  const { sharedProject, writeScope, project, target, targetName, person, allWorkspaces } = opts
  return [
    !sharedProject && (writeScope.kind === 'collab' ? '仅共享项目' : project?.name),
    target.targetTaskId ? smart.supplementing(target.targetTaskTitle || words.untitled) : '',
    !sharedProject && !project && target.projectId && (targetName || smart.unavailableProject),
    target.assigneeId && (person ? person.name || person.email : smart.memberChanged),
    target.day, target.label && '#' + target.label,
    allWorkspaces && !target.projectId && writeScope.kind === 'all' ? smart.defaultWorkspace : '',
  ].filter(Boolean).join(' · ')
}

function useCaptureContextData(opts: {
  inline: boolean
  route?: Route
  text: string
  destination: Destination
  labels: ReturnType<typeof useLabels>
  allTasks: ReturnType<typeof useLiveTasks>
  places: ReturnType<typeof useLivePlaces>
  noteRows: ReturnType<typeof useNoteRows>
  projects: ReturnType<typeof useProjectsLoaded>
  memberships: ReturnType<typeof useMembershipMapOrLoading>
  selected: ReturnType<typeof meteorSelection.use>
  allWorkspaces: boolean
}) {
  const { inline, route, text, destination, labels, allTasks, places, noteRows, projects, memberships, selected, allWorkspaces } = opts
  const visibleTasks = useMemo(
    () => allTasks && projects ? withoutArchived(allTasks, projects).filter(t => !t.skipped && !t.deleted_at) : [],
    [allTasks, projects],
  )
  const labelNames = useMemo(() => new Map(labels.map(l => [l.id, l.name])), [labels])
  const project = route?.view === 'project' && memberships && canEditTask({ project_id: route.id }, memberships)
    ? projects?.find(p => p.id === route.id && !p.archived && !p.deleted_at) : undefined
  const { writeScope, placeholderText, scopeBadge } = useMemo(
    () => resolveRouteScope(inline, route, project?.id, project?.name),
    [inline, route, project?.id, project?.name],
  )
  const writableSharedProjects = useMemo(
    () => projects && memberships
      ? visibleProjects(projects).filter(p => !isReusable(p) && memberships.has(p.id) && canEditTask({ project_id: p.id }, memberships))
      : [],
    [projects, memberships],
  )
  const defaultCollabProject = writeScope.kind === 'collab' && writableSharedProjects.length === 1 ? writableSharedProjects[0] : undefined
  const context: Destination = {
    day: route?.view === 'today' ? selected.day ?? undefined : route?.view === 'day' ? route.date : undefined,
    label: route?.view === 'label' ? labels.find(l => l.id === route.id)?.name : undefined,
    projectId: project?.id ?? defaultCollabProject?.id,
    shared: project ? memberships?.has(project.id) : defaultCollabProject ? true : undefined,
  }
  const contextKey = JSON.stringify(context)
  const [pending, setPending] = useState<{ key: string; value: Destination } | null>(null)
  const rawTarget = text ? destination : pending?.key === contextKey ? pending.value : context
  const target = useMemo(
    () => resolveTargetDestination(writeScope, rawTarget, memberships, defaultCollabProject),
    [writeScope, rawTarget, memberships, defaultCollabProject],
  )
  const locationContext = useMemo(
    () => inferLocationContext(visibleTasks, places, noteRows, target.day),
    [visibleTasks, places, noteRows, target.day],
  )
  const targetName = target.projectId && projects?.find(p => p.id === target.projectId)?.name
  const targetMembership = target.projectId ? memberships?.get(target.projectId) : undefined
  const person = targetMembership?.members.find(m => m.userId === target.assigneeId)
  const sharedProject = targetMembership && targetName
    ? { name: targetName, memberCount: targetMembership.members.length }
    : undefined
  const contextText = buildCaptureContextText({
    sharedProject, writeScope, project, target, targetName: targetName || undefined, person, allWorkspaces,
  })
  const options = useMemo(() => [...new Set([...categories, ...labels.map(l => l.name).filter(s => s.length <= 48)])], [labels])
  const scopedProjects = useMemo(() => {
    if (!projects) return []
    if (writeScope.kind === 'project') return projects.filter(p => p.id === writeScope.projectId)
    if (writeScope.kind === 'collab') return projects.filter(p => memberships?.has(p.id))
    return projects
  }, [projects, memberships, writeScope])
  const targets = useMemo(() => targetChoices(scopedProjects, memberships, options), [scopedProjects, memberships, options])
  return {
    visibleTasks, labelNames, writeScope, placeholderText, scopeBadge, writableSharedProjects,
    defaultCollabProject, contextKey, setPending, target, locationContext, sharedProject, contextText, options, targets,
  }
}

export default function MeteorCapture({ user, fromSheet, inline = false, scopeKey, draftKey, route, manual, active = true }: {
  active?: boolean
  user: Pick<User, 'id' | 'role'>; fromSheet: boolean; inline?: boolean; scopeKey?: string; draftKey?: string; route?: Route; manual?: () => void
}) {
  const effectiveDraftKey = draftKey ?? scopeKey
  const vaultKey = effectiveDraftKey ? photoVaultKey(user.id, effectiveDraftKey, 'capture') : undefined
  const [sheet] = useState(() => fromSheet ? readQuickAddDraft(QUICK_ADD_DRAFT_KEYS.sheet) : null)
  const [capture] = useState(() => {
    const rev = createReview(sheet?.value, user.id, effectiveDraftKey)
    const vaulted = readPhotoVault(vaultKey)
    if (!rev.read().text && vaulted?.text) rev.change({ text: vaulted.text })
    return rev
  })
  const { text, preview, editing, error, saving, destination, minimised } = useSyncExternalStore(capture.subscribe, capture.read)
  const setError = (error: string) => capture.change({ error })
  const [prefs, setPrefs] = useState(() => capturePrefs(user.id))
  const [shareCandidates, setShareCandidates] = useState(() => shareCandidatesPref(user.id))
  const [parsing, setParsing] = useState(false)
  const [refining, setRefining] = useState(false)
  const [refineError, setRefineError] = useState('')
  const [rounds, setRounds] = useState<CaptureRound[]>([])
  const [activeRoundIndex, setActiveRoundIndex] = useState(0)
  const [reviewedState, setReviewedState] = useState<ReviewedState | null>(null)
  const busy = saving ? 'save' : parsing ? 'parse' : null
  const photoState = useMeteorPhotos(!!busy || refining, vaultKey)
  const hasDraft = !!text.trim() || photoState.photos.length > 0 || !!preview || !!busy || refining
  useCaptureDirtyAndVault(vaultKey, effectiveDraftKey, text, hasDraft)
  const request = useRef<AbortController | null>(null)
  const refineReq = useRef<AbortController | null>(null)
  const choices = useId()
  const labels = useLabels(), allTasks = useLiveTasks(), places = useLivePlaces(), noteRows = useNoteRows()
  const meteorPrefs = useMeteorPrefs(), enc = useEncryption()
  const encrypted = enc.enabled || enc.recordMissing || !!enc.migration
  const access = useCaptureAccess(user)
  const { available: canAI, privacy, connection } = access
  const selected = meteorSelection.use(), state = useWorkspaceState()
  const defaultScope = inline && !state.all && state.current === state.defaultId ? state.defaultId : ''
  useLayoutEffect(() => { if (defaultScope) capture.resolveDefault(defaultScope) }, [capture, defaultScope])
  const projects = useProjectsLoaded(), memberships = useMembershipMapOrLoading()
  const {
    visibleTasks, labelNames, writeScope, placeholderText, scopeBadge, writableSharedProjects,
    defaultCollabProject, contextKey, setPending, target, locationContext, sharedProject, contextText, options, targets,
  } = useCaptureContextData({
    inline, route, text, destination, labels, allTasks, places, noteRows, projects, memberships, selected, allWorkspaces: !!state.all,
  })
  useCaptureBusEffects({ inline, active, hasDraft, text, target, contextKey, capture, setPending })

  function setText(value: string, selected?: Destination) {
    const next = selected ?? (value ? target : {})
    setPending(!value && selected ? { key: contextKey, value: selected } : null)
    capture.change({ text: value, destination: next, error: '' })
  }
  const ready = (!!text.trim() || photoState.photos.length > 0) && text.length <= 2000 && !busy && !photoState.preparing
  useEffect(() => () => { request.current?.abort(); refineReq.current?.abort() }, [])

  const reviewed = useMemo<ReviewedDraft[]>(() => {
    if (!preview) return []
    if (reviewedState && reviewedState.preview === preview) return reviewedState.items
    return analyzeDraftBatch(preview.tasks, {
      rawText: text.trim(), tasks: visibleTasks, memberships: memberships ?? new Map(), labelNames,
      zone: viewerZone(), targetTaskId: destination.targetTaskId, weekendDefault: meteorPrefs.weekendDefault,
      writeScope,
    })
  }, [preview, reviewedState, text, visibleTasks, memberships, labelNames, destination.targetTaskId, meteorPrefs.weekendDefault, writeScope])

  const effectiveRounds = useMemo<CaptureRound[]>(() => {
    if (!preview) return []
    if (rounds.length > 0) return rounds
    return [{
      round: 1,
      source: preview.source,
      warning: preview.warning,
      tasks: preview.tasks,
      reviewed,
    }]
  }, [preview, rounds, reviewed])

  const safeRoundIndex = effectiveRounds.length > 0 ? Math.min(activeRoundIndex, effectiveRounds.length - 1) : 0

  function close() {
    if (busy === 'save') return
    request.current?.abort(); setParsing(false)
    refineReq.current?.abort(); setRefining(false)
    if (!inline) meteorRequest.set(null)
  }

  function stopRefine() {
    refineReq.current?.abort()
    refineReq.current = null
    setRefining(false)
  }

  function clearRoundsOnly() {
    refineReq.current?.abort()
    refineReq.current = null
    setRefining(false)
    setRefineError('')
    setRounds([])
    setActiveRoundIndex(0)
  }

  async function parse(useAI: boolean) {
    if (!ready || (useAI && !canAI) || request.current) return
    const controller = new AbortController()
    request.current = controller; setParsing(true); setError(''); setRefineError(''); photoState.setPhotoError(''); photoState.setImagesUnsupported(false)
    try {
      const { result, shortlist, mapped, analyzed, warning } = await runCaptureParseOrRefine({
        text, useAI, userId: user.id, prefs, target, writeScope, allWorkspaces: !!state.all, options,
        shareCandidates, encrypted, visibleTasks, projects, memberships, labelNames,
        writableSharedProjects, defaultCollabProject, locationContext, meteorPrefs, connection,
        images: photoState.toWireImages(), signal: controller.signal,
      })
      if (controller.signal.aborted) return
      if (useAI && result.source === 'local') refreshCaptureAccess()
      if (result.imagesUnsupported) { photoState.setImagesUnsupported(true); return }
      if (!mapped || !analyzed) { setError(result.warning || smart.noTaskFoundError); return }
      const nextPreview = { ...result, warning, tasks: mapped }
      setRounds([{ round: 1, source: result.source, warning, followUp: result.followUp, quickReplies: result.quickReplies, tasks: mapped, reviewed: analyzed }])
      setActiveRoundIndex(0)
      setReviewedState({ preview: nextPreview, items: analyzed, refToTaskId: shortlist.refToTaskId })
      capture.change({ minimised: false, preview: nextPreview })
    } catch {
      if (!controller.signal.aborted) setError(smart.parseFailedError)
    } finally {
      if (request.current === controller) request.current = null
      if (!controller.signal.aborted) setParsing(false)
    }
  }

  async function refine(instruction: string) {
    const clean = instruction.trim()
    const baseRound = effectiveRounds[safeRoundIndex]
    if (!clean || busy || refining || !canAI || !preview || !baseRound || effectiveRounds.length >= MAX_CAPTURE_ROUNDS || refineReq.current) return
    const controller = new AbortController()
    refineReq.current = controller; setRefining(true); setRefineError('')
    try {
      const { result, shortlist, mapped, analyzed, warning } = await runCaptureParseOrRefine({
        text, instruction: clean, baseRound, history: buildRefinementHistory(effectiveRounds, safeRoundIndex),
        useAI: true, userId: user.id, prefs, target, writeScope, allWorkspaces: !!state.all, options,
        shareCandidates, encrypted, visibleTasks, projects, memberships, labelNames,
        writableSharedProjects, defaultCollabProject, locationContext, meteorPrefs, connection,
        images: photoState.toWireImages(), signal: controller.signal,
      })
      if (controller.signal.aborted) return
      if (!mapped || !analyzed) { setRefineError(result.warning || '本轮调整暂时失败，上一轮结果已保留，请重试。'); return }
      const nextRound: CaptureRound = {
        round: effectiveRounds.length + 1, instruction: clean, summary: result.summary,
        followUp: result.followUp, quickReplies: result.quickReplies, source: result.source, warning, tasks: mapped, reviewed: analyzed,
      }
      const nextRounds = [...effectiveRounds, nextRound]
      const nextPreview = { ...result, warning, tasks: mapped }
      setRounds(nextRounds)
      setActiveRoundIndex(nextRounds.length - 1)
      setReviewedState({ preview: nextPreview, items: analyzed, refToTaskId: shortlist.refToTaskId })
      capture.change({ preview: nextPreview, editing: null, error: '' })
    } catch {
      if (!controller.signal.aborted) setRefineError('本轮调整暂时失败，上一轮结果已保留，请重试。')
    } finally {
      if (refineReq.current === controller) refineReq.current = null
      if (!controller.signal.aborted) setRefining(false)
    }
  }

  const { selectRound, updateReviewedItem, handleBulkDuplicates, handleSelectCandidate, save, revise } = useCaptureRoundOps({
    text, preview, busy, refining, reviewed, reviewedState, effectiveRounds, safeRoundIndex,
    visibleTasks, memberships, meteorPrefs, scopeKey, writeScope, sheet, inline, capture,
    setReviewedState, setRounds, setActiveRoundIndex, setRefineError, clearRoundsOnly, clearPhotos: photoState.clear,
  })

  function handleRememberCategory(keyword: string, category: string) {
    void writeMeteorPrefs({ ...meteorPrefs, categoryRules: { ...meteorPrefs.categoryRules, [keyword]: category } })
      .then(() => showBulkToast(smart.categoryRemembered(keyword, category), null))
  }

  const preferences = <Preferences value={prefs} change={v => { setPrefs(v); saveCapturePrefs(user.id, v) }}
    autoLocation={meteorPrefs.autoLocation}
    onAutoLocationChange={autoLocation => void writeMeteorPrefs({ ...meteorPrefs, autoLocation })}
    shareCandidates={shareCandidates} encrypted={encrypted}
    onShareCandidatesChange={next => { setShareCandidates(next); saveShareCandidatesPref(user.id, next) }} />
  const suggestions = <datalist id={choices}>{options.map((item) => <option key={item} value={item} />)}</datalist>
  const canClearTarget = writeScope.kind === 'project'
    ? !!(target.day || target.label || target.targetTaskId)
    : !!(target.day || target.projectId || target.label || target.targetTaskId)

  if (inline) return <CaptureCards active={active} userId={user.id} text={text} changeText={setText} contextText={contextText}
    sharedProject={sharedProject} scopeNote={scopeBadge}
    clearContext={() => setText(text, writeScope.kind === 'project' ? { projectId: writeScope.projectId, shared: !!memberships?.has(writeScope.projectId) } : {})}
    photos={photoState.photos} photoPreparing={photoState.preparing} photoError={photoState.photoError} imagesUnsupported={photoState.imagesUnsupported}
    onAddPhotos={(files) => void photoState.addFiles(files)} onRemovePhoto={photoState.remove} onClearPhotos={photoState.clear}
    manual={manual} access={access} targets={targets}
    canClear={canClearTarget}
    pick={(rest, patch) => setText(rest, { ...target, ...patch, ...(writeScope.kind === 'project' ? { projectId: writeScope.projectId, shared: !!memberships?.has(writeScope.projectId) } : {}) })}
    minimised={minimised} setMinimised={minimised => capture.change({ minimised })}
    discard={() => { photoState.clear(); clearRoundsOnly(); setReviewedState(null); capture.change({ text: '', destination: {}, preview: null, editing: null, error: '' }) }}
    editing={editing} setEditing={value => capture.change({ editing: value })}
    ready={ready} busy={busy} error={error} preview={preview} reviewed={reviewed}
    rounds={effectiveRounds} activeRoundIndex={safeRoundIndex} refining={refining} refineError={refineError}
    onRefine={(inst) => void refine(inst)} onStopRefine={stopRefine} onSelectRound={selectRound}
    onBulkDuplicates={handleBulkDuplicates}
    locationContext={locationContext} writeScope={writeScope} placeholderText={placeholderText}
    shareCandidates={!encrypted && shareCandidates} updateReviewed={updateReviewedItem} selectCandidate={handleSelectCandidate}
    preferences={preferences} parse={parse} save={save} close={close} revise={revise}
    editor={(task, index, change, remove, onSelectMode, onOpenGuide) => <>{suggestions}<TaskEditor task={task} index={index} userId={user.id} choices={choices}
      locationContext={locationContext} writeScope={writeScope}
      change={change} remove={remove} rememberedRules={meteorPrefs.categoryRules} onRememberCategory={handleRememberCategory}
      onSelectMode={onSelectMode} onOpenGuide={onOpenGuide} /></>} />

  return <ModalCaptureDialog userId={user.id} text={text} setText={setText} setError={setError} preview={preview} busy={busy} ready={ready}
    canAI={canAI} privacy={privacy} error={error} choices={choices} locationContext={locationContext} suggestions={suggestions} preferences={preferences}
    rememberedRules={meteorPrefs.categoryRules} onRememberCategory={handleRememberCategory}
    parse={parse} save={save} revise={revise} close={close} />
}

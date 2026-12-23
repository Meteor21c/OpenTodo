// Inline absolute-time reminder and collaborative push controls on Meteor
// capture review cards (meteor-reminders-and-urgent-push).
import { useState } from 'react'
import { viewerZone } from '../../lib/dates'
import { useMembershipMapOrLoading, useProjectsLoaded } from '../../lib/localData'
import { resolveCaptureReminder, captureDue, type CaptureWriteScope } from '../../lib/meteorCapture'
import type { Due } from '../../lib/types'
import { useMeteorPrefs } from '../../lib/meteorPrefs'
import { allWaitCategories, resolveWaitGroupId } from '../../lib/meteorWaitlist'
import { visibleProjects } from '../../lib/projects'
import { isReusable } from '../../lib/reusable'
import { canEditTask } from '../../lib/sharing'
import {
  defaultCaptureReminderAt,
  detectDevicePlatform,
  eligibleUrgentDevices,
  reminderScopePref,
  saveReminderScopePref,
  setDeviceAcceptUrgent,
  supportsUrgentAlarms,
  type ReminderMode,
  type ReminderScope,
} from '../../lib/meteorReminders'
import type { CaptureTask } from '../../meteor/parse'
import { Icon } from '../../ui'
import { showBulkToast } from '../bulk/toastStore'
import { navigate } from '../router'
import { scopedAiCopy } from './r25Copy'
import { r31Copy } from './r31Copy'
import release from './release.json'
import { collabLabels, deviceSettingsCopy, inlineHints, modeLabels, scopeLabels } from './reminderCopy'
import ReminderOffsetSync from './ReminderOffsetSync'
import { captureExtraCopy } from './waitlistCopy'

export function resolveInitialReminderAt(task: CaptureTask, now: number): string {
  const existing = resolveCaptureReminder(task)
  if (existing.at) return existing.at
  if (task.due) {
    if (task.due.includes('T')) return task.due.slice(0, 16)
    return `${task.due}T09:00`
  }
  return defaultCaptureReminderAt(now, task.zone || viewerZone())
}

function DraftProjectAndWaitRow({
  task,
  busy,
  projectLocked,
  collabOnly,
  availableProjects,
  memberships,
  waitCategories,
  activeWaitGroup,
  onChange,
}: {
  task: CaptureTask
  busy: boolean
  projectLocked: boolean
  collabOnly: boolean
  availableProjects: { id: string; name: string }[]
  memberships: Map<string, unknown> | null | undefined
  waitCategories: ReturnType<typeof allWaitCategories>
  activeWaitGroup: string
  onChange: (patch: Partial<CaptureTask>) => void
}) {
  if (availableProjects.length === 0 && !task.projectId && !collabOnly && !!task.due) return null
  return (
    <div className="mt-rem-extra">
      {(availableProjects.length > 0 || !!task.projectId || collabOnly) && (
        <div className="mt-rem-proj" data-testid="meteor-draft-project">
          <Icon name={task.shared || collabOnly ? 'users' : 'folder'} size={13} />
          <select
            disabled={busy || projectLocked}
            aria-label={captureExtraCopy.projectSelectAria}
            value={task.projectId ?? ''}
            onChange={(e) => {
              const id = e.target.value
              const isShared = !!id && !!memberships?.has(id)
              onChange({
                projectId: id || undefined,
                shared: isShared,
                assigneeId: undefined,
                ...(!isShared ? { collabUrgentPush: false } : {}),
              })
            }}
          >
            {!projectLocked && <option value="">{collabOnly ? scopedAiCopy.collabChooseProjectOption : captureExtraCopy.projectNone}</option>}
            {availableProjects.map((p) => (
              <option key={p.id} value={p.id}>
                {memberships?.has(p.id) ? '共享 · ' : ''}{p.name}
              </option>
            ))}
          </select>
        </div>
      )}
      {!task.due && (
        <div className="mt-rem-wait" data-testid="meteor-draft-waitgroup" role="group" aria-label={captureExtraCopy.waitGroupAria}>
          {waitCategories.map((cat) => {
            const chosen = activeWaitGroup === cat.id
            return (
              <button
                key={cat.id}
                type="button"
                disabled={busy}
                aria-pressed={chosen}
                data-wait-color={cat.color}
                className={'mt-wait-pill is-compact' + (chosen ? ' is-active' : '')}
                onClick={() => onChange({ waitGroup: cat.id })}
              >
                <i className="mt-wait-dot" aria-hidden="true" />
                <span>{cat.name}</span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

function DraftReminderInputs({
  isRecurring,
  activeLead,
  due,
  zone,
  civil,
  remDate,
  remTime,
  mode,
  busy,
  onChangeLead,
  onChangeDate,
  onChangeTime,
  onChangeCivil,
  onOpenGuide,
}: {
  isRecurring: boolean
  activeLead: number
  due: Due | null
  zone: string
  civil: string
  remDate: string
  remTime: string
  mode: ReminderMode
  busy: boolean
  onChangeLead: (minutes: number) => void
  onChangeDate: (d: string) => void
  onChangeTime: (t: string) => void
  onChangeCivil: (nextCivil: string) => void
  onOpenGuide: (view: 'guide' | 'tutorial', mode?: ReminderMode) => void
}) {
  return (
    <>
      <div className="mt-rem-inputs">
        {isRecurring ? (
          <select
            disabled={busy}
            aria-label={r31Copy.relativeLeadAria}
            className="mt-td-select"
            value={r31Copy.relativeLeadPresets.some((p) => p.value === activeLead) ? String(activeLead) : 'custom'}
            onChange={(e) => {
              const n = Number(e.target.value)
              if (Number.isInteger(n) && n >= 0) onChangeLead(n)
            }}
          >
            {!r31Copy.relativeLeadPresets.some((p) => p.value === activeLead) && (
              <option value="custom">{r31Copy.relativeLeadShort(activeLead)}</option>
            )}
            {r31Copy.relativeLeadPresets.map((p) => (
              <option key={p.value} value={String(p.value)}>{p.label}</option>
            ))}
          </select>
        ) : (
          <>
            <input type="date" disabled={busy} value={remDate} aria-label={inlineHints.reminderDateAria} onChange={(e) => onChangeDate(e.target.value)} />
            <input type="time" disabled={busy} value={remTime} aria-label={inlineHints.reminderTimeAria} onChange={(e) => onChangeTime(e.target.value)} />
            <ReminderOffsetSync
              due={due}
              civil={civil}
              zone={zone}
              disabled={busy}
              onChangeCivil={onChangeCivil}
            />
          </>
        )}
        <button type="button" className="mt-rem-help" disabled={busy} onClick={() => onOpenGuide('guide', mode)}>
          <Icon name="circle-help" size={13} />{inlineHints.guideTrigger}
        </button>
      </div>
      {isRecurring && <p className="mt-rem-hint">{r31Copy.relativeReminderHint}</p>}
    </>
  )
}

export default function DraftReminderBar({
  task,
  userId,
  writeScope,
  now,
  busy,
  onChange,
  onSelectMode,
  onOpenGuide,
}: {
  task: CaptureTask
  userId: string
  writeScope?: CaptureWriteScope
  now: number
  busy: boolean
  onChange: (patch: Partial<CaptureTask>) => void
  onSelectMode: (mode: ReminderMode) => void
  onOpenGuide: (view: 'guide' | 'tutorial', mode?: ReminderMode) => void
}) {
  const prefs = useMeteorPrefs()
  const projects = useProjectsLoaded()
  const memberships = useMembershipMapOrLoading()
  const availableProjects = projects && memberships
    ? visibleProjects(projects).filter((p) => {
      if (isReusable(p) || !canEditTask({ project_id: p.id }, memberships)) return false
      if (writeScope?.kind === 'project') return p.id === writeScope.projectId
      if (writeScope?.kind === 'collab') return memberships.has(p.id)
      return !memberships.has(p.id) || p.id === task.projectId
    })
    : []
  const projectLocked = writeScope?.kind === 'project'
  const collabOnly = writeScope?.kind === 'collab'
  const waitCategories = allWaitCategories(prefs)
  const activeWaitGroup = resolveWaitGroupId(task.waitGroup, prefs)
  const [enabling, setEnabling] = useState(false)
  const taskZone = task.zone || viewerZone()
  const due = captureDue(task.due, taskZone)
  const resolved = resolveCaptureReminder(task)
  const isRecurring = !!task.recurrence?.trim()
  const activeLead = task.reminderMinutes ?? 0
  const mode: 'none' | ReminderMode = isRecurring
    ? (task.reminderMinutes === null && !task.reminderAt?.trim() ? 'none' : task.urgent ? 'urgent' : 'normal')
    : (resolved.at === null ? 'none' : task.urgent ? 'urgent' : 'normal')
  const scope: ReminderScope = task.reminderScope ?? reminderScopePref(userId)
  const platform = detectDevicePlatform()
  const canUrgentHere = supportsUrgentAlarms(platform)
  const urgentReceivers = eligibleUrgentDevices(prefs)
  const thisDeviceReady = Object.values(prefs.devices).some((d) => d.platform === platform && d.acceptUrgent)

  const [remDate = '', remTime = ''] = (resolved.at ?? '').split('T')

  function pickMode(next: 'none' | ReminderMode) {
    if (busy || next === mode) return
    if (next === 'none') {
      onChange({ reminderMinutes: null, reminderAt: undefined, urgent: false })
      return
    }
    if (isRecurring) {
      onChange({
        reminderMinutes: task.reminderMinutes ?? 15,
        reminderAt: undefined,
        urgent: next === 'urgent',
        reminderScope: scope,
      })
      onSelectMode(next)
      return
    }
    const at = resolveInitialReminderAt(task, now)
    onChange({
      reminderMinutes: null,
      reminderAt: at,
      urgent: next === 'urgent',
      reminderScope: scope,
    })
    onSelectMode(next)
  }

  function pickScope(next: ReminderScope) {
    if (busy) return
    saveReminderScopePref(userId, next)
    onChange({ reminderScope: next })
  }

  function changeDate(nextDate: string) {
    if (!nextDate) return
    const tm = remTime || defaultCaptureReminderAt(now, task.zone || viewerZone()).split('T')[1] || '09:00'
    onChange({ reminderMinutes: null, reminderAt: `${nextDate}T${tm}` })
  }

  function changeTime(nextTime: string) {
    if (!nextTime) return
    const dt = remDate || defaultCaptureReminderAt(now, task.zone || viewerZone()).split('T')[0]
    onChange({ reminderMinutes: null, reminderAt: `${dt}T${nextTime}` })
  }

  async function enableLocalUrgent() {
    if (enabling || !canUrgentHere) return
    setEnabling(true)
    try {
      await setDeviceAcceptUrgent(userId, true, { platform, appVersion: release.version })
      showBulkToast(deviceSettingsCopy.enabledToast, null)
    } finally {
      setEnabling(false)
    }
  }

  return (
    <div className="mt-rem-bar" data-testid="meteor-draft-reminder">
      <DraftProjectAndWaitRow
        task={task}
        busy={busy}
        projectLocked={projectLocked}
        collabOnly={collabOnly}
        availableProjects={availableProjects}
        memberships={memberships}
        waitCategories={waitCategories}
        activeWaitGroup={activeWaitGroup}
        onChange={onChange}
      />
      <div className="mt-rem-row">
        <div className="mt-rem-seg" role="group" aria-label={inlineHints.reminderModeAria}>
          <button type="button" disabled={busy} aria-pressed={mode === 'none'} onClick={() => pickMode('none')}>
            {modeLabels.none}
          </button>
          <button type="button" disabled={busy} aria-pressed={mode === 'normal'} onClick={() => pickMode('normal')}>
            <Icon name="bell" size={13} />{modeLabels.normal}
          </button>
          <button type="button" disabled={busy} aria-pressed={mode === 'urgent'} className={mode === 'urgent' ? 'is-urgent' : ''} onClick={() => pickMode('urgent')}>
            <Icon name="alarm-clock" size={13} />{modeLabels.urgent}
          </button>
        </div>

        {mode !== 'none' && (
          <div className="mt-rem-seg" role="group" aria-label={inlineHints.reminderScopeAria}>
            <button type="button" disabled={busy} aria-pressed={scope === 'device'} onClick={() => pickScope('device')}>
              {scopeLabels.device}
            </button>
            <button type="button" disabled={busy} aria-pressed={scope === 'sync'} onClick={() => pickScope('sync')}>
              {scopeLabels.sync}
            </button>
          </div>
        )}
      </div>

      {mode !== 'none' && (
        <>
          <DraftReminderInputs
            isRecurring={isRecurring}
            activeLead={activeLead}
            due={due}
            zone={due?.tz ?? taskZone}
            civil={resolved.at ?? ''}
            remDate={remDate}
            remTime={remTime}
            mode={mode}
            busy={busy}
            onChangeLead={(n) => onChange({ reminderMinutes: n, reminderAt: undefined })}
            onChangeDate={changeDate}
            onChangeTime={changeTime}
            onChangeCivil={(nextCivil) => onChange({ reminderMinutes: null, reminderAt: nextCivil })}
            onOpenGuide={onOpenGuide}
          />

          {mode === 'normal' ? (
            <p className="mt-rem-hint">
              {scope === 'device' ? inlineHints.normalDevice : inlineHints.normalSync}
            </p>
          ) : scope === 'device' ? (
            <p className={'mt-rem-hint' + (!canUrgentHere ? ' is-warn' : '')}>
              {!canUrgentHere
                ? inlineHints.urgentDeviceWeb
                : thisDeviceReady
                  ? inlineHints.urgentDeviceReady
                  : inlineHints.urgentDeviceAutoOn}
            </p>
          ) : urgentReceivers.length > 0 ? (
            <p className="mt-rem-hint">
              {inlineHints.urgentSyncTargets(urgentReceivers.map((d) => d.name).join('、'))}
            </p>
          ) : (
            <div className="mt-rem-warn" role="status">
              <span>{inlineHints.urgentSyncEmpty}</span>
              <span className="mt-rem-warn-acts">
                {canUrgentHere && (
                  <button type="button" disabled={busy || enabling} onClick={() => void enableLocalUrgent()}>
                    {inlineHints.enableHere}
                  </button>
                )}
                <button type="button" disabled={busy} onClick={() => navigate({ view: 'settings', section: 'notifications', page: 'push' })}>
                  {inlineHints.openSettings}
                </button>
              </span>
            </div>
          )}
        </>
      )}

      {task.shared && (
        <div className="mt-rem-collab" data-testid="meteor-draft-collab-push">
          <span className="mt-rem-collab-label"><Icon name="users" size={13} />{collabLabels.heading}</span>
          <div className="mt-rem-seg" role="group" aria-label={collabLabels.heading}>
            <button
              type="button"
              disabled={busy}
              aria-pressed={!task.collabUrgentPush}
              onClick={() => onChange({ collabUrgentPush: false })}
            >
              {collabLabels.normal}
            </button>
            <button
              type="button"
              disabled={busy}
              aria-pressed={!!task.collabUrgentPush}
              className={task.collabUrgentPush ? 'is-urgent' : ''}
              onClick={() => onChange({ collabUrgentPush: true })}
            >
              <Icon name="alarm-clock" size={13} />{collabLabels.urgent}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

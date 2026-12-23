// Meteor Task Reminder & Alarm card: 1:1 visual and functional parity with the
// capture review card (DraftReminderBar), buffered in MeteorTaskDetail draft
// until "保存" (meteor-task-detail-and-subpages, P0-3, P1-8).
import { Suspense, useEffect, useState } from 'react'
import { dueToInstant, viewerZone } from '../../lib/dates'
import { uuid } from '../../lib/ids'
import { lazy } from '../../lib/lazy'
import { useMembershipMap } from '../../lib/localData'
import { useMeteorPrefs } from '../../lib/meteorPrefs'
import {
  detectDevicePlatform,
  dismissReminderGuide,
  eligibleUrgentDevices,
  formatAbsoluteReminderAt,
  needsReminderGuide,
  parseAbsoluteReminderAt,
  reminderScopePref,
  saveReminderScopePref,
  setDeviceAcceptUrgent,
  supportsUrgentAlarms,
  type ReminderMode,
  type ReminderScope,
} from '../../lib/meteorReminders'
import { getDeviceId } from '../../lib/ops'
import { snoozeReminder } from '../../lib/reminders'
import type { Due, Task } from '../../lib/types'
import { Icon } from '../../ui'
import { showBulkToast } from '../bulk/toastStore'
import { navigate } from '../router'
import CollabUrgentToggle from './CollabUrgentToggle'
import { taskDetailCopy } from './meteorTaskDetailCopy'
import {
  defaultReminderCivilForDue,
  previewRelativeClock,
  validateTaskDetailDraft,
  type DraftReminderItem,
} from './meteorTaskDraft'
import { r31Copy } from './r31Copy'
import release from './release.json'
import { deviceSettingsCopy, inlineHints, modeLabels, scopeLabels } from './reminderCopy'
import ReminderOffsetSync from './ReminderOffsetSync'

const ReminderGuideModal = lazy(() => import('./ReminderGuideModal'))

function ExtraReminderRow({
  item,
  index,
  isRecurring,
  due,
  zone,
  readOnly,
  onUpdateCivil,
  onUpdateLead,
  onToggleUrgent,
  onRemove,
}: {
  item: DraftReminderItem
  index: number
  isRecurring: boolean
  due: Due | null
  zone: string
  readOnly: boolean
  onUpdateCivil: (civil: string) => void
  onUpdateLead: (minutes: number) => void
  onToggleUrgent: () => void
  onRemove: () => void
}) {
  const [date = '', time = ''] = item.civil.split('T')
  const lead = typeof item.offsetMinutes === 'number' && Number.isFinite(item.offsetMinutes) ? Math.max(0, item.offsetMinutes) : 15
  const nextClock = isRecurring ? previewRelativeClock(due, lead, zone) : ''

  function updateCivil(nextDate: string, nextTime: string) {
    if (!nextDate || !nextTime || readOnly) return
    onUpdateCivil(`${nextDate}T${nextTime}`)
  }

  return (
    <div className="mt-td-extra-rem" data-testid={`meteor-extra-reminder-${index}`}>
      <span className="text-meta text-muted">{taskDetailCopy.extraReminderHeading(index)}</span>
      {isRecurring ? (
        <>
          <select
            disabled={readOnly}
            aria-label={taskDetailCopy.extraLeadAria(index)}
            className="mt-td-select"
            value={r31Copy.relativeLeadPresets.some((p) => p.value === lead) ? String(lead) : 'custom'}
            onChange={(e) => {
              const n = Number(e.target.value)
              if (Number.isInteger(n) && n >= 0) onUpdateLead(n)
            }}
          >
            {!r31Copy.relativeLeadPresets.some((p) => p.value === lead) && (
              <option value="custom">{r31Copy.relativeLeadShort(lead)}</option>
            )}
            {r31Copy.relativeLeadPresets.map((p) => (
              <option key={p.value} value={String(p.value)}>{p.label}</option>
            ))}
          </select>
          <input
            type="number"
            min={0}
            max={525600}
            disabled={readOnly}
            aria-label={taskDetailCopy.extraCustomMinAria(index)}
            className="mt-td-input w-20"
            value={lead}
            onChange={(e) => {
              const raw = e.target.value.trim()
              if (!raw) return
              const n = Number(raw)
              if (Number.isFinite(n)) onUpdateLead(Math.round(n))
            }}
          />
          <span className="text-meta text-muted">
            {taskDetailCopy.relativeNextPreview(r31Copy.relativeLeadShort(Math.max(0, lead)), nextClock)}
          </span>
        </>
      ) : (
        <>
          <input
            type="date"
            disabled={readOnly}
            value={date}
            aria-label={inlineHints.reminderDateAria}
            className="mt-td-input"
            onChange={(e) => updateCivil(e.target.value, time || '09:00')}
          />
          <input
            type="time"
            disabled={readOnly}
            value={time}
            aria-label={inlineHints.reminderTimeAria}
            className="mt-td-input"
            onChange={(e) => updateCivil(date, e.target.value)}
          />
        </>
      )}
      <button
        type="button"
        disabled={readOnly}
        aria-pressed={item.urgent}
        className={'mt-chip' + (item.urgent ? ' is-primary' : '')}
        onClick={onToggleUrgent}
      >
        <Icon name={item.urgent ? 'alarm-clock' : 'bell'} size={12} />
        {item.urgent ? taskDetailCopy.extraUrgentLabel : taskDetailCopy.extraNormalLabel}
      </button>
      {!readOnly && (
        <button
          type="button"
          className="mt-td-icon-pill"
          aria-label={taskDetailCopy.removeReminderAria}
          onClick={onRemove}
        >
          <Icon name="x" size={13} />
        </button>
      )}
    </div>
  )
}

function ReminderReceiverHint({
  mode,
  scope,
  originDeviceLabel,
  canUrgentHere,
  thisDeviceReady,
  urgentReceiverNames,
  userId,
  enabling,
  onEnableLocal,
  onClaimThisDevice,
}: {
  mode: ReminderMode
  scope: ReminderScope
  originDeviceLabel: string | null
  canUrgentHere: boolean
  thisDeviceReady: boolean
  urgentReceiverNames: string[]
  userId?: string
  enabling: boolean
  onEnableLocal: () => void
  onClaimThisDevice?: () => void
}) {
  if (scope === 'device' && originDeviceLabel) {
    return (
      <div className="mt-rem-warn" role="status" data-testid="meteor-origin-device-hint">
        <span>{taskDetailCopy.onlyOriginDeviceKeepHint(originDeviceLabel)}</span>
        {onClaimThisDevice && (
          <span className="mt-rem-warn-acts">
            <button type="button" onClick={onClaimThisDevice}>
              {taskDetailCopy.moveToThisDeviceBtn}
            </button>
          </span>
        )}
      </div>
    )
  }
  if (mode === 'normal') {
    return <p className="mt-rem-hint">{scope === 'device' ? inlineHints.normalDevice : inlineHints.normalSync}</p>
  }
  if (scope === 'device') {
    return (
      <p className={'mt-rem-hint' + (!canUrgentHere ? ' is-warn' : '')}>
        {!canUrgentHere
          ? inlineHints.urgentDeviceWeb
          : thisDeviceReady
            ? inlineHints.urgentDeviceReady
            : inlineHints.urgentDeviceAutoOn}
      </p>
    )
  }
  if (urgentReceiverNames.length > 0) {
    return <p className="mt-rem-hint">{inlineHints.urgentSyncTargets(urgentReceiverNames.join('、'))}</p>
  }
  return (
    <div className="mt-rem-warn" role="status">
      <span>{inlineHints.urgentSyncEmpty}</span>
      <span className="mt-rem-warn-acts">
        {canUrgentHere && userId && (
          <button type="button" disabled={enabling} onClick={onEnableLocal}>
            {inlineHints.enableHere}
          </button>
        )}
        <button type="button" onClick={() => navigate({ view: 'settings', section: 'notifications', page: 'push' })}>
          {inlineHints.openSettings}
        </button>
      </span>
    </div>
  )
}

function ReminderModeAndScopeRow({
  mode,
  scope,
  deviceButtonLabel,
  readOnly,
  onPickMode,
  onPickScope,
}: {
  mode: 'none' | ReminderMode
  scope: ReminderScope
  deviceButtonLabel: string
  readOnly: boolean
  onPickMode: (next: 'none' | ReminderMode) => void
  onPickScope: (next: ReminderScope) => void
}) {
  return (
    <div className="mt-rem-row">
      <div className="mt-rem-seg" role="group" aria-label={inlineHints.reminderModeAria}>
        <button type="button" disabled={readOnly} aria-pressed={mode === 'none'} onClick={() => onPickMode('none')}>
          {modeLabels.none}
        </button>
        <button type="button" disabled={readOnly} aria-pressed={mode === 'normal'} onClick={() => onPickMode('normal')}>
          <Icon name="bell" size={13} />{modeLabels.normal}
        </button>
        <button type="button" disabled={readOnly} aria-pressed={mode === 'urgent'} className={mode === 'urgent' ? 'is-urgent' : ''} onClick={() => onPickMode('urgent')}>
          <Icon name="alarm-clock" size={13} />{modeLabels.urgent}
        </button>
      </div>
      {mode !== 'none' && (
        <div className="mt-rem-seg" role="group" aria-label={inlineHints.reminderScopeAria}>
          <button type="button" disabled={readOnly} aria-pressed={scope === 'device'} onClick={() => onPickScope('device')}>
            {deviceButtonLabel}
          </button>
          <button type="button" disabled={readOnly} aria-pressed={scope === 'sync'} onClick={() => onPickScope('sync')}>
            {scopeLabels.sync}
          </button>
        </div>
      )}
    </div>
  )
}

function DetailReminderInputs({
  isRecurring,
  activeLead,
  due,
  zone,
  civil,
  remDate,
  remTime,
  readOnly,
  onChangeLead,
  onChangeCivil,
  onChangeCivilString,
  onOpenGuide,
}: {
  isRecurring: boolean
  activeLead: number
  due: Due | null
  zone: string
  civil: string
  remDate: string
  remTime: string
  readOnly: boolean
  onChangeLead: (minutes: number) => void
  onChangeCivil: (date: string, time: string) => void
  onChangeCivilString: (nextCivil: string) => void
  onOpenGuide: () => void
}) {
  const nextClock = isRecurring ? previewRelativeClock(due, activeLead, zone) : ''
  return (
    <>
      <div className="mt-rem-inputs">
        {isRecurring ? (
          <select
            disabled={readOnly}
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
            <input type="date" disabled={readOnly} value={remDate} aria-label={inlineHints.reminderDateAria} onChange={(e) => onChangeCivil(e.target.value, remTime || '09:00')} />
            <input type="time" disabled={readOnly} value={remTime} aria-label={inlineHints.reminderTimeAria} onChange={(e) => onChangeCivil(remDate, e.target.value)} />
            <ReminderOffsetSync
              due={due}
              civil={civil}
              zone={zone}
              disabled={readOnly}
              onChangeCivil={onChangeCivilString}
            />
          </>
        )}
        <button type="button" className="mt-rem-help" onClick={onOpenGuide}>
          <Icon name="circle-help" size={13} />
          {inlineHints.guideTrigger}
        </button>
      </div>
      {isRecurring && (
        <p className="mt-rem-hint">
          {nextClock ? `${taskDetailCopy.relativeNextPreview(r31Copy.relativeLeadShort(activeLead), nextClock)} · ` : ''}
          {r31Copy.relativeReminderHint}
        </p>
      )}
    </>
  )
}

function buildExtraReminderItem(
  reminders: readonly DraftReminderItem[],
  due: Due | null,
  isRecurring: boolean,
  urgent: boolean,
  scope: ReminderScope,
  onlyDevice: string,
  zone: string,
): DraftReminderItem {
  if (isRecurring) {
    const used = new Set(reminders.map((r) => r.offsetMinutes ?? 0))
    const nextLead = [30, 60, 10, 5, 120, 0].find((m) => !used.has(m)) ?? 30
    const dueMs = due ? dueToInstant(due, zone) : NaN
    const civil = Number.isFinite(dueMs)
      ? formatAbsoluteReminderAt(dueMs - nextLead * 60_000, zone)
      : defaultReminderCivilForDue(due, zone)
    return { key: uuid(), kind: 'relative', offsetMinutes: nextLead, civil, urgent, scope, onlyDevice }
  }
  const primary = reminders[0] ?? null
  const baseMs = (primary ? parseAbsoluteReminderAt(primary.civil, zone) : null) ?? Date.now()
  const nextMs = Math.max(Date.now() + 1_800_000, baseMs + 3_600_000)
  return { key: uuid(), kind: 'absolute', offsetMinutes: null, civil: formatAbsoluteReminderAt(nextMs, zone), urgent, scope, onlyDevice }
}

function validateCardReminders(
  task: Task,
  due: Due | null,
  recurrence: string | null | undefined,
  projectId: string | null,
  reminders: DraftReminderItem[],
  urgentPush: boolean,
  zone: string,
): string {
  return validateTaskDetailDraft(
    {
      title: task.title,
      completed: !!task.completed_at,
      projectId,
      assigneeId: task.assignee_id ?? null,
      labels: task.labels,
      description: task.description ?? '',
      due,
      waitGroup: task.wait_group ?? '',
      recurrence: recurrence ?? null,
      deadline: task.deadline ?? null,
      reminders,
      urgentPush,
      location: null,
      priority: task.priority,
      estimateMinutes: task.estimate_minutes ?? null,
      blockedBy: task.blocked_by ?? [],
    },
    zone,
  )
}

function applyModePick(
  reminders: readonly DraftReminderItem[],
  next: 'none' | ReminderMode,
  due: Due | null,
  isRecurring: boolean,
  scope: ReminderScope,
  myDeviceId: string,
  zone: string,
): DraftReminderItem[] {
  if (next === 'none') return []
  const primary = reminders[0] ?? null
  if (!primary) {
    return [{
      key: uuid(),
      kind: isRecurring ? 'relative' : 'absolute',
      offsetMinutes: isRecurring ? 15 : null,
      civil: defaultReminderCivilForDue(due, zone),
      urgent: next === 'urgent',
      scope,
      onlyDevice: scope === 'device' ? myDeviceId : '',
    }]
  }
  return reminders.map((r, i) =>
    i === 0
      ? { ...r, ...(isRecurring ? { kind: 'relative' as const, offsetMinutes: r.offsetMinutes ?? 15 } : {}), urgent: next === 'urgent' }
      : r,
  )
}

export default function MeteorTaskReminderCard({
  task,
  due,
  recurrence,
  projectId,
  reminders,
  urgentPush,
  onChangeReminders,
  onChangeUrgentPush,
  userId,
  readOnly,
}: {
  task: Task
  due: Due | null
  recurrence?: string | null
  projectId: string | null
  reminders: DraftReminderItem[]
  urgentPush: boolean
  onChangeReminders: (next: DraftReminderItem[]) => void
  onChangeUrgentPush: (urgent: boolean) => void
  userId?: string
  readOnly: boolean
}) {
  const zone = viewerZone()
  const prefs = useMeteorPrefs()
  const memberships = useMembershipMap()
  const [myDeviceId, setMyDeviceId] = useState('')

  useEffect(() => {
    let alive = true
    void getDeviceId().then((id) => { if (alive) setMyDeviceId(id) })
    return () => { alive = false }
  }, [])

  const isRecurring = !!(due && recurrence?.trim())
  const primary = reminders[0] ?? null
  const extras = reminders.slice(1)
  const activeLead = primary?.offsetMinutes ?? 0

  const [enabling, setEnabling] = useState(false)
  const [guideState, setGuideState] = useState<{ view: 'guide' | 'tutorial'; mode: ReminderMode } | null>(null)
  const [preferredScope, setPreferredScope] = useState<ReminderScope>(() => (userId ? reminderScopePref(userId) : 'sync'))

  const mode: 'none' | ReminderMode = !primary ? 'none' : primary.urgent ? 'urgent' : 'normal'
  const scope: ReminderScope = primary ? primary.scope : preferredScope
  const platform = detectDevicePlatform()
  const canUrgentHere = supportsUrgentAlarms(platform)
  const urgentReceivers = eligibleUrgentDevices(prefs)
  const thisDeviceReady = Object.values(prefs.devices).some((d) => d.platform === platform && d.acceptUrgent)
  const isShared = !!(projectId && memberships.has(projectId))

  const primaryOriginId = primary?.scope === 'device' ? (primary.onlyDevice ?? '').trim() : ''
  const isOtherDevice = !!(primaryOriginId && myDeviceId && primaryOriginId !== myDeviceId)
  const originDeviceName = isOtherDevice ? (prefs.devices[primaryOriginId]?.name || '原设备') : null
  const deviceButtonLabel = isOtherDevice && originDeviceName ? taskDetailCopy.onlyOriginDeviceLabel(originDeviceName) : scopeLabels.device
  const validationError = validateCardReminders(task, due, recurrence, projectId, reminders, urgentPush, zone)
  const [remDate = '', remTime = ''] = (primary ? primary.civil : '').split('T')

  function pickMode(next: 'none' | ReminderMode) {
    if (readOnly || next === mode) return
    onChangeReminders(applyModePick(reminders, next, due, isRecurring, scope, myDeviceId, zone))
    if (next !== 'none' && userId && needsReminderGuide(userId, next)) {
      setGuideState({ view: 'guide', mode: next })
    }
  }

  function pickScope(next: ReminderScope) {
    if (readOnly || next === scope) return
    setPreferredScope(next)
    if (userId) saveReminderScopePref(userId, next)
    if (!primary) return
    onChangeReminders(
      reminders.map((r, i) =>
        i === 0 ? { ...r, scope: next, onlyDevice: next === 'device' ? myDeviceId : '' } : r,
      ),
    )
  }

  function claimThisDevice() {
    if (readOnly || !primary || !myDeviceId) return
    onChangeReminders(
      reminders.map((r, i) => (i === 0 ? { ...r, scope: 'device', onlyDevice: myDeviceId } : r)),
    )
  }

  function changePrimaryCivil(nextDate: string, nextTime: string) {
    if (!primary || !nextDate || !nextTime || readOnly) return
    onChangeReminders(reminders.map((r, i) => (i === 0 ? { ...r, civil: `${nextDate}T${nextTime}` } : r)))
  }

  function addExtraReminder() {
    if (readOnly) return
    const onlyDev = scope === 'device' ? (primary?.onlyDevice?.trim() || myDeviceId) : ''
    onChangeReminders([...reminders, buildExtraReminderItem(reminders, due, isRecurring, mode === 'urgent', scope, onlyDev, zone)])
  }

  async function enableLocalUrgent() {
    if (!userId || enabling || !canUrgentHere) return
    setEnabling(true)
    try {
      await setDeviceAcceptUrgent(userId, true, { platform, appVersion: release.version })
      showBulkToast(deviceSettingsCopy.enabledToast, null)
    } finally {
      setEnabling(false)
    }
  }

  return (
    <section className="mt-td-card" data-testid="meteor-task-reminder-card" aria-label={taskDetailCopy.reminderCardTitle}>
      <div className="mt-td-card-head">
        <span className="mt-td-card-title">
          <Icon name={mode === 'urgent' ? 'alarm-clock' : 'bell'} size={15} />
          <strong>{taskDetailCopy.reminderCardTitle}</strong>
        </span>
        {primary?.existingId && primary.deliveredAt && !primary.dismissedAt && !readOnly && (
          <button
            type="button"
            className="mt-td-pill-btn"
            onClick={() => void snoozeReminder(primary.existingId!, '10m').then(() => showBulkToast(taskDetailCopy.snoozedToast, null))}
          >
            {taskDetailCopy.snooze10mBtn}
          </button>
        )}
      </div>

      <div className="mt-rem-bar is-in-card">
        <ReminderModeAndScopeRow
          mode={mode}
          scope={scope}
          deviceButtonLabel={deviceButtonLabel}
          readOnly={readOnly}
          onPickMode={pickMode}
          onPickScope={pickScope}
        />

        {mode !== 'none' && primary && (
          <>
            <DetailReminderInputs
              isRecurring={isRecurring}
              activeLead={activeLead}
              due={due}
              zone={zone}
              civil={primary.civil}
              remDate={remDate}
              remTime={remTime}
              readOnly={readOnly}
              onChangeLead={(n) =>
                onChangeReminders(reminders.map((r, i) => (i === 0 ? { ...r, kind: 'relative', offsetMinutes: n } : r)))
              }
              onChangeCivil={changePrimaryCivil}
              onChangeCivilString={(nextCivil) =>
                onChangeReminders(reminders.map((r, i) => (i === 0 ? { ...r, civil: nextCivil } : r)))
              }
              onOpenGuide={() => setGuideState({ view: 'guide', mode })}
            />

            <ReminderReceiverHint
              mode={mode}
              scope={scope}
              originDeviceLabel={originDeviceName}
              canUrgentHere={canUrgentHere}
              thisDeviceReady={thisDeviceReady}
              urgentReceiverNames={urgentReceivers.map((d) => d.name)}
              userId={userId}
              enabling={enabling}
              onEnableLocal={() => void enableLocalUrgent()}
              onClaimThisDevice={!readOnly && isOtherDevice ? claimThisDevice : undefined}
            />

            {extras.map((extra, idx) => (
              <ExtraReminderRow
                key={extra.key}
                item={extra}
                index={idx + 1}
                isRecurring={isRecurring}
                due={due}
                zone={zone}
                readOnly={readOnly}
                onUpdateCivil={(civil) =>
                  onChangeReminders(reminders.map((r) => (r.key === extra.key ? { ...r, civil } : r)))
                }
                onUpdateLead={(minutes) =>
                  onChangeReminders(reminders.map((r) => (r.key === extra.key ? { ...r, kind: 'relative', offsetMinutes: minutes } : r)))
                }
                onToggleUrgent={() =>
                  onChangeReminders(reminders.map((r) => (r.key === extra.key ? { ...r, urgent: !r.urgent } : r)))
                }
                onRemove={() => onChangeReminders(reminders.filter((r) => r.key !== extra.key))}
              />
            ))}

            {validationError && (
              <p className="mt-late" role="alert" data-testid="meteor-reminder-validation-error">
                {validationError}
              </p>
            )}

            {!readOnly && (
              <div>
                <button type="button" className="mt-td-quiet-add" onClick={addExtraReminder}>
                  <Icon name="plus" size={13} />
                  {taskDetailCopy.addExtraReminderBtn}
                </button>
              </div>
            )}
          </>
        )}

        {isShared && (
          <CollabUrgentToggle
            task={task}
            projectId={projectId}
            value={urgentPush}
            onChange={onChangeUrgentPush}
            readOnly={readOnly}
          />
        )}
      </div>

      {guideState && (
        <Suspense fallback={null}>
          <ReminderGuideModal
            initialView={guideState.view}
            mode={guideState.mode}
            onClose={(permanently) => {
              if (userId) dismissReminderGuide(userId, guideState.mode, permanently)
              setGuideState(null)
            }}
          />
        </Suspense>
      )}
    </section>
  )
}

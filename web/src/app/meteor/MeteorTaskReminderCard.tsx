// Meteor Task Reminder & Alarm card: 1:1 visual and functional parity with the
// capture review card (DraftReminderBar), writing directly to `db.reminders`
// with absolute date/time, per-device vs synced scope, target receiver preview,
// mode guide/tutorial modal, extra reminders, snooze, and shared-project
// collaborative urgent push (meteor-task-detail-and-subpages).
import { Suspense, useMemo, useState } from 'react'
import { dueToInstant, localDueOf, viewerZone } from '../../lib/dates'
import { lazy } from '../../lib/lazy'
import { useMembershipMap, useReminderRows } from '../../lib/localData'
import { useMeteorPrefs } from '../../lib/meteorPrefs'
import {
  defaultCaptureReminderAt,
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
import { getDeviceId, mutate } from '../../lib/ops'
import { addReminder, deleteReminder, setReminderUrgent, snoozeReminder, sortReminders, updateReminder } from '../../lib/reminders'
import type { Reminder, Task } from '../../lib/types'
import { Icon } from '../../ui'
import { showBulkToast } from '../bulk/toastStore'
import { navigate } from '../router'
import CollabUrgentToggle from './CollabUrgentToggle'
import { taskDetailCopy } from './meteorTaskDetailCopy'
import release from './release.json'
import { deviceSettingsCopy, inlineHints, modeLabels, scopeLabels } from './reminderCopy'

const ReminderGuideModal = lazy(() => import('./ReminderGuideModal'))

function defaultReminderCivilForTask(task: Task, zone: string, now = Date.now()): string {
  const local = localDueOf(task.due, zone)
  if (local?.date) {
    if (local.time) {
      const ms = dueToInstant(task.due!, zone)
      if (Number.isFinite(ms)) return formatAbsoluteReminderAt(ms, zone)
    }
    return `${local.date}T09:00`
  }
  return defaultCaptureReminderAt(now, zone)
}

function reminderCivilOf(rem: Reminder, task: Task, zone: string): string {
  if (typeof rem.fire_at === 'number' && Number.isFinite(rem.fire_at) && rem.fire_at > 0) {
    return formatAbsoluteReminderAt(rem.fire_at, zone)
  }
  return defaultReminderCivilForTask(task, zone)
}

function ExtraReminderRow({
  rem,
  index,
  task,
  zone,
  readOnly,
  busy,
}: {
  rem: Reminder
  index: number
  task: Task
  zone: string
  readOnly: boolean
  busy: boolean
}) {
  const [date = '', time = ''] = reminderCivilOf(rem, task, zone).split('T')

  async function updateCivil(nextDate: string, nextTime: string) {
    if (!nextDate || !nextTime || readOnly || busy) return
    const ms = parseAbsoluteReminderAt(`${nextDate}T${nextTime}`, zone)
    if (!ms) return
    await updateReminder(rem.id, { kind: 'absolute', fire_at: ms })
  }

  return (
    <div className="mt-td-extra-rem" data-testid={`meteor-extra-reminder-${index}`}>
      <span className="text-meta text-muted">{taskDetailCopy.extraReminderHeading(index)}</span>
      <input
        type="date"
        disabled={readOnly || busy}
        value={date}
        aria-label={inlineHints.reminderDateAria}
        className="mt-td-input"
        onChange={(e) => void updateCivil(e.target.value, time || '09:00')}
      />
      <input
        type="time"
        disabled={readOnly || busy}
        value={time}
        aria-label={inlineHints.reminderTimeAria}
        className="mt-td-input"
        onChange={(e) => void updateCivil(date, e.target.value)}
      />
      <button
        type="button"
        disabled={readOnly || busy}
        aria-pressed={!!rem.urgent}
        className={'mt-chip' + (rem.urgent ? ' is-primary' : '')}
        onClick={() => void setReminderUrgent(rem.id, !rem.urgent)}
      >
        <Icon name={rem.urgent ? 'alarm-clock' : 'bell'} size={12} />
        {rem.urgent ? taskDetailCopy.extraUrgentLabel : taskDetailCopy.extraNormalLabel}
      </button>
      {!readOnly && (
        <button
          type="button"
          className="mt-td-icon-pill"
          disabled={busy}
          aria-label={taskDetailCopy.removeReminderAria}
          onClick={() => void deleteReminder(rem.id)}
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
  canUrgentHere,
  thisDeviceReady,
  urgentReceiverNames,
  userId,
  busy,
  enabling,
  onEnableLocal,
}: {
  mode: ReminderMode
  scope: ReminderScope
  canUrgentHere: boolean
  thisDeviceReady: boolean
  urgentReceiverNames: string[]
  userId?: string
  busy: boolean
  enabling: boolean
  onEnableLocal: () => void
}) {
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
          <button type="button" disabled={busy || enabling} onClick={onEnableLocal}>
            {inlineHints.enableHere}
          </button>
        )}
        <button type="button" disabled={busy} onClick={() => navigate({ view: 'settings', section: 'notifications', page: 'push' })}>
          {inlineHints.openSettings}
        </button>
      </span>
    </div>
  )
}

function ReminderModeAndScopeRow({
  mode,
  scope,
  readOnly,
  busy,
  onPickMode,
  onPickScope,
}: {
  mode: 'none' | ReminderMode
  scope: ReminderScope
  readOnly: boolean
  busy: boolean
  onPickMode: (next: 'none' | ReminderMode) => void
  onPickScope: (next: ReminderScope) => void
}) {
  return (
    <div className="mt-rem-row">
      <div className="mt-rem-seg" role="group" aria-label={inlineHints.reminderModeAria}>
        <button type="button" disabled={readOnly || busy} aria-pressed={mode === 'none'} onClick={() => onPickMode('none')}>
          {modeLabels.none}
        </button>
        <button type="button" disabled={readOnly || busy} aria-pressed={mode === 'normal'} onClick={() => onPickMode('normal')}>
          <Icon name="bell" size={13} />{modeLabels.normal}
        </button>
        <button type="button" disabled={readOnly || busy} aria-pressed={mode === 'urgent'} className={mode === 'urgent' ? 'is-urgent' : ''} onClick={() => onPickMode('urgent')}>
          <Icon name="alarm-clock" size={13} />{modeLabels.urgent}
        </button>
      </div>
      {mode !== 'none' && (
        <div className="mt-rem-seg" role="group" aria-label={inlineHints.reminderScopeAria}>
          <button type="button" disabled={readOnly || busy} aria-pressed={scope === 'device'} onClick={() => onPickScope('device')}>
            {scopeLabels.device}
          </button>
          <button type="button" disabled={readOnly || busy} aria-pressed={scope === 'sync'} onClick={() => onPickScope('sync')}>
            {scopeLabels.sync}
          </button>
        </div>
      )}
    </div>
  )
}

export default function MeteorTaskReminderCard({
  task,
  userId,
  readOnly,
}: {
  task: Task
  userId?: string
  readOnly: boolean
}) {
  const zone = viewerZone()
  const prefs = useMeteorPrefs()
  const memberships = useMembershipMap()
  const rows = useReminderRows(task.id)
  const timeReminders = useMemo(
    () => sortReminders(rows.filter((r) => !r.deleted_at && r.kind !== 'arrive' && r.kind !== 'leave')),
    [rows],
  )
  const primary = timeReminders[0] ?? null
  const extras = timeReminders.slice(1)

  const [busy, setBusy] = useState(false)
  const [enabling, setEnabling] = useState(false)
  const [guideState, setGuideState] = useState<{ view: 'guide' | 'tutorial'; mode: ReminderMode } | null>(null)
  const [preferredScope, setPreferredScope] = useState<ReminderScope>(() => (userId ? reminderScopePref(userId) : 'sync'))

  const mode: 'none' | ReminderMode = !primary ? 'none' : primary.urgent ? 'urgent' : 'normal'
  const scope: ReminderScope = primary ? (primary.only_device ? 'device' : 'sync') : preferredScope
  const platform = detectDevicePlatform()
  const canUrgentHere = supportsUrgentAlarms(platform)
  const urgentReceivers = eligibleUrgentDevices(prefs)
  const thisDeviceReady = Object.values(prefs.devices).some((d) => d.platform === platform && d.acceptUrgent)
  const isShared = !!(task.project_id && memberships.has(task.project_id))

  const [remDate = '', remTime = ''] = (primary ? reminderCivilOf(primary, task, zone) : '').split('T')

  async function pickMode(next: 'none' | ReminderMode) {
    if (readOnly || busy || next === mode) return
    setBusy(true)
    try {
      if (next === 'none') {
        for (const r of timeReminders) await deleteReminder(r.id)
        return
      }
      if (!primary) {
        const civil = defaultReminderCivilForTask(task, zone)
        const fireAt = parseAbsoluteReminderAt(civil, zone) ?? Date.now() + 3_600_000
        const onlyDevice = scope === 'device' ? await getDeviceId() : ''
        await addReminder(task.id, {
          kind: 'absolute',
          fire_at: fireAt,
          urgent: next === 'urgent',
          only_device: onlyDevice,
        })
      } else {
        const civil = reminderCivilOf(primary, task, zone)
        const fireAt = parseAbsoluteReminderAt(civil, zone)
        if (primary.kind !== 'absolute' && fireAt) {
          await updateReminder(primary.id, { kind: 'absolute', fire_at: fireAt })
        }
        await setReminderUrgent(primary.id, next === 'urgent')
      }
      if (userId && needsReminderGuide(userId, next)) {
        setGuideState({ view: 'guide', mode: next })
      }
    } finally {
      setBusy(false)
    }
  }

  async function pickScope(next: ReminderScope) {
    if (readOnly || busy || next === scope) return
    setPreferredScope(next)
    if (userId) saveReminderScopePref(userId, next)
    if (!primary) return
    setBusy(true)
    try {
      const onlyDevice = next === 'device' ? await getDeviceId() : ''
      await mutate('reminder', primary.id, { only_device: onlyDevice })
    } finally {
      setBusy(false)
    }
  }

  async function changePrimaryCivil(nextDate: string, nextTime: string) {
    if (!primary || !nextDate || !nextTime || readOnly || busy) return
    const ms = parseAbsoluteReminderAt(`${nextDate}T${nextTime}`, zone)
    if (!ms) return
    await updateReminder(primary.id, { kind: 'absolute', fire_at: ms })
  }

  async function addExtraReminder() {
    if (readOnly || busy) return
    setBusy(true)
    try {
      const baseMs = primary?.fire_at ?? Date.now()
      const nextMs = Math.max(Date.now() + 1_800_000, baseMs + 3_600_000)
      const onlyDevice = scope === 'device' ? await getDeviceId() : ''
      await addReminder(task.id, {
        kind: 'absolute',
        fire_at: nextMs,
        urgent: mode === 'urgent',
        only_device: onlyDevice,
      })
    } finally {
      setBusy(false)
    }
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
        {primary && primary.delivered_at && !primary.dismissed_at && !readOnly && (
          <button
            type="button"
            className="mt-td-pill-btn"
            disabled={busy}
            onClick={() => void snoozeReminder(primary.id, '10m').then(() => showBulkToast(taskDetailCopy.snoozedToast, null))}
          >
            {taskDetailCopy.snooze10mBtn}
          </button>
        )}
      </div>

      <div className="mt-rem-bar is-in-card">
        <ReminderModeAndScopeRow
          mode={mode}
          scope={scope}
          readOnly={readOnly}
          busy={busy}
          onPickMode={(m) => void pickMode(m)}
          onPickScope={(s) => void pickScope(s)}
        />

        {mode !== 'none' && primary && (
          <>
            <div className="mt-rem-inputs">
              <input
                type="date"
                disabled={readOnly || busy}
                value={remDate}
                aria-label={inlineHints.reminderDateAria}
                onChange={(e) => void changePrimaryCivil(e.target.value, remTime || '09:00')}
              />
              <input
                type="time"
                disabled={readOnly || busy}
                value={remTime}
                aria-label={inlineHints.reminderTimeAria}
                onChange={(e) => void changePrimaryCivil(remDate, e.target.value)}
              />
              <button
                type="button"
                className="mt-rem-help"
                disabled={busy}
                onClick={() => setGuideState({ view: 'guide', mode })}
              >
                <Icon name="circle-help" size={13} />
                {inlineHints.guideTrigger}
              </button>
            </div>

            <ReminderReceiverHint
              mode={mode}
              scope={scope}
              canUrgentHere={canUrgentHere}
              thisDeviceReady={thisDeviceReady}
              urgentReceiverNames={urgentReceivers.map((d) => d.name)}
              userId={userId}
              busy={busy}
              enabling={enabling}
              onEnableLocal={() => void enableLocalUrgent()}
            />

            {extras.map((extra, idx) => (
              <ExtraReminderRow
                key={extra.id}
                rem={extra}
                index={idx + 1}
                task={task}
                zone={zone}
                readOnly={readOnly}
                busy={busy}
              />
            ))}

            {!readOnly && (
              <div>
                <button type="button" className="mt-td-quiet-add" disabled={busy} onClick={() => void addExtraReminder()}>
                  <Icon name="plus" size={13} />
                  {taskDetailCopy.addExtraReminderBtn}
                </button>
              </div>
            )}
          </>
        )}

        {isShared && <CollabUrgentToggle task={task} readOnly={readOnly} />}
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

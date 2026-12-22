// Meteor Task Reminder & Alarm card: 1:1 visual and functional parity with the
// capture review card (DraftReminderBar), buffered in MeteorTaskDetail draft
// until "保存" (meteor-task-detail-and-subpages, meteor-mobile-polish-and-buffered-detail).
import { Suspense, useState } from 'react'
import { viewerZone } from '../../lib/dates'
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
import { snoozeReminder } from '../../lib/reminders'
import type { Due, Task } from '../../lib/types'
import { Icon } from '../../ui'
import { showBulkToast } from '../bulk/toastStore'
import { navigate } from '../router'
import CollabUrgentToggle from './CollabUrgentToggle'
import { taskDetailCopy } from './meteorTaskDetailCopy'
import { defaultReminderCivilForDue, type DraftReminderItem } from './meteorTaskDraft'
import release from './release.json'
import { deviceSettingsCopy, inlineHints, modeLabels, scopeLabels } from './reminderCopy'

const ReminderGuideModal = lazy(() => import('./ReminderGuideModal'))

function ExtraReminderRow({
  item,
  index,
  readOnly,
  onUpdateCivil,
  onToggleUrgent,
  onRemove,
}: {
  item: DraftReminderItem
  index: number
  readOnly: boolean
  onUpdateCivil: (civil: string) => void
  onToggleUrgent: () => void
  onRemove: () => void
}) {
  const [date = '', time = ''] = item.civil.split('T')

  function updateCivil(nextDate: string, nextTime: string) {
    if (!nextDate || !nextTime || readOnly) return
    onUpdateCivil(`${nextDate}T${nextTime}`)
  }

  return (
    <div className="mt-td-extra-rem" data-testid={`meteor-extra-reminder-${index}`}>
      <span className="text-meta text-muted">{taskDetailCopy.extraReminderHeading(index)}</span>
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
  canUrgentHere,
  thisDeviceReady,
  urgentReceiverNames,
  userId,
  enabling,
  onEnableLocal,
}: {
  mode: ReminderMode
  scope: ReminderScope
  canUrgentHere: boolean
  thisDeviceReady: boolean
  urgentReceiverNames: string[]
  userId?: string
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
  readOnly,
  onPickMode,
  onPickScope,
}: {
  mode: 'none' | ReminderMode
  scope: ReminderScope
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
            {scopeLabels.device}
          </button>
          <button type="button" disabled={readOnly} aria-pressed={scope === 'sync'} onClick={() => onPickScope('sync')}>
            {scopeLabels.sync}
          </button>
        </div>
      )}
    </div>
  )
}

export default function MeteorTaskReminderCard({
  task,
  due,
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

  const primary = reminders[0] ?? null
  const extras = reminders.slice(1)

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

  const [remDate = '', remTime = ''] = (primary ? primary.civil : '').split('T')

  function pickMode(next: 'none' | ReminderMode) {
    if (readOnly || next === mode) return
    if (next === 'none') {
      onChangeReminders([])
      return
    }
    if (!primary) {
      const civil = defaultReminderCivilForDue(due, zone)
      onChangeReminders([
        {
          key: uuid(),
          civil,
          urgent: next === 'urgent',
          scope,
        },
      ])
    } else {
      onChangeReminders(reminders.map((r, i) => (i === 0 ? { ...r, urgent: next === 'urgent' } : r)))
    }
    if (userId && needsReminderGuide(userId, next)) {
      setGuideState({ view: 'guide', mode: next })
    }
  }

  function pickScope(next: ReminderScope) {
    if (readOnly || next === scope) return
    setPreferredScope(next)
    if (userId) saveReminderScopePref(userId, next)
    if (!primary) return
    onChangeReminders(reminders.map((r, i) => (i === 0 ? { ...r, scope: next } : r)))
  }

  function changePrimaryCivil(nextDate: string, nextTime: string) {
    if (!primary || !nextDate || !nextTime || readOnly) return
    onChangeReminders(reminders.map((r, i) => (i === 0 ? { ...r, civil: `${nextDate}T${nextTime}` } : r)))
  }

  function addExtraReminder() {
    if (readOnly) return
    const baseMs = (primary ? parseAbsoluteReminderAt(primary.civil, zone) : null) ?? Date.now()
    const nextMs = Math.max(Date.now() + 1_800_000, baseMs + 3_600_000)
    onChangeReminders([
      ...reminders,
      {
        key: uuid(),
        civil: formatAbsoluteReminderAt(nextMs, zone),
        urgent: mode === 'urgent',
        scope,
      },
    ])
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
          readOnly={readOnly}
          onPickMode={pickMode}
          onPickScope={pickScope}
        />

        {mode !== 'none' && primary && (
          <>
            <div className="mt-rem-inputs">
              <input
                type="date"
                disabled={readOnly}
                value={remDate}
                aria-label={inlineHints.reminderDateAria}
                onChange={(e) => changePrimaryCivil(e.target.value, remTime || '09:00')}
              />
              <input
                type="time"
                disabled={readOnly}
                value={remTime}
                aria-label={inlineHints.reminderTimeAria}
                onChange={(e) => changePrimaryCivil(remDate, e.target.value)}
              />
              <button
                type="button"
                className="mt-rem-help"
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
              enabling={enabling}
              onEnableLocal={() => void enableLocalUrgent()}
            />

            {extras.map((extra, idx) => (
              <ExtraReminderRow
                key={extra.key}
                item={extra}
                index={idx + 1}
                readOnly={readOnly}
                onUpdateCivil={(civil) =>
                  onChangeReminders(reminders.map((r) => (r.key === extra.key ? { ...r, civil } : r)))
                }
                onToggleUrgent={() =>
                  onChangeReminders(reminders.map((r) => (r.key === extra.key ? { ...r, urgent: !r.urgent } : r)))
                }
                onRemove={() => onChangeReminders(reminders.filter((r) => r.key !== extra.key))}
              />
            ))}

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

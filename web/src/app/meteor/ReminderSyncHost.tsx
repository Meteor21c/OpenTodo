// Lazy-loaded foreground host for:
// 1) Syncing current device record into user_prefs.meteor_prefs.devices
// 2) Non-blocking arrival notice when synced personal urgent alarms arrive on an opted-in device
// 3) Grouped multi-select prompt when shared-project collaborators send an urgent push
import { useEffect, useMemo, useState } from 'react'
import { instantToLocalDue, viewerZone } from '../../lib/dates'
import { useEncryption } from '../../lib/e2ee'
import { useLiveTasks } from '../../lib/liveTasks'
import { useMembershipMap, useProjectsLoaded, useUserPrefsRow } from '../../lib/localData'
import { compactDate } from '../../lib/meteorAgenda'
import { useMeteorPrefs } from '../../lib/meteorPrefs'
import {
  detectDevicePlatform,
  findArrivedUrgentReminders,
  findPendingCollabPushes,
  markPushesHandled,
  markUrgentSeen,
  parseAbsoluteReminderAt,
  readHandledPushes,
  setDeviceAcceptUrgent,
  supportsUrgentAlarms,
  syncCurrentDeviceRecord,
  useAllReminders,
  type ArrivedUrgentItem,
  type PendingCollabPushItem,
} from '../../lib/meteorReminders'
import { getDeviceId } from '../../lib/ops'
import { addReminder } from '../../lib/reminders'
import { shellTitlesEnabled } from '../../lib/shellPublish'
import type { User } from '../../lib/types'
import { Button, Dialog, DialogFooter, Icon, Switch } from '../../ui'
import { showBulkToast } from '../bulk/toastStore'
import { navigate } from '../router'
import release from './release.json'
import { syncHostCopy } from './reminderCopy'

function formatInstantShort(ms: number, zone: string): string {
  const local = instantToLocalDue(ms, zone)
  return `${compactDate(local.date)} ${local.time ?? '09:00'}`
}

function CollabPushDialog({
  pendingPushes,
  activeTab,
  setActiveTab,
  selected,
  alarmTimes,
  setAlarmTimes,
  canUrgent,
  acceptUrgent,
  enableHere,
  setEnableHere,
  busy,
  onTogglePush,
  onSetVisibleSelected,
  onAccept,
  onDefer,
  onIgnore,
}: {
  pendingPushes: PendingCollabPushItem[]
  activeTab: string
  setActiveTab: (id: string) => void
  selected: Set<string>
  alarmTimes: Record<string, string>
  setAlarmTimes: React.Dispatch<React.SetStateAction<Record<string, string>>>
  canUrgent: boolean
  acceptUrgent: boolean
  enableHere: boolean
  setEnableHere: (on: boolean) => void
  busy: boolean
  onTogglePush: (pushId: string) => void
  onSetVisibleSelected: (items: PendingCollabPushItem[], on: boolean) => void
  onAccept: (items: PendingCollabPushItem[]) => void
  onDefer: () => void
  onIgnore: () => void
}) {
  const projectGroups = useMemo(() => {
    const map = new Map<string, { id: string; name: string; items: PendingCollabPushItem[] }>()
    for (const item of pendingPushes) {
      const entry = map.get(item.projectId)
      if (entry) entry.items.push(item)
      else map.set(item.projectId, { id: item.projectId, name: item.projectName, items: [item] })
    }
    return [...map.values()]
  }, [pendingPushes])

  const visiblePushes = activeTab === 'all' || !projectGroups.some((g) => g.id === activeTab)
    ? pendingPushes
    : pendingPushes.filter((p) => p.projectId === activeTab)
  const selectedAll = pendingPushes.filter((p) => selected.has(p.pushId))
  const allVisibleSelected = visiblePushes.length > 0 && visiblePushes.every((p) => selected.has(p.pushId))

  return (
    <Dialog
      title={syncHostCopy.collabTitle}
      size="lg"
      testId="meteor-collab-push-dialog"
      onClose={onDefer}
    >
      <div className="space-y-3">
        <p className="text-meta text-muted">{syncHostCopy.collabDesc}</p>

        {projectGroups.length > 1 && (
          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label={syncHostCopy.collabTitle}>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'all'}
              onClick={() => setActiveTab('all')}
              className={
                'min-h-8 rounded-full border px-3 py-1 text-meta transition-colors ' +
                (activeTab === 'all' ? 'border-accent bg-accent font-medium text-on-accent' : 'border-default bg-surface text-default hover:bg-hover')
              }
            >
              {syncHostCopy.allProjects}（{pendingPushes.length}）
            </button>
            {projectGroups.map((group) => (
              <button
                key={group.id}
                type="button"
                role="tab"
                aria-selected={activeTab === group.id}
                onClick={() => setActiveTab(group.id)}
                className={
                  'min-h-8 rounded-full border px-3 py-1 text-meta transition-colors ' +
                  (activeTab === group.id ? 'border-accent bg-accent font-medium text-on-accent' : 'border-default bg-surface text-default hover:bg-hover')
                }
              >
                {group.name}（{group.items.length}）
              </button>
            ))}
          </div>
        )}

        <div className="flex items-center justify-end">
          <Button size="sm" variant="ghost" onClick={() => onSetVisibleSelected(visiblePushes, !allVisibleSelected)}>
            {allVisibleSelected ? syncHostCopy.clearAll : syncHostCopy.selectAll}
          </Button>
        </div>

        <ul className="max-h-72 space-y-2 overflow-y-auto">
          {visiblePushes.map((item) => {
            const checked = selected.has(item.pushId)
            const val = alarmTimes[item.pushId] || item.defaultAlarmAt
            const [d = '', tm = '09:00'] = val.split('T')
            return (
              <li
                key={item.pushId}
                className={
                  'rounded-control border px-3 py-2.5 transition-colors ' +
                  (checked ? 'border-accent bg-subtle' : 'border-default bg-surface')
                }
                data-collab-push={item.pushId}
              >
                <label className="flex cursor-pointer items-start gap-2.5">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => onTogglePush(item.pushId)}
                    className="mt-1 h-4 w-4 shrink-0 accent-(--ot-accent)"
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5 text-body font-medium text-default">
                      <span className="truncate">{item.title}</span>
                      <span className="rounded-full border border-soft px-2 py-0.5 text-meta font-normal text-muted">
                        {item.projectName}
                      </span>
                    </div>
                    <div className="text-meta text-muted">{syncHostCopy.fromSender(item.senderName)}</div>
                  </div>
                </label>
                <div className="mt-2 flex flex-wrap items-center gap-2 ps-6">
                  <Icon name="alarm-clock" size="sm" className="text-accent" />
                  <input
                    type="date"
                    value={d}
                    aria-label={syncHostCopy.alarmDateAria(item.title)}
                    className="min-h-8 rounded-control border border-input bg-surface px-2 text-meta text-default"
                    onChange={(e) => {
                      if (!e.target.value) return
                      setAlarmTimes((prev) => ({ ...prev, [item.pushId]: `${e.target.value}T${tm}` }))
                    }}
                  />
                  <input
                    type="time"
                    value={tm}
                    aria-label={syncHostCopy.alarmTimeAria(item.title)}
                    className="min-h-8 rounded-control border border-input bg-surface px-2 text-meta text-default"
                    onChange={(e) => {
                      if (!e.target.value) return
                      setAlarmTimes((prev) => ({ ...prev, [item.pushId]: `${d}T${e.target.value}` }))
                    }}
                  />
                  {!item.hasTaskTime && <span className="text-meta text-muted">{syncHostCopy.undatedHint}</span>}
                </div>
              </li>
            )
          })}
        </ul>

        {canUrgent && !acceptUrgent && (
          <div className="rounded-control border border-default bg-subtle px-3 py-2">
            <Switch label={syncHostCopy.enableHereOption} checked={enableHere} onChange={setEnableHere} />
          </div>
        )}

        <DialogFooter>
          <Button variant="ghost" disabled={busy} onClick={onIgnore}>{syncHostCopy.ignoreForever}</Button>
          <Button variant="secondary" disabled={busy} onClick={onDefer}>{syncHostCopy.deferNext}</Button>
          <Button variant="primary" disabled={busy || selectedAll.length === 0} onClick={() => onAccept(selectedAll)}>
            {syncHostCopy.addSelected(selectedAll.length)}
          </Button>
        </DialogFooter>
      </div>
    </Dialog>
  )
}

function ArrivedUrgentDialog({
  items,
  zone,
  onAcknowledge,
}: {
  items: ArrivedUrgentItem[]
  zone: string
  onAcknowledge: (openSettings: boolean) => void
}) {
  return (
    <Dialog
      title={syncHostCopy.arrivedTitle}
      size="sm"
      testId="meteor-urgent-arrived-dialog"
      onClose={() => onAcknowledge(false)}
    >
      <div className="space-y-3">
        <p className="text-meta text-muted">{syncHostCopy.arrivedDesc}</p>
        <ul className="max-h-60 divide-y divide-(--ot-border) overflow-y-auto rounded-control border border-default">
          {items.map((item) => (
            <li key={`${item.reminderId}:${item.fireAt}`} className="flex items-center justify-between gap-2 px-3 py-2">
              <span className="flex min-w-0 items-center gap-2 text-body font-medium text-default">
                <Icon name="alarm-clock" size="sm" className="shrink-0 text-accent" />
                <span className="truncate">{item.title}</span>
              </span>
              <span className="shrink-0 text-meta tabular-nums text-muted">
                {formatInstantShort(item.fireAt, zone)}
              </span>
            </li>
          ))}
        </ul>
        <DialogFooter>
          <Button variant="secondary" onClick={() => onAcknowledge(true)}>{syncHostCopy.manageSwitch}</Button>
          <Button variant="primary" onClick={() => onAcknowledge(false)}>{syncHostCopy.gotIt}</Button>
        </DialogFooter>
      </div>
    </Dialog>
  )
}

export default function ReminderSyncHost({ user }: { user: User }) {
  const enc = useEncryption()
  const locked = enc.recordMissing || !!enc.migration || (enc.enabled && !enc.unlocked)
  const prefs = useMeteorPrefs()
  const userPrefsRow = useUserPrefsRow()
  const tasks = useLiveTasks()
  const reminders = useAllReminders()
  const projects = useProjectsLoaded()
  const memberships = useMembershipMap()

  const [deviceId, setDeviceId] = useState('')
  const [hideTitles, setHideTitles] = useState(false)
  const [handledVersion, setHandledVersion] = useState(0)
  const [sessionDeferred, setSessionDeferred] = useState<Set<string>>(() => new Set())
  const [dismissedArrived, setDismissedArrived] = useState<Set<string>>(() => new Set())
  const [activeTab, setActiveTab] = useState<string>('all')
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [alarmTimes, setAlarmTimes] = useState<Record<string, string>>({})
  const [enableHere, setEnableHere] = useState(true)
  const [busy, setBusy] = useState(false)

  const platform = detectDevicePlatform()
  const canUrgent = supportsUrgentAlarms(platform)
  const zone = viewerZone()

  useEffect(() => {
    if (locked) return
    let alive = true
    const syncDevice = () => {
      void getDeviceId().then(async (did) => {
        if (!alive) return
        setDeviceId(did)
        await syncCurrentDeviceRecord(user.id, release.version).catch(() => undefined)
        const titlesOn = await shellTitlesEnabled().catch(() => true)
        if (alive) setHideTitles(!titlesOn)
      })
    }
    syncDevice()
    const onVisible = () => { if (document.visibilityState === 'visible') syncDevice() }
    document.addEventListener('visibilitychange', onVisible)
    return () => { alive = false; document.removeEventListener('visibilitychange', onVisible) }
  }, [locked, user.id])

  const acceptUrgent = canUrgent && !!deviceId && prefs.devices[deviceId]?.acceptUrgent === true

  const pendingPushes = useMemo<PendingCollabPushItem[]>(() => {
    if (locked || !tasks || !projects) return []
    void handledVersion
    return findPendingCollabPushes({
      tasks, projects, memberships, userId: user.id,
      handled: readHandledPushes(user.id), sessionDeferred, now: Date.now(), zone,
    })
  }, [locked, tasks, projects, memberships, user.id, handledVersion, sessionDeferred, zone])

  const arrivedUrgents = useMemo<ArrivedUrgentItem[]>(() => {
    if (locked || !tasks || !projects || !reminders || !deviceId || !acceptUrgent) return []
    void handledVersion
    return findArrivedUrgentReminders({
      reminders, tasks, projects, userId: user.id, currentDeviceId: deviceId, acceptUrgent,
      now: Date.now(), away: userPrefsRow?.away, hideTitles: hideTitles || enc.enabled,
    }).filter((item) => !dismissedArrived.has(`${item.reminderId}:${item.fireAt}`))
  }, [locked, tasks, projects, reminders, deviceId, acceptUrgent, user.id, handledVersion, userPrefsRow?.away, hideTitles, enc.enabled, dismissedArrived])

  useEffect(() => {
    if (!pendingPushes.length) return
    setSelected((prev) => {
      const liveIds = new Set(pendingPushes.map((p) => p.pushId))
      const next = new Set([...prev].filter((id) => liveIds.has(id)))
      for (const p of pendingPushes) if (!(p.pushId in alarmTimes)) next.add(p.pushId)
      return next
    })
    setAlarmTimes((prev) => {
      let changed = false
      const next = { ...prev }
      for (const p of pendingPushes) {
        if (!(p.pushId in next)) { next[p.pushId] = p.defaultAlarmAt; changed = true }
      }
      return changed ? next : prev
    })
  }, [pendingPushes]) // eslint-disable-line react-hooks/exhaustive-deps

  function togglePush(pushId: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(pushId)) next.delete(pushId)
      else next.add(pushId)
      return next
    })
  }

  function setVisibleSelected(items: PendingCollabPushItem[], on: boolean) {
    setSelected((prev) => {
      const next = new Set(prev)
      for (const item of items) {
        if (on) next.add(item.pushId)
        else next.delete(item.pushId)
      }
      return next
    })
  }

  async function handleAcceptPushes(chosen: PendingCollabPushItem[]) {
    if (busy || chosen.length === 0) return
    setBusy(true)
    try {
      const created: Array<{ id: string; fireAt: number }> = []
      const addedIds: string[] = []
      for (const item of chosen) {
        const fireAt = parseAbsoluteReminderAt(alarmTimes[item.pushId] || item.defaultAlarmAt, zone)
        if (fireAt === null) continue
        const remId = await addReminder(item.taskId, { kind: 'absolute', fire_at: fireAt, urgent: true })
        created.push({ id: remId, fireAt })
        addedIds.push(item.pushId)
      }
      if (created.length) markUrgentSeen(user.id, created)
      if (addedIds.length) markPushesHandled(user.id, addedIds, 'added')
      const rest = pendingPushes.filter((p) => !addedIds.includes(p.pushId)).map((p) => p.pushId)
      if (rest.length) setSessionDeferred((prev) => new Set([...prev, ...rest]))
      if (canUrgent && !acceptUrgent && enableHere) {
        await setDeviceAcceptUrgent(user.id, true, { platform, appVersion: release.version }).catch(() => undefined)
      }
      setHandledVersion((v) => v + 1)
      if (addedIds.length) showBulkToast(syncHostCopy.addedToast(addedIds.length), null)
    } finally {
      setBusy(false)
    }
  }

  function handleDeferPushes() {
    setSessionDeferred((prev) => new Set([...prev, ...pendingPushes.map((p) => p.pushId)]))
  }

  function handleIgnorePushes() {
    markPushesHandled(user.id, pendingPushes.map((p) => p.pushId), 'ignored')
    setHandledVersion((v) => v + 1)
  }

  function acknowledgeArrived(openSettings: boolean) {
    markUrgentSeen(user.id, arrivedUrgents.map((item) => ({ id: item.reminderId, fireAt: item.fireAt })))
    setDismissedArrived((prev) => new Set([...prev, ...arrivedUrgents.map((i) => `${i.reminderId}:${i.fireAt}`)]))
    setHandledVersion((v) => v + 1)
    if (openSettings) navigate({ view: 'settings', section: 'notifications', page: 'push' })
  }

  if (locked) return null
  if (pendingPushes.length > 0) {
    return (
      <CollabPushDialog
        pendingPushes={pendingPushes}
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        selected={selected}
        alarmTimes={alarmTimes}
        setAlarmTimes={setAlarmTimes}
        canUrgent={canUrgent}
        acceptUrgent={acceptUrgent}
        enableHere={enableHere}
        setEnableHere={setEnableHere}
        busy={busy}
        onTogglePush={togglePush}
        onSetVisibleSelected={setVisibleSelected}
        onAccept={(items) => void handleAcceptPushes(items)}
        onDefer={handleDeferPushes}
        onIgnore={handleIgnorePushes}
      />
    )
  }
  if (arrivedUrgents.length > 0) {
    return <ArrivedUrgentDialog items={arrivedUrgents} zone={zone} onAcknowledge={acknowledgeArrived} />
  }
  return null
}

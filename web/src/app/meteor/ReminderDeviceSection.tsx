// Lazy-loaded per-device urgent alarm opt-in, custom device naming and synced
// client directory inside Settings -> Notifications (meteor-reminders-and-urgent-push).
import { Suspense, useEffect, useMemo, useState } from 'react'
import { composing } from '../../lib/composeKey'
import { relativeTime } from '../../lib/dates'
import { lazy } from '../../lib/lazy'
import { useMeteorPrefs } from '../../lib/meteorPrefs'
import {
  defaultDeviceName,
  detectDevicePlatform,
  platformShortLabel,
  removeDeviceRecord,
  renameDeviceRecord,
  setDeviceAcceptUrgent,
  supportsUrgentAlarms,
  syncCurrentDeviceRecord,
  type ReminderMode,
} from '../../lib/meteorReminders'
import { getDeviceId } from '../../lib/ops'
import { currentUserId } from '../../lib/sharing'
import { Badge, Button, Icon, Input, SettingRow, SettingsSection, Switch } from '../../ui'
import { showBulkToast } from '../bulk/toastStore'
import release from './release.json'
import { deviceSettingsCopy } from './reminderCopy'

const ReminderGuideModal = lazy(() => import('./ReminderGuideModal'))

export default function ReminderDeviceSection() {
  const prefs = useMeteorPrefs()
  const platform = detectDevicePlatform()
  const canUrgent = supportsUrgentAlarms(platform)
  const [deviceId, setDeviceId] = useState<string>('')
  const [userId, setUserId] = useState<string>('')
  const [busy, setBusy] = useState(false)
  const [nameDraft, setNameDraft] = useState('')
  const [modal, setModal] = useState<{ view: 'guide' | 'tutorial'; mode?: ReminderMode } | null>(null)

  useEffect(() => {
    let active = true
    void Promise.all([getDeviceId(), currentUserId()]).then(async ([did, uid]) => {
      if (!active) return
      setDeviceId(did)
      if (uid) {
        setUserId(uid)
        const rec = await syncCurrentDeviceRecord(uid, release.version).catch(() => null)
        if (active && rec) setNameDraft(rec.name)
      }
    })
    return () => { active = false }
  }, [])

  const currentRecord = deviceId ? prefs.devices[deviceId] : undefined
  const acceptUrgent = canUrgent && currentRecord?.acceptUrgent === true

  useEffect(() => {
    if (currentRecord?.name) setNameDraft(currentRecord.name)
    else if (!nameDraft) setNameDraft(defaultDeviceName(platform))
  }, [currentRecord?.name, platform]) // eslint-disable-line react-hooks/exhaustive-deps

  const deviceList = useMemo(
    () => Object.values(prefs.devices).sort((a, b) => (a.id === deviceId ? -1 : b.id === deviceId ? 1 : b.lastSyncedAt - a.lastSyncedAt)),
    [prefs.devices, deviceId],
  )

  async function toggleUrgent(next: boolean) {
    if (!userId || !canUrgent || busy) return
    setBusy(true)
    try {
      const enabled = await setDeviceAcceptUrgent(userId, next, { platform, appVersion: release.version })
      showBulkToast(enabled ? deviceSettingsCopy.enabledToast : deviceSettingsCopy.disabledToast, null)
    } finally {
      setBusy(false)
    }
  }

  async function saveDeviceName() {
    if (!deviceId || !nameDraft.trim() || busy) return
    setBusy(true)
    try {
      await renameDeviceRecord(deviceId, nameDraft.trim())
      showBulkToast(deviceSettingsCopy.savedNameToast, null)
    } finally {
      setBusy(false)
    }
  }

  async function removeDevice(id: string) {
    if (busy || id === deviceId) return
    setBusy(true)
    try {
      await removeDeviceRecord(id)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <SettingsSection title={deviceSettingsCopy.sectionTitle} description={deviceSettingsCopy.sectionDesc}>
        <SettingRow
          label={deviceSettingsCopy.acceptLabel}
          description={canUrgent ? deviceSettingsCopy.acceptDesc : deviceSettingsCopy.acceptWebDesc}
          status={
            <Badge hue={acceptUrgent ? 'green' : 'slate'}>
              {acceptUrgent ? deviceSettingsCopy.urgentOnBadge : deviceSettingsCopy.urgentOffBadge}
            </Badge>
          }
          control={
            <Switch
              checked={acceptUrgent}
              disabled={!canUrgent || busy || !userId}
              label={deviceSettingsCopy.acceptLabel}
              hideLabel
              onChange={(on) => void toggleUrgent(on)}
            />
          }
        />

        <SettingRow
          label={deviceSettingsCopy.deviceNameLabel}
          description={platformShortLabel(platform)}
          control={
            <div className="flex items-center gap-2">
              <Input
                value={nameDraft}
                maxLength={48}
                placeholder={deviceSettingsCopy.deviceNamePlaceholder}
                aria-label={deviceSettingsCopy.deviceNameLabel}
                className="w-44"
                onChange={(e) => setNameDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (composing(e)) return
                  if (e.key === 'Enter') void saveDeviceName()
                }}
              />
              <Button
                size="sm"
                variant="secondary"
                disabled={busy || !nameDraft.trim() || nameDraft.trim() === (currentRecord?.name ?? '')}
                onClick={() => void saveDeviceName()}
              >
                {deviceSettingsCopy.saveName}
              </Button>
            </div>
          }
        />

        <div className="flex flex-wrap gap-2 py-2.5">
          <Button size="sm" variant="secondary" icon="book-open" onClick={() => setModal({ view: 'tutorial' })}>
            {deviceSettingsCopy.openTutorial}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setModal({ view: 'guide', mode: 'normal' })}>
            {deviceSettingsCopy.openNormalGuide}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setModal({ view: 'guide', mode: 'urgent' })}>
            {deviceSettingsCopy.openUrgentGuide}
          </Button>
        </div>

        <div className="space-y-2 border-t border-soft pt-3" data-testid="meteor-device-registry">
          <div className="text-body font-medium text-default">{deviceSettingsCopy.registryTitle}</div>
          {deviceList.length === 0 ? (
            <p className="text-meta text-muted">{deviceSettingsCopy.registryEmpty}</p>
          ) : (
            <ul className="divide-y divide-(--ot-border) rounded-control border border-default">
              {deviceList.map((dev) => {
                const isSelf = dev.id === deviceId
                return (
                  <li key={dev.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2" data-device-id={dev.id}>
                    <div className="flex min-w-0 items-center gap-2.5">
                      <Icon name={dev.platform === 'web' ? 'globe' : dev.platform === 'mac' || dev.platform === 'windows' ? 'monitor' : 'alarm-clock'} className="shrink-0 text-muted" />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 text-body font-medium text-default">
                          <span className="truncate">{dev.name}</span>
                          <span className="text-meta font-normal text-muted">· {platformShortLabel(dev.platform)}</span>
                          {isSelf && <Badge hue="blue">{deviceSettingsCopy.thisDeviceBadge}</Badge>}
                        </div>
                        <div className="text-meta text-muted">
                          {dev.appVersion ? `${deviceSettingsCopy.versionPrefix}${dev.appVersion} · ` : ''}
                          {dev.lastSyncedAt ? relativeTime(dev.lastSyncedAt) : ''}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge hue={dev.acceptUrgent ? 'green' : 'slate'}>
                        {dev.acceptUrgent ? deviceSettingsCopy.urgentOnBadge : deviceSettingsCopy.urgentOffBadge}
                      </Badge>
                      {!isSelf && (
                        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void removeDevice(dev.id)}>
                          {deviceSettingsCopy.removeDevice}
                        </Button>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </SettingsSection>

      {modal && (
        <Suspense fallback={null}>
          <ReminderGuideModal
            initialView={modal.view}
            mode={modal.mode}
            onClose={() => setModal(null)}
          />
        </Suspense>
      )}
    </>
  )
}

// Compact, zero-side-effect notification & urgent-alarm health detector and
// 1-tap quick-setup card for Lists ("清单") and Today ("今天") (R29/R30).
// Stays visible with a plain-Chinese risk hint whenever notifications or
// per-device urgent alarm reception are off, and collapses to a 1-line quick
// settings bar in Lists once everything is enabled.
import { Suspense, useCallback, useEffect, useState } from 'react'
import { lazy } from '../../lib/lazy'
import { useMeteorPrefs } from '../../lib/meteorPrefs'
import {
  detectDevicePlatform,
  localAcceptUrgent,
  readDeviceNotifHealth,
  readStoredPushIncludeContent,
  setDeviceAcceptUrgent,
  setLocalPushEnabledMeta,
  supportsUrgentAlarms,
  syncCurrentDeviceRecord,
  type DeviceNotifHealth,
} from '../../lib/meteorReminders'
import { getDeviceId } from '../../lib/ops'
import { allowUrgentAlarms, has as shellHas } from '../../lib/shell'
import { setShellNotifications } from '../../lib/shellPublish'
import { Icon } from '../../ui'
import { showBulkToast } from '../bulk/toastStore'
import { navigate } from '../router'
import release from './release.json'
import { deviceSettingsCopy, healthCardCopy } from './reminderCopy'

const ReminderGuideModal = lazy(() => import('./ReminderGuideModal'))

type UrgentStatus = 'on' | 'off' | 'web-unsupported'

function computeHealthCopy(notifStatus: DeviceNotifHealth, urgentMissing: boolean, canUrgent: boolean) {
  // P1-3: unsupported & local-only are NEVER treated as fully ready green!
  const notifMissing = notifStatus === 'off' || notifStatus === 'denied' || notifStatus === 'unsupported' || notifStatus === 'local-only'
  const headline = notifStatus === 'unsupported'
    ? healthCardCopy.warnTitleUnsupported
    : notifMissing && urgentMissing
      ? healthCardCopy.warnTitleBoth
      : notifStatus === 'denied'
        ? healthCardCopy.warnTitleDenied
        : notifStatus === 'local-only'
          ? healthCardCopy.warnTitleLocalOnly
          : notifMissing
            ? healthCardCopy.warnTitleNotif
            : urgentMissing
              ? healthCardCopy.warnTitleUrgent
              : canUrgent
                ? healthCardCopy.readyTitleClient
                : healthCardCopy.readyTitleWeb

  const riskText = notifStatus === 'unsupported'
    ? healthCardCopy.riskNotifUnsupported
    : notifMissing && urgentMissing
      ? healthCardCopy.riskBoth
      : notifStatus === 'denied'
        ? healthCardCopy.riskNotifDenied
        : notifStatus === 'local-only'
          ? healthCardCopy.riskNotifLocalOnly
          : notifMissing
            ? (canUrgent ? healthCardCopy.riskNotifClient : healthCardCopy.riskNotifWeb)
            : urgentMissing
              ? healthCardCopy.riskUrgentOnly
              : ''

  return { notifMissing, headline, riskText }
}

async function requestDeviceNotifications(
  notifStatus: DeviceNotifHealth,
  inShell: boolean,
  hasDesktopBridge: boolean,
  openTutorial: () => void,
  refreshStatus: () => Promise<void>,
): Promise<'enabled' | 'local-only' | 'failed'> {
  if (notifStatus === 'unsupported') {
    openTutorial()
    return 'failed'
  }
  if (notifStatus === 'denied') {
    if (hasDesktopBridge) {
      await window.meteorDesktop?.publish({ kind: 'notification-settings' }).catch(openTutorial)
    } else {
      openTutorial()
    }
    return 'failed'
  }
  if (inShell) {
    const perm = await setShellNotifications(true)
    await refreshStatus()
    if (perm === 'denied') {
      showBulkToast(healthCardCopy.notifDeniedToast, null)
      if (hasDesktopBridge) {
        await window.meteorDesktop?.publish({ kind: 'notification-settings' }).catch(openTutorial)
      } else {
        openTutorial()
      }
      return 'failed'
    }
    return 'enabled'
  }
  if (typeof Notification === 'undefined') {
    openTutorial()
    return 'failed'
  }
  // P1-3: preserve user's existing includeContent privacy choice instead of forcing true!
  const includeContent = await readStoredPushIncludeContent()
  if (typeof navigator !== 'undefined' && !!navigator.serviceWorker?.controller) {
    try {
      const { enablePush } = await import('../../lib/push')
      await enablePush(includeContent)
      await refreshStatus()
      return 'enabled'
    } catch {
      // Do NOT falsely mark push:enabled=true when subscription failed; keep local fallback intact.
    }
  }
  const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission()
  await refreshStatus()
  if (perm === 'granted') {
    return 'local-only'
  }
  if (perm === 'denied') {
    showBulkToast(healthCardCopy.notifDeniedToast, null)
    openTutorial()
  }
  return 'failed'
}

function QuickSwitchesPanel({
  canUrgent,
  urgentOn,
  notifStatus,
  hasDesktopBridge,
  busy,
  onToggleUrgent,
  onToggleNotif,
  onOpenTutorial,
}: {
  canUrgent: boolean
  urgentOn: boolean
  notifStatus: DeviceNotifHealth
  hasDesktopBridge: boolean
  busy: boolean
  onToggleUrgent: (next: boolean) => void
  onToggleNotif: (next: boolean) => void
  onOpenTutorial: () => void
}) {
  const notifOn = notifStatus === 'on'
  const permText = notifStatus === 'unsupported'
    ? '当前浏览器不支持'
    : notifStatus === 'denied'
      ? '已被系统拦截'
      : notifStatus === 'on' || notifStatus === 'local-only'
        ? '已允许'
        : '尚未授权'
  const channelText = notifStatus === 'on'
    ? '已就绪'
    : notifStatus === 'local-only'
      ? '仅页面打开时本地后备（后台推送未订阅）'
      : notifStatus === 'unsupported'
        ? '不可用'
        : '未开启'

  function sendTestLocal() {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') {
      showBulkToast(healthCardCopy.testLocalUnsupportedToast, null)
      return
    }
    try {
      new Notification('流星日程测试提醒', { body: '本机通知权限正常，到点将按此形式弹出。' })
      showBulkToast(healthCardCopy.testLocalSentToast, null)
    } catch {
      showBulkToast(healthCardCopy.testLocalUnsupportedToast, null)
    }
  }

  return (
    <div className="mt-rem-health-drawer" data-testid="meteor-reminder-quick-drawer">
      <div className="mt-rem-health-row" data-testid="meteor-health-facts">
        <div className="mt-rem-health-row-txt">
          <strong>{healthCardCopy.statusPermLabel}：{permText}</strong>
          <span>{healthCardCopy.statusChannelLabel}：{channelText}</span>
        </div>
        {notifStatus !== 'unsupported' && (
          <button type="button" className="mt-td-pill-btn" onClick={sendTestLocal}>
            <Icon name="bell" size={12} />
            {healthCardCopy.testLocalBtn}
          </button>
        )}
      </div>
      {canUrgent && (
        <div className="mt-rem-health-row">
          <div className="mt-rem-health-row-txt">
            <strong>{healthCardCopy.switchUrgentLabel}</strong>
            <span>{healthCardCopy.switchUrgentDesc}</span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={urgentOn}
            aria-label={healthCardCopy.switchUrgentLabel}
            disabled={busy}
            data-testid="meteor-quick-urgent-switch"
            className={'mt-inline-switch' + (urgentOn ? ' is-on' : '')}
            onClick={() => onToggleUrgent(!urgentOn)}
          >
            <i />
          </button>
        </div>
      )}

      {notifStatus !== 'unsupported' && (
        <div className="mt-rem-health-row">
          <div className="mt-rem-health-row-txt">
            <strong>{healthCardCopy.switchNotifLabel}</strong>
            <span>{healthCardCopy.switchNotifDesc}</span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={notifOn}
            aria-label={healthCardCopy.switchNotifLabel}
            disabled={busy}
            data-testid="meteor-quick-notif-switch"
            className={'mt-inline-switch' + (notifOn ? ' is-on' : '')}
            onClick={() => onToggleNotif(!notifOn)}
          >
            <i />
          </button>
        </div>
      )}

      <div className="mt-rem-health-links">
        {hasDesktopBridge && (
          <button
            type="button"
            className="mt-td-pill-btn"
            onClick={() => void window.meteorDesktop?.publish({ kind: 'preferences' }).catch(onOpenTutorial)}
          >
            <Icon name="sliders-horizontal" size={12} />
            {healthCardCopy.desktopPrefsBtn}
          </button>
        )}
        <button type="button" className="mt-td-pill-btn" onClick={onOpenTutorial}>
          <Icon name="book-open" size={12} />
          {healthCardCopy.tutorialBtn}
        </button>
        <button
          type="button"
          className="mt-td-pill-btn"
          data-testid="meteor-open-full-reminder-settings"
          onClick={() => navigate({ view: 'settings', section: 'notifications', page: 'push' })}
        >
          <Icon name="settings" size={12} />
          {healthCardCopy.fullSettingsBtn}
        </button>
      </div>
    </div>
  )
}

export default function ReminderHealthCard({
  userId,
  variant,
}: {
  userId: string
  variant: 'hub' | 'today'
}) {
  const prefs = useMeteorPrefs()
  const platform = detectDevicePlatform()
  const canUrgent = supportsUrgentAlarms(platform)
  const inShell = shellHas('reminders')
  const hasDesktopBridge = typeof window !== 'undefined' && window.meteorDesktop?.protocol === 1

  const [deviceId, setDeviceId] = useState('')
  const [notifStatus, setNotifStatus] = useState<DeviceNotifHealth>('checking')
  const [expanded, setExpanded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [showTutorial, setShowTutorial] = useState(false)

  const refreshStatus = useCallback(async () => {
    const next = await readDeviceNotifHealth(inShell).catch((): DeviceNotifHealth => 'off')
    setNotifStatus(next)
  }, [inShell])

  useEffect(() => {
    let alive = true
    void getDeviceId().then((did) => {
      if (!alive) return
      setDeviceId(did)
      void syncCurrentDeviceRecord(userId, release.version).catch(() => null)
    })
    void refreshStatus()
    const onVisible = () => { if (document.visibilityState === 'visible') void refreshStatus() }
    const onFocus = () => void refreshStatus()
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onFocus)
    return () => {
      alive = false
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onFocus)
    }
  }, [userId, refreshStatus])

  const storedDevice = deviceId ? prefs.devices[deviceId] : undefined
  const urgentAccepted = canUrgent && (storedDevice ? storedDevice.acceptUrgent : localAcceptUrgent(userId))
  const urgentStatus: UrgentStatus = !canUrgent ? 'web-unsupported' : urgentAccepted ? 'on' : 'off'

  if (notifStatus === 'checking') return null

  const urgentMissing = urgentStatus === 'off'
  const { notifMissing, headline, riskText } = computeHealthCopy(notifStatus, urgentMissing, canUrgent)
  const hasWarning = notifMissing || urgentMissing

  if (variant === 'today' && !hasWarning) return null

  async function toggleNotif(next: boolean) {
    if (busy) return
    setBusy(true)
    try {
      if (next) {
        const res = await requestDeviceNotifications(
          notifStatus,
          inShell,
          hasDesktopBridge,
          () => setShowTutorial(true),
          refreshStatus,
        )
        if (res === 'enabled') showBulkToast(healthCardCopy.notifEnabledToast, null)
        else if (res === 'local-only') showBulkToast(healthCardCopy.notifLocalOnlyToast, null)
      } else if (inShell) {
        await setShellNotifications(false)
        await refreshStatus()
      } else {
        const { disablePush } = await import('../../lib/push')
        await disablePush().catch(() => setLocalPushEnabledMeta(false))
        await refreshStatus()
      }
    } finally {
      setBusy(false)
    }
  }

  async function toggleUrgent(next: boolean) {
    if (!canUrgent || busy) return
    setBusy(true)
    try {
      const enabled = await setDeviceAcceptUrgent(userId, next, { platform, appVersion: release.version })
      if (enabled && platform === 'android' && shellHas('urgent-alarms')) allowUrgentAlarms()
      showBulkToast(enabled ? deviceSettingsCopy.enabledToast : deviceSettingsCopy.disabledToast, null)
    } finally {
      setBusy(false)
    }
  }

  async function enableAllAtOnce() {
    if (busy) return
    setBusy(true)
    try {
      const notifRes = notifMissing
        ? await requestDeviceNotifications(notifStatus, inShell, hasDesktopBridge, () => setShowTutorial(true), refreshStatus)
        : 'enabled'
      if (urgentMissing && canUrgent) {
        await setDeviceAcceptUrgent(userId, true, { platform, appVersion: release.version })
        if (platform === 'android' && shellHas('urgent-alarms')) allowUrgentAlarms()
      }
      if (notifRes === 'enabled') showBulkToast(healthCardCopy.bothEnabledToast, null)
      else if (notifRes === 'local-only') showBulkToast(healthCardCopy.notifLocalOnlyToast, null)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section
      aria-label={healthCardCopy.regionAria}
      data-testid={`meteor-reminder-health-${variant}`}
      className={'mt-rem-health' + (hasWarning ? ' is-warn' : ' is-ready') + (variant === 'today' ? ' is-today' : '')}
    >
      <div className="mt-rem-health-top">
        <div className="mt-rem-health-main">
          <span className={'mt-rem-health-icon' + (hasWarning ? ' is-warn' : ' is-ready')} aria-hidden="true">
            <Icon name={urgentMissing ? 'alarm-clock' : hasWarning ? 'bell' : 'circle-check-big'} size={15} />
          </span>
          <strong className="mt-rem-health-title">{headline}</strong>
          {hasWarning && (
            <span className="mt-rem-health-badges">
              <em className={notifStatus === 'on' ? 'is-ok' : 'is-off'}>
                {notifStatus === 'on'
                  ? healthCardCopy.badgeNotifOn
                  : notifStatus === 'local-only'
                    ? healthCardCopy.badgeNotifLocalOnly
                    : notifStatus === 'denied'
                      ? healthCardCopy.badgeNotifDenied
                      : notifStatus === 'unsupported'
                        ? healthCardCopy.badgeNotifUnsupported
                        : healthCardCopy.badgeNotifOff}
              </em>
              <em className={urgentStatus === 'on' ? 'is-ok' : urgentStatus === 'off' ? 'is-off' : 'is-neutral'}>
                {urgentStatus === 'on'
                  ? healthCardCopy.badgeUrgentOn
                  : urgentStatus === 'off'
                    ? healthCardCopy.badgeUrgentOff
                    : healthCardCopy.badgeUrgentWeb}
              </em>
            </span>
          )}
        </div>

        <div className="mt-rem-health-acts">
          {notifMissing && urgentMissing ? (
            <button type="button" disabled={busy} data-testid="meteor-health-enable-both" className="mt-rem-health-cta" onClick={() => void enableAllAtOnce()}>
              {healthCardCopy.enableBothBtn}
            </button>
          ) : urgentMissing ? (
            <button type="button" disabled={busy} data-testid="meteor-health-enable-urgent" className="mt-rem-health-cta" onClick={() => void toggleUrgent(true)}>
              {healthCardCopy.enableUrgentBtn}
            </button>
          ) : notifMissing ? (
            <button type="button" disabled={busy} data-testid="meteor-health-enable-notif" className="mt-rem-health-cta" onClick={() => void toggleNotif(true)}>
              {notifStatus === 'unsupported'
                ? healthCardCopy.installGuideBtn
                : notifStatus === 'denied'
                  ? healthCardCopy.fixPermissionBtn
                  : notifStatus === 'local-only'
                    ? healthCardCopy.retryPushBtn
                    : healthCardCopy.enableNotifBtn}
            </button>
          ) : null}

          <button type="button" aria-expanded={expanded} data-testid="meteor-health-toggle-drawer" className="mt-rem-health-more" onClick={() => setExpanded((v) => !v)}>
            <span>{expanded ? healthCardCopy.collapseManageBtn : healthCardCopy.quickManageBtn}</span>
            <Icon name="chevron-down" size={13} className={expanded ? 'rotate-180 transition-transform' : 'transition-transform'} />
          </button>
        </div>
      </div>

      {hasWarning && riskText && <p className="mt-rem-health-risk">{riskText}</p>}

      {expanded && (
        <QuickSwitchesPanel
          canUrgent={canUrgent}
          urgentOn={urgentAccepted}
          notifStatus={notifStatus}
          hasDesktopBridge={hasDesktopBridge}
          busy={busy}
          onToggleUrgent={(next) => void toggleUrgent(next)}
          onToggleNotif={(next) => void toggleNotif(next)}
          onOpenTutorial={() => setShowTutorial(true)}
        />
      )}

      {showTutorial && (
        <Suspense fallback={null}>
          <ReminderGuideModal initialView="tutorial" mode={urgentMissing ? 'urgent' : 'normal'} onClose={() => setShowTutorial(false)} />
        </Suspense>
      )}
    </section>
  )
}

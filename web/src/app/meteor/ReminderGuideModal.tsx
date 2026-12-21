// Lazy-loaded first-time reminder mode guide and multi-platform self-service
// permission tutorial (meteor-reminders-and-urgent-push).
import { useState } from 'react'
import type { MeteorDevicePlatform } from '../../lib/meteorPrefs'
import { detectDevicePlatform, type ReminderMode } from '../../lib/meteorReminders'
import { allowUrgentAlarms, has as shellHas, openAlarmSettings } from '../../lib/shell'
import { Button, Dialog, DialogFooter, Icon } from '../../ui'
import { guideCopy, tutorialContent, tutorialTabs } from './reminderCopy'

export interface ReminderGuideModalProps {
  initialView: 'guide' | 'tutorial'
  mode?: ReminderMode
  initialPlatform?: MeteorDevicePlatform
  /** Called on dismiss; `permanently` is true when user clicks "知悉且本机不再提示". */
  onClose: (permanently: boolean) => void
}

export default function ReminderGuideModal({
  initialView,
  mode = 'normal',
  initialPlatform,
  onClose,
}: ReminderGuideModalProps) {
  const currentPlatform = detectDevicePlatform()
  const [view, setView] = useState<'guide' | 'tutorial'>(initialView)
  const [tab, setTab] = useState<MeteorDevicePlatform>(initialPlatform ?? currentPlatform)

  const hasDesktopBridge = typeof window !== 'undefined' && window.meteorDesktop?.protocol === 1
  const canAndroidUrgent = shellHas('urgent-alarms')
  const canAndroidExact = shellHas('alarm-settings')
  const isUrgent = mode === 'urgent'

  function handleDesktopPrefs() {
    void window.meteorDesktop?.publish({ kind: 'preferences' }).catch(() => setView('tutorial'))
  }

  function handleDesktopSystemNotif() {
    void window.meteorDesktop?.publish({ kind: 'notification-settings' }).catch(() => setView('tutorial'))
  }

  function handleAndroidPerms() {
    if (canAndroidUrgent && allowUrgentAlarms()) return
    if (canAndroidExact && openAlarmSettings()) return
    setTab('android')
    setView('tutorial')
  }

  function openTutorialFor(platform: MeteorDevicePlatform) {
    setTab(platform)
    setView('tutorial')
  }

  const title = view === 'tutorial'
    ? guideCopy.tutorialTitle
    : isUrgent ? guideCopy.urgentTitle : guideCopy.normalTitle

  const activeTutorial = tutorialContent[tab]

  return (
    <Dialog
      title={title}
      size="md"
      testId={view === 'tutorial' ? 'meteor-reminder-tutorial' : 'meteor-reminder-guide'}
      onClose={() => onClose(false)}
    >
      {view === 'guide' ? (
        <div className="space-y-3" data-guide-mode={mode}>
          <div className="space-y-2.5 rounded-card border border-default bg-subtle p-3">
            <div className="flex items-start gap-2.5">
              <Icon name={isUrgent ? 'alarm-clock' : 'bell'} className="mt-0.5 shrink-0 text-accent" />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="text-body font-medium text-default">{guideCopy.phoneHeading}</div>
                <p className="text-meta text-muted">{isUrgent ? guideCopy.urgentPhone : guideCopy.normalPhone}</p>
                <div className="flex flex-wrap gap-2 pt-1">
                  {currentPlatform === 'android' && (canAndroidUrgent || canAndroidExact) ? (
                    <Button size="sm" variant="secondary" onClick={handleAndroidPerms}>
                      {guideCopy.openAndroidAlarms}
                    </Button>
                  ) : null}
                  <Button
                    size="sm"
                    variant="ghost"
                    icon="book-open"
                    onClick={() => openTutorialFor(currentPlatform === 'ios' || currentPlatform === 'android' ? currentPlatform : 'ios')}
                  >
                    {guideCopy.viewTutorial}
                  </Button>
                </div>
              </div>
            </div>
            <div className="border-t border-soft pt-2.5">
              <div className="flex items-start gap-2.5">
                <Icon name="monitor" className="mt-0.5 shrink-0 text-accent" />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="text-body font-medium text-default">{guideCopy.desktopHeading}</div>
                  <p className="text-meta text-muted">{isUrgent ? guideCopy.urgentDesktop : guideCopy.normalDesktop}</p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    {hasDesktopBridge ? (
                      <>
                        <Button size="sm" variant="secondary" onClick={handleDesktopPrefs}>
                          {guideCopy.openDesktopPrefs}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={handleDesktopSystemNotif}>
                          {guideCopy.openSystemNotif}
                        </Button>
                      </>
                    ) : (
                      <Button
                        size="sm"
                        variant="ghost"
                        icon="book-open"
                        onClick={() => openTutorialFor(currentPlatform === 'windows' ? 'windows' : 'mac')}
                      >
                        {guideCopy.viewTutorial}
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="flex items-start gap-2 rounded-control border border-danger bg-surface px-3 py-2.5 text-meta font-medium text-danger">
            <Icon name="circle-alert" size="sm" className="mt-0.5 shrink-0" />
            <span>{isUrgent ? guideCopy.syncWarningUrgent : guideCopy.syncWarningNormal}</span>
          </div>

          <DialogFooter>
            <Button variant="secondary" onClick={() => onClose(false)}>{guideCopy.acknowledge}</Button>
            <Button variant="primary" onClick={() => onClose(true)}>{guideCopy.neverAgain}</Button>
          </DialogFooter>
        </div>
      ) : (
        <div className="space-y-3" data-tutorial-platform={tab}>
          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label={guideCopy.tutorialTitle}>
            {tutorialTabs.map((item) => {
              const selected = tab === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setTab(item.id)}
                  className={
                    'inline-flex min-h-8 items-center gap-1 rounded-full border px-3 py-1 text-meta transition-colors ' +
                    (selected
                      ? 'border-accent bg-accent font-medium text-on-accent'
                      : 'border-default bg-surface text-default hover:bg-hover')
                  }
                >
                  <span>{item.label}</span>
                  {item.id === currentPlatform && <span className="text-meta">· {guideCopy.currentPlatformTag}</span>}
                </button>
              )
            })}
          </div>

          <p className="text-meta text-muted">{activeTutorial.intro}</p>

          <div className="space-y-2">
            {activeTutorial.steps.map((step) => (
              <div key={step.title} className="rounded-control border border-default bg-subtle px-3 py-2.5">
                <div className="text-body font-medium text-default">{step.title}</div>
                <p className="mt-1 text-meta text-muted">{step.detail}</p>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap gap-2">
            {hasDesktopBridge && (tab === 'mac' || tab === 'windows') && (
              <>
                <Button size="sm" variant="secondary" onClick={handleDesktopPrefs}>{guideCopy.openDesktopPrefs}</Button>
                <Button size="sm" variant="ghost" onClick={handleDesktopSystemNotif}>{guideCopy.openSystemNotif}</Button>
              </>
            )}
            {currentPlatform === 'android' && tab === 'android' && (canAndroidUrgent || canAndroidExact) && (
              <Button size="sm" variant="secondary" onClick={handleAndroidPerms}>{guideCopy.openAndroidAlarms}</Button>
            )}
          </div>

          <DialogFooter>
            {initialView === 'guide' && (
              <Button variant="ghost" onClick={() => setView('guide')}>{guideCopy.backToGuide}</Button>
            )}
            <Button variant="primary" onClick={() => onClose(false)}>{guideCopy.close}</Button>
          </DialogFooter>
        </div>
      )}
    </Dialog>
  )
}

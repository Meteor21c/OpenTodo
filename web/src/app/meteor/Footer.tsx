import { Suspense, useEffect, useLayoutEffect, useRef } from 'react'
import { lazy } from '../../lib/lazy'
import { useEncryption } from '../../lib/e2ee'
import { isReusable } from '../../lib/reusable'
import { canEditTask } from '../../lib/sharing'
import { useMembershipMapOrLoading, useNotifications, useProjectsLoaded, useWorkspaceStateLoaded } from '../../lib/localData'
import { clearReviewStorage, reviewKey } from '../../lib/meteorReview'
import { clearCaptureRunnerForUser } from './captureRunner'
import CaptureJobPill from './CaptureJobPill'
import type { User } from '../../lib/types'
import { Icon } from '../../ui'
import MeteorCapture from '../MeteorCapture'
import type { Route } from '../router'
import { useMeteorSystemBars, useWorkspaceLook, meteorStyle } from './Elements'
import { destinations, useDestinations } from './navigation'
import * as words from './messages'

const DesktopSession = lazy(() => import('./DesktopSession'))
const ReminderSyncHost = lazy(() => import('./ReminderSyncHost'))
const MeteorActionDialogs = lazy(() => import('./MeteorActionDialogs'))
const CalendarAgentBar = lazy(() => import('./CalendarAgentBar'))
const MeteorOnboardingTour = lazy(() => import('./MeteorOnboardingTour'))

export default function Footer({ route, user, hideTabs, hideEntry, manual }: {
  route: Route; user: User; hideTabs: boolean; hideEntry: boolean; manual: () => void
}) {
  const state = useWorkspaceStateLoaded()
  const unread = useNotifications().some(item => item.readAt === null)
  const { active, go } = useDestinations(route)
  const enc = useEncryption()
  const protectedAccount = enc.enabled || enc.recordMissing || !!enc.migration
  const baseKey = state && reviewKey(user.id, state.current, state.all)
  // First sync gives the default workspace its ID. Keep the same field
  // mounted across that transition, while saving against the real scope.
  const baseEditor = state && !state.all && state.current === state.defaultId ? reviewKey(user.id, '') : baseKey
  // Isolate personal Today drafts from Collaboration capture bars.
  const scopeSuffix = route.view === 'assigned' ? ':collab' : ''
  const key = baseKey && baseKey + scopeSuffix
  const editor = baseEditor && baseEditor + scopeSuffix
  const theme = useWorkspaceLook()
  const skyHome = route.view === 'today' || ((route.view === 'projects' || route.view === 'assigned') && !!route.overview)
  useMeteorSystemBars(skyHome)
  const footer = useRef<HTMLElement>(null)
  // The keyboard, tabs, context chips and multiline draft can all change
  // the footer height. Keep reminder and undo actions clear of the input.
  useLayoutEffect(() => {
    const el = footer.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const measure = () => document.body.style.setProperty('--mt-footer-height', el.offsetHeight + 'px')
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    measure()
    return () => { observer.disconnect(); document.body.style.removeProperty('--mt-footer-height') }
  }, [])
  useEffect(() => {
    if (protectedAccount) {
      clearReviewStorage(user.id)
      clearCaptureRunnerForUser(user.id)
    }
  }, [protectedAccount, user.id])
  const memberships = useMembershipMapOrLoading(), projects = useProjectsLoaded()
  const project = route.view === 'project' && projects?.find(p => p.id === route.id)
  const writable = route.view !== 'project' || (project && memberships && !project.archived && !project.deleted_at &&
    !isReusable(project) && canEditTask({ project_id: project.id }, memberships))
  const calendarRoute =
    route.view === 'day' || route.view === 'week' || route.view === 'month' || route.view === 'quarter' || route.view === 'plan'
  const captureRoute =
    route.view === 'today' ||
    route.view === 'assigned' ||
    route.view === 'project'
  const showCalendarAgent = !hideEntry && calendarRoute
  const entry = writable && !hideEntry && captureRoute
  return <footer ref={footer} className="meteor-ui mt-footer" data-meteor-mode={theme.mode} style={meteorStyle(theme)} onMouseDownCapture={event => {
    // Keep the field focused until the button's click. Hiding the software
    // keyboard and restoring tabs on mousedown can move the hit target.
    const button = event.target instanceof Element && event.target.closest('button')
    if (button && event.currentTarget.contains(button) && button.closest('.mt-entry-wrap')?.querySelector('textarea:focus')) event.preventDefault()
  }}>
    {window.meteorDesktop?.protocol === 1 && <Suspense fallback={null}><DesktopSession user={user} /></Suspense>}
    <Suspense fallback={null}><ReminderSyncHost user={user} /></Suspense>
    <Suspense fallback={null}><MeteorActionDialogs /></Suspense>
    <Suspense fallback={null}><MeteorOnboardingTour user={user} route={route} /></Suspense>
    <CaptureJobPill
      userId={user.id}
      activeCaptureDraftKey={key}
      captureVisible={!!entry}
      calendarAgentVisible={showCalendarAgent}
    />
    {showCalendarAgent && (
      <Suspense fallback={null}>
        <CalendarAgentBar user={user} route={route} />
      </Suspense>
    )}
    {key && <div hidden={!entry} className="mt-entry-wrap">
      <MeteorCapture key={editor + '/' + protectedAccount} user={user} fromSheet={false} inline
        scopeKey={baseKey} draftKey={key} route={route} manual={manual} active={!!entry} />
    </div>}
    {!hideTabs && <nav className="mt-bottom" aria-label={words.navigation}>
      {destinations.map(([id, title, icon]) => <button className="mt-nav-item" key={id}
        aria-current={active === id ? 'page' : undefined} onClick={() => go(id)}>
        <Icon name={icon} size={22} />{title}
        {unread && id === 'collaboration' && <i className="mt-unread"><span className="sr-only">{words.unread}</span></i>}</button>)}
    </nav>}
  </footer>
}

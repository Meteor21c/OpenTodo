import { Suspense, useEffect } from 'react'
import { lazy } from '../../lib/lazy'
import { useEncryption } from '../../lib/e2ee'
import { isReusable } from '../../lib/reusable'
import { canEditTask } from '../../lib/sharing'
import { useMembershipMapOrLoading, useNotifications, useProjectsLoaded, useWorkspaceStateLoaded } from '../../lib/localData'
import { clearReviewStorage, reviewKey } from '../../lib/meteorReview'
import type { User } from '../../lib/types'
import { Icon } from '../../ui'
import MeteorCapture from '../MeteorCapture'
import type { Route } from '../router'
import { useWorkspaceLook, meteorStyle } from './Elements'
import { destinations, useDestinations } from './navigation'
import * as words from './messages'

const DesktopSession = lazy(() => import('./DesktopSession'))

export default function Footer({ route, user, hideTabs, hideEntry, manual }: {
  route: Route; user: User; hideTabs: boolean; hideEntry: boolean; manual: () => void
}) {
  const state = useWorkspaceStateLoaded()
  const unread = useNotifications().some(item => item.readAt === null)
  const { active, go } = useDestinations(route)
  const enc = useEncryption()
  const protectedAccount = enc.enabled || enc.recordMissing || !!enc.migration
  const key = state && reviewKey(user.id, state.current, state.all)
  // First sync gives the default workspace its ID. Keep the same field
  // mounted across that transition, while saving against the real scope.
  const editor = state && !state.all && state.current === state.defaultId ? reviewKey(user.id, '') : key
  const theme = useWorkspaceLook()
  useEffect(() => { if (protectedAccount) clearReviewStorage(user.id) }, [protectedAccount, user.id])
  const memberships = useMembershipMapOrLoading(), projects = useProjectsLoaded()
  const project = route.view === 'project' && projects?.find(p => p.id === route.id)
  const writable = route.view !== 'project' || (project && memberships && !project.archived && !project.deleted_at &&
    !isReusable(project) && canEditTask({ project_id: project.id }, memberships))
  const entry = writable && !hideEntry && route.view !== 'notes' && route.view !== 'task'
  return <footer className="meteor-ui mt-footer" data-meteor-mode={theme.mode} style={meteorStyle(theme)}>
    {window.meteorDesktop?.protocol === 1 && <Suspense fallback={null}><DesktopSession user={user} /></Suspense>}
    {key && <div hidden={!entry} className="mt-entry-wrap" onMouseDownCapture={event => {
      // Keep the field focused until the button's click. Hiding the software
      // keyboard and restoring tabs on mousedown can move the hit target.
      const button = event.target instanceof Element && event.target.closest('button')
      if (button && event.currentTarget.contains(button) && event.currentTarget.querySelector('textarea:focus')) event.preventDefault()
    }}>
      <MeteorCapture key={editor + '/' + protectedAccount} user={user} fromSheet={false} inline
        scopeKey={key} route={route} manual={manual} active={!!entry} />
    </div>}
    {!hideTabs && <nav className="mt-bottom" aria-label={words.navigation}>
      {destinations.map(([id, title, icon]) => <button className="mt-nav-item" key={id}
        aria-current={active === id ? 'page' : undefined} onClick={() => go(id)}>
        <Icon name={icon} size={22} />{title}
        {unread && id === 'collaboration' && <i className="mt-unread"><span className="sr-only">{words.unread}</span></i>}</button>)}
    </nav>}
  </footer>
}

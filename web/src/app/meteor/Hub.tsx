import * as words from './messages'
import { Suspense, useMemo, useState } from 'react'
import { lazy } from '../../lib/lazy'
import { useAllProjects, useDeletedTasks, useLabels, useLiveSections, useWorkspaceState } from '../../lib/localData'
import { categoryColor } from '../../lib/meteorAgenda'
import { isWaitlistTask } from '../../lib/meteorWaitlist'
import { waitingTasks } from '../../lib/method/rules'
import { useNoteRows } from '../../lib/noteRows'
import { createProject } from '../../lib/ops'
import { visibleProjects } from '../../lib/projects'
import { assignableIn, canEditTask, canEditTasks, canManageMembers, roleOf } from '../../lib/sharing'
import { trashItems } from '../../lib/trash'
import type { User } from '../../lib/types'
import { DESKTOP_HEADER_QUERY, Icon, type IconName, useMediaQuery } from '../../ui'
import { act } from '../actionError'
import { NamePrompt } from '../NamePrompt'
import { openTaskPanel } from '../panel'
import { navigate, type Route } from '../router'
import { NotificationBell } from '../NotificationBell'
import { assigneeWithUndo } from '../undoable'
import { useLook, meteorStyle, PhoneSheet } from './Elements'
import { useAgenda, useAgendaPanel } from './useAgenda'
import { Masthead } from './Masthead'
import ReminderHealthCard from './ReminderHealthCard'
import { hubCopy } from './waitlistCopy'
import './desktop.css'

const ShareDialog = lazy(() => import('../ShareDialog').then(m => ({ default: m.ShareDialog })))
type Link = [IconName, string, Route, number?]

export default function Hub({ view, user, onMenu, onSearch }: {
  view: 'assigned' | 'projects'; user: User; onMenu: () => void; onSearch: () => void
}) {
  const team = view === 'assigned'
  const { all } = useWorkspaceState()
  const [subset, setSubset] = useState<Route['view'] | null>(null)
  const { personal, visible, today, projects, memberships, loaded } = useAgenda(user.id)
  const desktop = useMediaQuery(DESKTOP_HEADER_QUERY)
  useAgendaPanel(desktop)
  const theme = useLook(), labels = useLabels(), sections = useLiveSections()
  const deletedTasks = useDeletedTasks()
  const allProjects = useAllProjects()
  const noteRows = useNoteRows()
  const [creating, setCreating] = useState(false)
  const [invite, setInvite] = useState(false)
  const [share, setShare] = useState<string | null>(null)
  const [limit, setLimit] = useState(8)
  const list = useMemo(() => visibleProjects(projects ?? []), [projects])
  const shared = list.filter(p => memberships?.has(p.id))
  const destinations = team ? shared : list
  const chosen = list.find(p => p.id === share)
  const open = useMemo(() => visible.filter(t => !t.completed_at), [visible])
  const totals = useMemo(() => {
    const counts = new Map<string, number>()
    for (const t of open) {
      if (t.project_id) counts.set(t.project_id, (counts.get(t.project_id) ?? 0) + 1)
    }
    return counts
  }, [open])
  const waiting = useMemo(() => team && projects && memberships ? waitingTasks({
    tasks: visible, projects, memberships, me: user.id, today, sections,
  }) : [], [team, projects, memberships, visible, user.id, today, sections])
  const claimable = useMemo(() => {
    if (!team || !memberships) return []
    const eligible = new Set(list.filter(p => memberships.has(p.id) && assignableIn(p.id, memberships, user.id).has(user.id)).map(p => p.id))
    return open.filter(t => !t.assignee_id && t.project_id && eligible.has(t.project_id) && canEditTask(t, memberships))
  }, [team, list, memberships, open, user.id])
  const pending = personal.filter(t => !t.completed_at)
  const waitlist = useMemo(() => visible.filter(t => isWaitlistTask(t)), [visible])
  const upcomingCount = useMemo(() => open.filter(t => !!t.due?.date && t.due.date >= today).length, [open, today])
  const completedCount = useMemo(() => personal.filter(t => !!t.completed_at).length, [personal])
  const trashCount = useMemo(() => {
    const memberMap = memberships ?? new Map()
    const deletedNotes = noteRows.filter(n => !!n.deleted_at)
    const raw = trashItems(deletedTasks, allProjects, deletedNotes)
    const taskById = new Map(deletedTasks.map(t => [t.id, t]))
    const noteById = new Map(deletedNotes.map(n => [n.id, n]))
    let n = 0
    for (const item of raw) {
      const pid = item.entity === 'project' ? item.id
        : item.entity === 'task' ? taskById.get(item.id)?.project_id ?? null
          : noteById.get(item.id)?.project_id ?? null
      if (pid && memberMap.has(pid) && !canEditTasks(roleOf(pid, memberMap))) continue
      n++
    }
    return n
  }, [deletedTasks, allProjects, noteRows, memberships])
  const assigned = open.filter(t => t.assignee_id === user.id)
  const rows = subset === 'assigned' ? assigned : subset === 'waiting' ? waiting :
    subset === 'inbox' ? waitlist : subset === 'completed' ? personal.filter(t => t.completed_at) : []
  function show(route: Route) {
    if (all && ['assigned', 'waiting', 'completed'].includes(route.view)) setSubset(route.view)
    else navigate(route)
  }
  const links: Link[] = team ? [
    ['user-check', '分给我的', { view: 'assigned' }, assigned.length],
    ['clock', '待跟进', { view: 'waiting' }, waiting.length],
    ['bell', '项目动态', { view: 'feed' }],
  ] : [
    ['calendar-range', hubCopy.upcoming, { view: 'upcoming' }, upcomingCount],
    ['inbox', hubCopy.waitlist, { view: 'inbox' }, waitlist.length],
    ['circle-check-big', hubCopy.completed, { view: 'completed' }, completedCount],
    ['trash-2', hubCopy.trash, { view: 'trash' }, trashCount],
  ]
  return <div className={'meteor-ui mt-page mt-hub' + (desktop ? ' mt-desktop' : '')}
    data-meteor-mode={theme.mode} style={meteorStyle(theme)} data-testid={team ? 'meteor-team' : 'meteor-lists'}>
    <Masthead title={team ? words.collab : words.list} sky={theme.sky} desktop={desktop} onMenu={onMenu} onSearch={onSearch}
      meta={<span className="mt-subdate">{!loaded ? words.loading : team ? shared.length + ' 个共享项目' : pending.length + ' 项个人待办'}</span>} />
    <div className="mt-hub-body">
      <div className={'mt-shortcuts' + (!team ? ' is-four' : '')}>{links.map(([icon, text, route, count]) => <button key={text} onClick={() => show(route)}>
        <Icon name={icon} size={22} /><strong>{text}</strong>{loaded && count !== undefined && <b>{count}</b>}
      </button>)}</div>
      {team && <NotificationBell shortcut={{ className: 'mt-inbox-link', content: unread => <>
        <Icon name="bell" size={17} />{words.messages}{unread > 0 && <span>{words.unread}</span>}<Icon name="chevron-right" size={15} /></> }} />}
      {team && !!claimable.length && <section>
        <div className="mt-section-top"><strong>{words.unclaimed} <small>{claimable.length}</small></strong></div>
        <div className="mt-collection">{claimable.slice(0, limit).map(task => <div className="mt-collection-item" key={task.id}>
          <button onClick={() => openTaskPanel(task.id)}><span>{task.title}<small>{list.find(p => p.id === task.project_id)?.name}</small></span></button>
          <button className="mt-plan" onClick={() => act(assigneeWithUndo(task.id, user.id))}>{words.claim}</button>
        </div>)}</div>
        {claimable.length > limit && <button className="mt-link" onClick={() => setLimit(limit + 20)}>{words.showMore}</button>}
      </section>}
      <section>
        <div className="mt-section-top"><strong>{team ? words.sharedProjects : words.myProjects}</strong>
          <button className="mt-view-completed" onClick={() => team ? setInvite(true) : setCreating(true)}>
            <Icon name="plus" size={16} />{team ? words.invite : words.newProject}</button></div>
        {!loaded ? <p role="status">{words.loadingProjects}</p> : !destinations.length ?
          <div className="mt-blank"><Icon name={team ? 'users' : 'folder'} size={30} />
            <strong>{team ? words.noShared : words.organize}</strong>
            <button className="mt-link" onClick={() => team ? setInvite(true) : setCreating(true)}>{team ? words.pickProject : words.createFirst}</button>
          </div> :
          <div className="mt-collection">{destinations.map(p => {
            const membership = memberships?.get(p.id)
            return <div className="mt-collection-item" key={p.id}>
              <button onClick={() => navigate({ view: 'project', id: p.id })}>
                <Icon name={membership ? 'users' : 'folder'} size={19} /><span>{p.name}{membership && <small>
                  {words.memberCount(membership.members.length)}{membership.role === 'viewer' && ' · 只读'}</small>}</span>
                <b>{totals.get(p.id) ?? 0}</b><Icon name="chevron-right" size={15} />
              </button>
              {team && <button className="mt-plan" onClick={() => setShare(p.id)}>成员</button>}
            </div>
          })}</div>}
        <button className="mt-link mt-glean" onClick={() => navigate({ view: 'projects' })}>{words.manageProjects}<Icon name="chevron-right" size={15} /></button>
      </section>
      {!team && (
        <section><div className="mt-section-top"><strong>{words.tags}</strong>
          <button className="mt-view-completed" onClick={() => navigate({ view: 'labels' })}>{words.manageTags}<Icon name="chevron-right" size={15} /></button></div>
          <div className="mt-chips">{labels.map(l => <button key={l.id} onClick={() => navigate({ view: 'label', id: l.id })}>
            <i style={{ background: categoryColor(l.name) }} />{l.name}</button>)}
            {!labels.length && <button onClick={() => navigate({ view: 'labels' })}><Icon name="plus" size={15} />{words.addTag}</button>}</div>
        </section>
      )}
      {!team && <ReminderHealthCard userId={user.id} variant="hub" />}
    </div>
    {all && subset && <PhoneSheet title={links.find(([, , r]) => r.view === subset)?.[1]} onClose={() => setSubset(null)}>
      {!rows.length && <p className="mt-note">{words.emptySubset}</p>}
      <div className="mt-options">{rows.map(task => <button className="mt-option" key={task.id}
        onClick={() => { setSubset(null); openTaskPanel(task.id) }}>
        <Icon name={task.completed_at ? 'circle-check-big' : 'circle'} size={16} /><b>{task.title}</b><Icon name="chevron-right" size={15} />
      </button>)}</div>
    </PhoneSheet>}
    {invite && <PhoneSheet title={words.chooseShared} onClose={() => setInvite(false)}>
      <div className="mt-options">{memberships && list.filter(p => canManageMembers(roleOf(p.id, memberships))).map(p =>
        <button className="mt-option" key={p.id} onClick={() => { setInvite(false); setShare(p.id) }}>
          <Icon name="folder" size={17} />{p.name}<Icon name="chevron-right" size={15} /></button>)}
        <button className="mt-option" onClick={() => { setInvite(false); setCreating(true) }}><Icon name="plus" size={17} />{words.createAndInvite}</button></div>
    </PhoneSheet>}
    {creating && <NamePrompt title={words.newProject} label={words.projectName} confirm="创建" onCancel={() => setCreating(false)}
      onSubmit={async name => {
        const id = await createProject({ name })
        setCreating(false)
        if (team) setShare(id)
        else navigate({ view: 'project', id })
      }} />}
    {chosen && <Suspense fallback={null}><ShareDialog project={chosen} userId={user.id} cached={memberships?.get(chosen.id)}
      onClose={() => setShare(null)} /></Suspense>}
  </div>
}

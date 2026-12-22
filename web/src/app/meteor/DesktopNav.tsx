import * as words from './messages'
import { Suspense, useMemo, useState } from 'react'
import { lazy } from '../../lib/lazy'
import { AccentChoices, ModeChoices, setBackdrop } from './LookControls'
import { setFavourite } from '../../lib/favourites'
import { useFeatures } from '../../lib/features'
import { useHabitsEnabled } from '../../lib/habitPrefs'
import { useLabels, useWorkspaceState } from '../../lib/localData'
import { categoryColor, monthDays, moveMonth, weekNames } from '../../lib/meteorAgenda'
import { meteorSelection, requestMeteorOnboarding } from '../../lib/meteorRequest'
import type { User } from '../../lib/types'
import { inToday } from '../../lib/views'
import { Icon, Tooltip, type IconName } from '../../ui'
import { NotificationBell } from '../NotificationBell'
import { ProjectMark } from '../ProjectMark'
import { RelayIndicator } from '../RelayIndicator'
import { navigateFromSidebar, type Route } from '../router'
import { ROUTE_FEATURES } from '../screens'
import { SyncStatus } from '../SyncStatus'
import { BreakPill, RunningPill, TrackingAnnouncer, useBreakShown, useRunning } from '../TrackingIndicator'
import { useFavourites } from '../useFavourites'
import { WorkspaceControl } from '../WorkspaceControl'
import { useLook, meteorStyle, PhoneSheet } from './Elements'
import { destinations, useDestinations } from './navigation'
import { StatusCards } from './StatusCards'
import { useAgenda } from './useAgenda'
import { YearMonthPicker } from './YearMonthPicker'
import { pickYearMonth } from './yearMonthCopy'
import { onboardingCopy } from './onboardingCopy'
import { navCopy } from './waitlistCopy'
import './desktop.css'

const ReleaseCard = lazy(() => import('./ReleaseNotice').then(m => ({ default: m.ReleaseCard })))

type Props = {
  user: User; route: Route; folded: boolean; toggle: () => void; close: () => void; search: () => void
  onShortcuts: () => void; onFeedback: () => void; onAssistant?: () => void
}

// Paging the small calendar only browses. Choosing a date updates the agenda.
function MiniMonth({ day, today, marked, go }: { day: string; today: string; marked: Set<string>; go: (date: string) => void }) {
  const [prevDay, setPrevDay] = useState(day)
  const [month, setMonth] = useState(day)
  const [picking, setPicking] = useState(false)
  if (prevDay !== day) {
    setPrevDay(day)
    setMonth(day)
  }
  const dates = monthDays(month)
  return <section className="mt-mini-cal" aria-label={words.miniCalendar}>
    <div className="mt-cal-head">
      <button type="button" className="mt-cal-ym" aria-expanded={picking} aria-label={pickYearMonth}
        onClick={() => setPicking((v) => !v)}>
        <span>{month.slice(0, 4)}年{Number(month.slice(5, 7))}月</span>
        <Icon name="chevron-down" size={13} className={picking ? 'rotate-180 transition-transform' : 'transition-transform'} />
      </button>
      <button type="button" aria-label={words.miniPrevious} onClick={() => { setPicking(false); setMonth(moveMonth(month, -1)) }}><Icon name="chevron-left" size={16} /></button>
      <button type="button" aria-label={words.miniNext} onClick={() => { setPicking(false); setMonth(moveMonth(month, 1)) }}><Icon name="chevron-right" size={16} /></button>
    </div>
    {picking ? (
      <YearMonthPicker compact day={month} today={today}
        onPick={(next) => { setMonth(next); setPicking(false); if (next === today) go(today) }}
        onClose={() => setPicking(false)} />
    ) : (
      <div className="mt-cal-grid">{weekNames.map(n => <small key={n}>{n}</small>)}
        {dates.map(date => <button key={date} className={date.slice(0, 7) !== month.slice(0, 7) ? 'mt-out' : ''}
          aria-label={date + (marked.has(date) ? ' 有安排' : '')} aria-pressed={date === day}
          aria-current={date === today ? 'date' : undefined} onClick={() => { setMonth(date); go(date) }}>
          <span>{Number(date.slice(8))}</span>{marked.has(date) && <i />}
        </button>)}
      </div>
    )}
  </section>
}

const tools: [IconName, string, Route][] = [
  ['notebook-pen', '笔记', { view: 'notes' }], ['timer', '专注', { view: 'focus' }],
  ['leaf', '习惯', { view: 'habits' }], ['flag', '目标', { view: 'goals' }],
  ['calendar-check', '回顾', { view: 'review' }], ['chart-column', '统计', { view: 'stats' }],
  ['map-pin', '地点', { view: 'places' }], ['zap', '自动化', { view: 'rules' }],
  ['download', '导入数据', { view: 'import' }],
  ['settings', '自定义功能', { view: 'settings', section: 'features' }],
]

export default function DesktopNav({ user, route, folded, toggle, close, search, onShortcuts, onFeedback, onAssistant }: Props) {
  const [panel, setPanel] = useState<'tools' | 'profile' | null>(null)
  const { today, day, marked, personal, visible } = useAgenda(user.id)
  const { active, go } = useDestinations(route)
  const labels = useLabels(), { all } = useWorkspaceState()
  const favourites = useFavourites()
  const pinned = useMemo(
    () => favourites.filter((f) => f.kind === 'project' || f.kind === 'label' || f.kind === 'note'),
    [favourites],
  )
  const theme = useLook(), on = useFeatures(), habits = useHabitsEnabled()
  const running = useRunning(), resting = useBreakShown(running, route)
  const counts = useMemo(() => {
    const totals = new Map<string, number>()
    const projectTotals = new Map<string, number>()
    let due = 0
    for (const task of personal) {
      if (task.completed_at) continue
      if (inToday(task, today)) due++
      for (const id of task.labels) totals.set(id, (totals.get(id) ?? 0) + 1)
    }
    for (const task of visible) {
      if (!task.completed_at && task.project_id) {
        projectTotals.set(task.project_id, (projectTotals.get(task.project_id) ?? 0) + 1)
      }
    }
    return { due, totals, projectTotals }
  }, [personal, visible, today])
  const account = user.name || user.email
  function visit(target: Route) {
    setPanel(null)
    close()
    navigateFromSidebar(target)
  }
  const options: [IconName, string, () => void][] = panel === 'profile' ? [
    ['alarm-clock', '提醒与紧急闹钟', () => visit({ view: 'settings', section: 'notifications', page: 'push' })],
    ['settings', '账号与设置', () => visit({ view: 'settings' })],
    ['sparkles', onboardingCopy.replayShortBtn, () => requestMeteorOnboarding()],
    ['keyboard', '快捷键', onShortcuts], ['circle-help', '使用帮助', () => visit({ view: 'help' })],
    ['message-circle', '反馈问题', onFeedback],
  ] : tools.filter(([, , target]) => on(ROUTE_FEATURES[target.view]) && (target.view !== 'habits' || habits))
    .map(([icon, label, target]) => [icon, label, () => visit(target)])
  return <div className="meteor-ui mt-desktop mt-sidebar-frame" data-folded={folded || undefined} data-meteor-mode={theme.mode} style={meteorStyle(theme)}>
    <div className="mt-sider">
      <div className="mt-brand">
        {!folded && <><span className="mt-mark" aria-hidden="true">{import.meta.env.VITE_METEOR_STABLE === '1' ? <img src="/pwa-192.png" alt="" width={33} height={33} /> : <Icon name="sparkles" size={20} />}</span>
          <strong>{words.brand}</strong></>}
        <button className="mt-fold" onClick={toggle} aria-label={folded ? words.expand : words.collapse}>
          <Icon name={folded ? 'panel-left-open' : 'panel-left-close'} size={18} /></button>
      </div>
      <div className="mt-workspace"><WorkspaceControl route={route} collapsed={folded} />
        <NotificationBell compact={folded} /><RelayIndicator /></div>
      <nav aria-label={words.navigation}>
        {destinations.map(([id, title, icon]) => <Tooltip key={id} label={title} side="right" disabled={!folded}>
          <button aria-label={title} aria-current={active === id ? 'page' : undefined}
            className="mt-sidenav" onClick={() => { close(); go(id) }}>
            <Icon name={icon} size={18} /><span>{title}</span>{id === 'today' && counts.due > 0 && <b>{counts.due}</b>}
          </button>
        </Tooltip>)}
        <Tooltip label={words.searchTasks} side="right" disabled={!folded}>
          <button className="mt-sidenav" aria-label={words.searchTasks} onClick={search}><Icon name="search" size={18} /><span>{words.search}</span></button>
        </Tooltip>
        <Tooltip label={words.toolbox} side="right" disabled={!folded}>
          <button className="mt-sidenav" aria-label={words.toolbox} onClick={() => setPanel('tools')}><Icon name="layers" size={18} /><span>{words.toolbox}</span></button>
        </Tooltip>
      </nav>
      {!folded && !all && pinned.length > 0 && <section className="mt-categories mt-pinned" aria-label={navCopy.pinnedHeading} data-testid="meteor-sidebar-pinned">
        <h2>{navCopy.pinnedHeading}</h2>
        <div className="mt-cat-scroll">{pinned.map((f) => {
          const name = f.kind === 'note' ? (f.item.title.trim() || words.untitled) : f.item.name
          const current = f.kind === 'note' ? route.view === 'notes' && route.id === f.id : route.view === f.kind && 'id' in route && route.id === f.id
          const targetRoute: Route = f.kind === 'note' ? { view: 'notes', id: f.id } : f.kind === 'project' ? { view: 'project', id: f.id } : { view: 'label', id: f.id }
          const count = f.kind === 'project' ? (counts.projectTotals.get(f.id) ?? 0) : f.kind === 'label' ? (counts.totals.get(f.id) ?? 0) : undefined
          return <div className="mt-pin-row" key={`${f.kind}:${f.id}`}>
            <button className="mt-cat" aria-pressed={current} onClick={() => visit(targetRoute)}>
              {f.kind === 'project' ? <ProjectMark project={f.item} size="xs" />
                : f.kind === 'label' ? <i style={{ background: categoryColor(f.item.name) }} />
                  : <Icon name="notebook-pen" size={14} />}
              <span>{name}</span>
              {count !== undefined && <b>{count}</b>}
            </button>
            <button type="button" className="mt-unpin" aria-label={navCopy.unpinAria(name)}
              onClick={() => void setFavourite(f.kind, f.id, false)}>
              <Icon name="x" size={13} />
            </button>
          </div>
        })}</div>
      </section>}
      {!folded && !all && labels.length > 0 && <section className="mt-categories" aria-label={words.labels}>
        <h2>{words.labels}</h2>
        <div className="mt-cat-scroll">{labels.map(l => <button className="mt-cat" key={l.id} aria-pressed={route.view === 'label' && l.id === route.id}
          onClick={() => visit({ view: 'label', id: l.id })}>
          <i style={{ background: categoryColor(l.name) }} /><span>{l.name}</span><b>{counts.totals.get(l.id) ?? 0}</b>
        </button>)}</div>
      </section>}
      {!folded && <MiniMonth key={day} day={day} today={today} marked={marked} go={date => {
        visit({ view: 'today' })
        meteorSelection.set({ day: date === today ? null : date })
      }} />}
      <TrackingAnnouncer running={running} />
      {running && <RunningPill running={running} collapsed={folded} />}
      {resting && <BreakPill session={resting} collapsed={folded} />}
      <SyncStatus compact={folded} fallback={null} />
      <div className="mt-account-bar">
        <Tooltip label={words.profile} side="right">
          <button className="mt-account" aria-label={words.profile} onClick={() => setPanel('profile')}>
            <span className="mt-avatar">{[...account][0]?.toUpperCase()}</span><strong>{account}</strong><Icon name="sliders-horizontal" size={16} />
          </button>
        </Tooltip>
        {onAssistant && <button className="mt-glass" aria-label={words.assistant} onClick={() => { close(); onAssistant() }}>
          <Icon name="message-circle" size={18} /></button>}
      </div>
    </div>
    {panel && <PhoneSheet title={panel === 'tools' ? words.toolbox : words.profile} onClose={() => setPanel(null)}>
      {panel === 'profile' && <>
      <div className="mt-person"><b>{user.name || words.brand}</b><span>{user.email}</span></div>
      <StatusCards user={user} visit={visit} />
      <div className="mt-options">
        <ModeChoices theme={theme} />
        <div className="mt-option">{words.accent}<AccentChoices theme={theme} /></div>
        <button className="mt-option" role="switch" aria-checked={theme.sky} onClick={() => setBackdrop(!theme.sky)}>
          {words.sky}<span className="mt-switch" /></button>
      </div>
      {import.meta.env.VITE_METEOR_STABLE === '1' && <Suspense fallback={null}><ReleaseCard /></Suspense>}
      </>}
      <div className="mt-options">{options.map(([icon, title, action]) =>
        <button className="mt-option" key={title} onClick={() => { setPanel(null); close(); action() }}>
          <Icon name={icon} size={19} />{title}<Icon name="chevron-right" size={17} /></button>)}</div>
    </PhoneSheet>}
  </div>
}

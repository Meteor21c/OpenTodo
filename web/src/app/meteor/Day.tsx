import * as words from './messages'
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type TouchEvent } from 'react'
import { openAssistantWith, useAssistantStatus } from '../../lib/assistantStatus'
import { addDaysISO } from '../../lib/dates'
import { assignedToSomeoneElse, withoutArchived } from '../../lib/dayLists'
import { useLiveTasks } from '../../lib/liveTasks'
import { useLabels, useMembershipMapOrLoading, useProjectsLoaded, useUserPrefsRow } from '../../lib/localData'
import { locationLabel, shownLocation, usePlaceRows } from '../../lib/locations'
import {
  categoryColor, compactDate, dayIndex, daySummary, fireLabel, monthDays, moveMonth, nextReminders,
  relativeDay, schedule, useAgendaReminders, weekDays, weekNames, type AgendaRow,
} from '../../lib/meteorAgenda'
import { classicDesktop, classicPhone, meteorRequest, meteorSelection, type CaptureReview } from '../../lib/meteorRequest'
import { useOnline } from '../../lib/online'
import { canEditTask } from '../../lib/sharing'
import { useMinuteNow } from '../../lib/timeEntries'
import type { Reminder, User } from '../../lib/types'
import { Icon, type IconName } from '../../ui'
import { act } from '../actionError'
import MeteorCapture from '../MeteorCapture'
import { closeTaskPanel, openTaskPanel, setTaskSplit, usePanelInDialog, usePanelTaskId } from '../panel'
import { requestQuickAddSheet } from '../QuickAddSheet'
import { navigate } from '../router'
import { completeWithUndo } from '../undoable'
import { useToday, useViewerZone } from '../useViews'
import { colors, look, meteorStyle, Orb, PhoneSheet } from './Elements'
import DesktopNav from './DesktopNav'
import dawn from './dawn.svg?inline'
import './desktop.css'

type Mode = 'day' | 'month' | 'list'
type Panel = 'menu' | 'profile' | 'brief' | null
type Props = { user: User; onMenu: () => void; onSearch: () => void; navigation?: ReactNode; review?: CaptureReview; onAdd?: () => void }
const tabs = [
  ['day', words.day, 'calendar-check'], ['month', words.month, 'calendar-days'],
  ['list', words.list, 'list'], ['profile', words.profile, 'user-round'],
] as const

function Dates({ day, today, marked, month, choose, desktop }: {
  desktop: boolean
  day: string; today: string; marked: Set<string>; month: boolean; choose: (d: string) => void
}) {
  const start = useRef<[number, number] | null>(null)
  const move = (sign: -1 | 1) => choose(month ? moveMonth(day, sign) : addDaysISO(day, sign * 7))
  function swipe(e: TouchEvent) {
    if (!start.current || !e.changedTouches.length) return
    const dx = e.changedTouches[0].clientX - start.current[0], dy = e.changedTouches[0].clientY - start.current[1]
    start.current = null
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.5) move(dx < 0 ? 1 : -1)
  }
  return <>
    {month && <div className="mt-month-title">
      <button aria-label={words.previousMonth} onClick={() => move(-1)}><Icon name="chevron-left" size={20} /></button>
      <strong>{day.slice(0, 4)} 年 {Number(day.slice(5, 7))} 月</strong>
      <button aria-label={words.nextMonth} onClick={() => move(1)}><Icon name="chevron-right" size={20} /></button>
    </div>}
    <div className={month ? 'mt-week mt-month' : 'mt-week'} onTouchStart={e => {
      start.current = e.touches.length === 1 ? [e.touches[0].clientX, e.touches[0].clientY] : null
    }} onTouchEnd={swipe} onTouchCancel={() => { start.current = null }}>
      {desktop && !month && <button className="mt-page-week" aria-label={words.previousWeek} onClick={() => move(-1)}><Icon name="chevron-left" size={17} /></button>}
      {month && weekNames.map(w => <small key={w}>{w}</small>)}
      {(month ? monthDays(day) : weekDays(day)).map((date, i) => <button key={date} type="button"
        aria-label={date + ' 星期' + weekNames[i % 7] + (marked.has(date) ? ' 有安排' : '')}
        aria-pressed={date === day} aria-current={date === today ? 'date' : undefined}
        className={'mt-date' + (date === day ? ' sel' : '') + (date === today ? ' cur' : '') +
          (month && date.slice(0, 7) !== day.slice(0, 7) ? ' mt-out' : '')} onClick={() => choose(date)}>
        {!month && <small>{weekNames[i]}</small>}<strong>{Number(date.slice(8))}</strong>
        <i className={marked.has(date) ? 'has' : ''} />
      </button>)}
      {desktop && !month && <button className="mt-page-week" aria-label={words.nextWeek} onClick={() => move(1)}><Icon name="chevron-right" size={17} /></button>}
    </div>
  </>
}

function Row({ row, label, editable, reminder, zone, showDate, place }: {
  place: ReturnType<typeof shownLocation>
  row: AgendaRow; label: string; editable: boolean; reminder?: Reminder; zone: string; showDate: boolean
}) {
  const { task, date, time, late, deadline } = row
  const done = !!task.completed_at
  const dayText = date && (late || showDate) ? compactDate(date) : ''
  return <div className={'mt-row' + (done ? ' is-done' : '')} style={{ '--category': categoryColor(label) } as CSSProperties}>
    <button className="mt-item" onClick={() => openTaskPanel(task.id)}>
      <span className={'mt-time' + (late ? ' mt-late' : '')}>
        {time || (deadline ? '截止' : date ? '全天' : '待定')}
        {dayText && <small>{dayText}</small>}
      </span>
      <span className="mt-line"><i /></span>
      <span className="mt-words"><strong>{task.title}</strong>
        <span className="mt-meta">
          {label && <span className="mt-tag">{label}</span>}
          {late && <span className="mt-late">{words.overdue}</span>}
          {reminder && <>{label && <em>·</em>}<span className={'mt-mini' + (reminder.urgent ? ' mt-urgent' : '')}>
            <Icon name={reminder.urgent ? 'alarm-clock' : 'bell'} size={13} />{fireLabel(reminder, date, zone)}
          </span></>}
          {place && !place.encrypted && <span className="mt-mini mt-place"><Icon name="map-pin" size={13} /><span>{locationLabel(place)}</span></span>}
          {!editable && <span>只读</span>}
        </span>
      </span>
    </button>
    <button className="mt-toggle" aria-label={(done ? '恢复 ' : '完成 ') + task.title} aria-pressed={done}
      disabled={!editable} onClick={() => act(completeWithUndo(task.id, !done))}>
      <span>{done && <Icon name="check" size={15} />}</span>
    </button>
  </div>
}

function Options({ user, onMenu, onSearch, onAdd, navigation, close, profile, day }: Props & { close: () => void; profile: boolean; day: string }) {
  const theme = look.use()
  const actions: [IconName, string, () => void][] = profile ? [
    ['settings', '账号与设置', () => navigate({ view: 'settings' })],
    ['menu', words.allFeatures, onMenu], ['rotate-ccw', '切换到经典界面', () => (navigation ? classicDesktop : classicPhone).set(true)],
  ] : [
    ['search', words.searchTasks, onSearch], ['plus', '手动添加事项', onAdd ?? (() => requestQuickAddSheet())],
    ['inbox', '收件箱', () => navigate({ view: 'inbox' })],
    ['calendar-range', '完整日历', () => navigate({ view: 'month', date: day })],
    ['menu', words.allFeatures, onMenu],
  ]
  return <PhoneSheet title={profile ? words.profile : words.more} onClose={close}>
    {profile && <>
      <div className="mt-person"><b>{user.name || words.brand}</b><span>{user.email}</span></div>
      <div className="mt-options">
        <div className="mt-segment">{(['auto', 'light', 'dark'] as const).map((mode, i) =>
          <button key={mode} aria-pressed={theme.mode === mode} onClick={() => look.set({ ...theme, mode })}>
            {['跟随应用', '浅色', '深色'][i]}
          </button>)}</div>
        <div className="mt-option">{words.accent}<div className="mt-swatches">{colors.map((accent, i) =>
          <button key={accent} aria-label={['蓝色', '紫色', '绿色', '橙色'][i]} aria-pressed={theme.accent === accent}
            onClick={() => look.set({ ...theme, accent })}><span style={{ background: accent }}>
              {theme.accent === accent && <Icon name="check" size={16} />}</span></button>)}</div></div>
        <button className="mt-option" role="switch" aria-checked={theme.sky} onClick={() => look.set({ ...theme, sky: !theme.sky })}>
          {words.sky}<span className="mt-switch" /></button>
      </div>
    </>}
    <div className="mt-options">{actions.map(([icon, title, action]) =>
      <button className="mt-option" key={title} onClick={() => { close(); action() }}><Icon name={icon} size={19} />
        {title}<Icon name="chevron-right" size={17} /></button>)}</div>
  </PhoneSheet>
}

export default function Day(props: Props) {
  const { user, navigation } = props
  const desktop = !!navigation
  const [full, setFull] = useState(false)
  const [folded, setFolded] = useState(false)
  const feed = useRef<HTMLDivElement>(null)
  const panelTask = usePanelTaskId(), inDialog = usePanelInDialog()
  const taskOpen = useUserPrefsRow()?.task_open
  useEffect(() => {
    if (desktop && taskOpen !== 'page' && taskOpen !== 'dialog') return setTaskSplit(true)
  }, [desktop, taskOpen])
  const detail = !!panelTask && !inDialog
  const places = usePlaceRows()
  const placeMap = useMemo(() => new Map(places.map(p => [p.id, p])), [places])
  const selected = meteorSelection.use(), theme = look.use()
  const today = useToday(), zone = useViewerZone(), now = useMinuteNow(true)
  const { mode } = selected, day = selected.day ?? today
  const isList = mode === 'list', isMonth = mode === 'month'
  const [panel, setPanel] = useState<Panel>(null)
  const [completedFor, setCompletedFor] = useState<typeof selected | null>(null)
  const completed = completedFor === selected
  const [limit, setLimit] = useState(60)
  const home = useRef<HTMLDivElement>(null)
  const tasks = useLiveTasks(), projects = useProjectsLoaded(), memberships = useMembershipMapOrLoading()
  const labels = useLabels(), assistant = useAssistantStatus(), online = useOnline()
  const activeLabel = labels.find(l => l.id === selected.label)?.id
  const labelNames = useMemo(() => new Map(labels.map(l => [l.id, l.name])), [labels])
  const personal = useMemo(() => tasks && projects ?
    withoutArchived(tasks, projects).filter(t => !t.skipped && !assignedToSomeoneElse(t, user.id)) : [], [tasks, projects, user.id])
  const { open, done, marked } = useMemo(() => schedule(personal, day, today, zone, isList, activeLabel),
    [personal, day, today, zone, isList, activeLabel])
  const ids = useMemo(() => open.slice(0, limit).map(r => r.task.id), [open, limit])
  const reminders = useAgendaReminders(ids)
  const next = useMemo(() => nextReminders(reminders, now), [reminders, now])
  const loaded = !!tasks && !!projects && !!memberships
  const rows = completed ? done : open
  const hour = new Date(now).getHours()
  const hello = hour < 6 ? '夜深了' : hour < 12 ? '早上好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好'
  const greeting = day === today ? hello + (user.name ? '，' + user.name : '') : compactDate(day) + '的安排'
  const summary = loaded ? daySummary(open, next, day, today, zone, now) : words.loadingAgenda
  const close = () => setPanel(null)
  function openCapture() {
    if (!desktop) return meteorRequest.set('phone')
    if (detail) closeTaskPanel()
    requestAnimationFrame(() => home.current?.querySelector<HTMLElement>(
      '.mt-rail .mt-edit input, .mt-rail .mt-inputzone textarea, .mt-rail .mt-draft',
    )?.focus())
  }
  useEffect(() => { if (feed.current) feed.current.scrollTop = 0 }, [selected])
  function go(to: Mode, date: string, label?: string) {
    setLimit(60)
    meteorSelection.set({ mode: to, day: date === today ? null : date, label })
    const scroll = home.current?.closest('[data-main-scroller]')
    if (scroll) scroll.scrollTop = 0
  }
  const title = isList ? (desktop && activeLabel ? labelNames.get(activeLabel) : words.list) : isMonth ? words.month : relativeDay(day, today)
  return <div ref={home} className={desktop ? 'meteor-ui mt-desktop' : 'meteor-ui mt-page'}
    data-folded={folded || undefined} data-full={full || undefined} data-detail={detail || undefined}
    data-theme={theme.mode === 'auto' ? undefined : theme.mode} data-meteor-mode={theme.mode} style={meteorStyle(theme)} data-testid="meteor-day">
    {desktop && <DesktopNav user={user} labels={labels} tasks={personal} selectedLabel={activeLabel}
      mode={mode} today={today} day={day} marked={marked} go={go} full={full} showFull={setFull} navigation={navigation}
      profile={() => setPanel('profile')} search={props.onSearch} folded={folded} toggle={() => setFolded(!folded)} />}
    <div className="mt-mid">
      <div className="mt-feed" ref={feed}>
        <div className="mt-mast">
          <div className="mt-backdrop">{theme.sky && <img className="mt-land" src={dawn} alt="" />}</div>
          <div className="mt-intro"><div>
            <h1 className="mt-h1">{title}</h1>
            {isList ? <span className="mt-subdate">{loaded ? open.length + ' 项待办' : words.loading}</span> :
              <button className="mt-subdate" onClick={() => go(isMonth ? 'day' : 'month', day)}>
                {compactDate(day)}　星期{weekNames[dayIndex(day)]}<Icon name="chevron-down" size={15} /></button>}
          </div><div className="mt-tools">
            {day !== today && !isList && <button className="mt-today" onClick={() => go(mode, today)}>{words.day}</button>}
            <button className="mt-glass" aria-label={words.more} onClick={() => setPanel('menu')}><Icon name={desktop ? 'sliders-horizontal' : 'ellipsis'} size={desktop ? 17 : 22} /></button>
          </div></div>
          {!isList && <Dates desktop={desktop} day={day} today={today} marked={marked} month={isMonth} choose={d => go(mode, d)} />}
          {isList && <div className="mt-filters">
            <button aria-pressed={!activeLabel} onClick={() => go(mode, day)}>全部</button>
            {labels.map(l => <button key={l.id} aria-pressed={activeLabel === l.id} onClick={() => go(mode, day, l.id)}>{l.name}</button>)}
          </div>}
        </div>
        {mode === 'day' && <button className="mt-brief" onClick={() => setPanel('brief')}>
          <Orb /><span className="mt-btxt"><strong>{greeting}</strong><span>{summary}</span></span>
          <Icon name="chevron-right" size={18} />
        </button>}
        <section className="mt-schedules">
          <div className="mt-section-top"><strong>{completed ? words.completed : isList ? words.pending : day === today ? words.upNext : compactDate(day)}</strong>
            {(completed || !!done.length) && <button className="mt-view-completed" onClick={() => { setCompletedFor(completed ? null : selected); setLimit(60) }}>
              <Icon name="circle-check-big" size={14} />{completed ? '待办 ' + open.length : '已完成 ' + done.length}<Icon name="chevron-right" size={13} /></button>}
          </div>
          {!loaded ? <div className="mt-blank" role="status">{words.loadingAgenda}</div> :
            !rows.length ? <div className="mt-blank">
              <Icon name={completed || done.length ? 'circle-check-big' : 'calendar-check'} size={34} />
              <strong>{completed ? words.noCompleted : done.length ? words.allDone : isList ? words.noTasks : words.emptyDay}</strong>
              <button className="mt-link" onClick={openCapture}><Icon name="plus" size={16} />{words.add}</button>
            </div> :
            <div className="mt-rows">{rows.slice(0, limit).map(row => <Row key={row.task.id} row={row} zone={zone}
              place={shownLocation(row.task, placeMap)} showDate={isList || row.date !== day} reminder={completed ? undefined : next.get(row.task.id)}
              editable={!!memberships && canEditTask(row.task, memberships)}
              label={row.task.labels.map(id => labelNames.get(id)).filter(Boolean).join(' / ')} />)}
              {rows.length > limit && <button className="mt-link" onClick={() => setLimit(limit + 60)}>{words.showMore}</button>}</div>}
        </section>
      </div>
      <footer className="mt-footer"><button className="mt-compose" onClick={openCapture} aria-label={words.capture}>
        <span className="mt-spark"><Icon name="sparkles" size={22} /></span>{words.newEntry}<span className="mt-cta"><Icon name="plus" size={24} /></span>
      </button>
        {!desktop && <nav className="mt-bottom" aria-label={words.navigation}>{tabs.map(([id, title, icon]) =>
          <button className="mt-nav-item" key={id} aria-current={mode === id ? 'page' : undefined}
            onClick={() => id === 'profile' ? setPanel('profile') : go(id, id === 'day' ? today : day)}>
            <Icon name={icon} size={23} />{title}</button>)}</nav>}
      </footer>
    </div>
    {desktop && <MeteorCapture user={user} fromSheet={false} review={props.review} docked />}
    {(panel === 'profile' || panel === 'menu') && <Options {...props} onMenu={desktop ? () => setFull(true) : props.onMenu} close={close} day={day} profile={panel === 'profile'} />}
    {panel === 'brief' && <PhoneSheet title={<><Orb />{day === today ? words.todayBrief : compactDate(day) + '简报'}</>} onClose={close}
      footer={day === today && assistant?.available && online && loaded && <button className="mt-primary" onClick={() => {
        close()
        openAssistantWith({ skill: 'brief-today', text: words.todayBrief, send: true })
      }}><Icon name="sparkles" size={18} />{words.startAI}</button>}>
      <p className="mt-brieftext">{summary}</p>
      <div className="mt-options">{open.slice(0, 12).map(({ task, time, date, deadline }) =>
        <button key={task.id} className="mt-option" onClick={() => { close(); openTaskPanel(task.id) }}>
          <span>{date && date !== day ? compactDate(date) : time || (deadline ? '截止' : date ? '全天' : '待定')}</span><b>{task.title}</b><Icon name="chevron-right" /></button>)}</div>
      {open.length > 12 && <button className="mt-link" onClick={close}>{words.showCount(open.length)}</button>}
      {day === today && assistant?.available && online && <p className="mt-note">{words.briefHint}</p>}
    </PhoneSheet>}
  </div>
}

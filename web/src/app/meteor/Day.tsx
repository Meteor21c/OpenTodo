import { useMemo, useRef, useState, type CSSProperties, type TouchEvent } from 'react'
import { openAssistantWith, useAssistantStatus } from '../../lib/assistantStatus'
import { addDaysISO } from '../../lib/dates'
import { assignedToSomeoneElse, withoutArchived } from '../../lib/dayLists'
import { useLiveTasks } from '../../lib/liveTasks'
import { useLabels, useMembershipMapOrLoading, useProjectsLoaded } from '../../lib/localData'
import {
  categoryColor, compactDate, dayIndex, daySummary, fireLabel, monthDays, moveMonth, nextReminders,
  relativeDay, schedule, useAgendaReminders, weekDays, weekNames, type AgendaRow,
} from '../../lib/meteorAgenda'
import { classicPhone, meteorRequest, meteorSelection } from '../../lib/meteorRequest'
import { useOnline } from '../../lib/online'
import { canEditTask } from '../../lib/sharing'
import { useMinuteNow } from '../../lib/timeEntries'
import type { Reminder, User } from '../../lib/types'
import { Icon, type IconName } from '../../ui'
import { act } from '../actionError'
import { openTaskPanel } from '../panel'
import { requestQuickAddSheet } from '../QuickAddSheet'
import { navigate } from '../router'
import { completeWithUndo } from '../undoable'
import { useToday, useViewerZone } from '../useViews'
import { colors, look, meteorStyle, Orb, PhoneSheet } from './Elements'
import dawn from './dawn.svg?inline'

type Mode = 'day' | 'month' | 'list'
type Panel = 'menu' | 'profile' | 'brief' | null
type Props = { user: User; onMenu: () => void; onSearch: () => void }
const tabs = [
  ['day', '今天', 'calendar-check'], ['month', '日历', 'calendar-days'],
  ['list', '清单', 'list'], ['profile', '我的', 'user-round'],
] as const

function Dates({ day, today, marked, month, choose }: {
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
      <button aria-label="上个月" onClick={() => move(-1)}><Icon name="chevron-left" size={20} /></button>
      <strong>{day.slice(0, 4)} 年 {Number(day.slice(5, 7))} 月</strong>
      <button aria-label="下个月" onClick={() => move(1)}><Icon name="chevron-right" size={20} /></button>
    </div>}
    <div className={month ? 'mt-week mt-month' : 'mt-week'} onTouchStart={e => {
      start.current = e.touches.length === 1 ? [e.touches[0].clientX, e.touches[0].clientY] : null
    }} onTouchEnd={swipe} onTouchCancel={() => { start.current = null }}>
      {month && weekNames.map(w => <small key={w}>{w}</small>)}
      {(month ? monthDays(day) : weekDays(day)).map((date, i) => <button key={date} type="button"
        aria-label={date + ' 星期' + weekNames[i % 7] + (marked.has(date) ? ' 有安排' : '')}
        aria-pressed={date === day} aria-current={date === today ? 'date' : undefined}
        className={'mt-date' + (date === day ? ' sel' : '') + (date === today ? ' cur' : '') +
          (month && date.slice(0, 7) !== day.slice(0, 7) ? ' mt-out' : '')} onClick={() => choose(date)}>
        {!month && <small>{weekNames[i]}</small>}<strong>{Number(date.slice(8))}</strong>
        <i className={marked.has(date) ? 'has' : ''} />
      </button>)}
    </div>
  </>
}

function Row({ row, label, editable, reminder, zone, showDate }: {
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
          {late && <span className="mt-late">已逾期</span>}
          {reminder && <>{label && <em>·</em>}<span className={'mt-mini' + (reminder.urgent ? ' mt-urgent' : '')}>
            <Icon name={reminder.urgent ? 'alarm-clock' : 'bell'} size={13} />{fireLabel(reminder, date, zone)}
          </span></>}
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

function Options({ user, onMenu, onSearch, close, profile, day }: Props & { close: () => void; profile: boolean; day: string }) {
  const theme = look.use()
  const actions: [IconName, string, () => void][] = profile ? [
    ['settings', '账号与设置', () => navigate({ view: 'settings' })],
    ['menu', '全部功能', onMenu], ['rotate-ccw', '切换到经典界面', () => classicPhone.set(true)],
  ] : [
    ['search', '搜索事项', onSearch], ['plus', '手动添加事项', () => requestQuickAddSheet()],
    ['inbox', '收件箱', () => navigate({ view: 'inbox' })],
    ['calendar-range', '完整日历', () => navigate({ view: 'month', date: day })],
    ['menu', '全部功能', onMenu],
  ]
  return <PhoneSheet title={profile ? '我的' : '更多'} onClose={close}>
    {profile && <>
      <div className="mt-person"><b>{user.name || '流星日程'}</b><span>{user.email}</span></div>
      <div className="mt-options">
        <div className="mt-segment">{(['auto', 'light', 'dark'] as const).map((mode, i) =>
          <button key={mode} aria-pressed={theme.mode === mode} onClick={() => look.set({ ...theme, mode })}>
            {['跟随应用', '浅色', '深色'][i]}
          </button>)}</div>
        <div className="mt-option">强调色<div className="mt-swatches">{colors.map((accent, i) =>
          <button key={accent} aria-label={['蓝色', '紫色', '绿色', '橙色'][i]} aria-pressed={theme.accent === accent}
            onClick={() => look.set({ ...theme, accent })}><span style={{ background: accent }}>
              {theme.accent === accent && <Icon name="check" size={16} />}</span></button>)}</div></div>
        <button className="mt-option" role="switch" aria-checked={theme.sky} onClick={() => look.set({ ...theme, sky: !theme.sky })}>
          雪山背景<span className="mt-switch" /></button>
      </div>
    </>}
    <div className="mt-options">{actions.map(([icon, title, action]) =>
      <button className="mt-option" key={title} onClick={() => { close(); action() }}><Icon name={icon} size={19} />
        {title}<Icon name="chevron-right" size={17} /></button>)}</div>
  </PhoneSheet>
}

const openCapture = () => meteorRequest.set('phone')

export default function Day(props: Props) {
  const { user } = props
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
  const summary = loaded ? daySummary(open, next, day, today, zone, now) : '正在读取日程…'
  const close = () => setPanel(null)
  function go(to: Mode, date: string, label?: string) {
    setLimit(60)
    meteorSelection.set({ mode: to, day: date === today ? null : date, label })
    const scroll = home.current?.closest('[data-main-scroller]')
    if (scroll) scroll.scrollTop = 0
  }
  const title = isList ? '清单' : isMonth ? '日历' : relativeDay(day, today)
  return <div ref={home} className="meteor-ui mt-page" data-meteor-mode={theme.mode} style={meteorStyle(theme)} data-testid="meteor-day">
    <div className="mt-mast">
      <div className="mt-backdrop">{theme.sky && <img className="mt-land" src={dawn} alt="" />}</div>
      <div className="mt-intro"><div>
        <h1 className="mt-h1">{title}</h1>
        {isList ? <span className="mt-subdate">{loaded ? open.length + ' 项待办' : '正在读取…'}</span> :
          <button className="mt-subdate" onClick={() => go(isMonth ? 'day' : 'month', day)}>
            {compactDate(day)}　星期{weekNames[dayIndex(day)]}<Icon name="chevron-down" size={15} /></button>}
      </div><div className="mt-tools">
        {day !== today && !isList && <button className="mt-today" onClick={() => go(mode, today)}>今天</button>}
        <button className="mt-glass" aria-label="更多" onClick={() => setPanel('menu')}><Icon name="ellipsis" size={22} /></button>
      </div></div>
      {!isList && <Dates day={day} today={today} marked={marked} month={isMonth} choose={d => go(mode, d)} />}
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
      <div className="mt-section-top"><strong>{completed ? '已完成' : isList ? '待办事项' : day === today ? '接下来' : compactDate(day)}</strong>
        {(completed || !!done.length) && <button className="mt-view-completed" onClick={() => { setCompletedFor(completed ? null : selected); setLimit(60) }}>
          <Icon name="circle-check-big" size={14} />{completed ? '待办 ' + open.length : '已完成 ' + done.length}<Icon name="chevron-right" size={13} /></button>}
      </div>
      {!loaded ? <div className="mt-blank" role="status">正在读取日程…</div> :
        !rows.length ? <div className="mt-blank">
          <Icon name={completed || done.length ? 'circle-check-big' : 'calendar-check'} size={34} />
          <strong>{completed ? '暂无已完成事项' : done.length ? '安排都完成了' : isList ? '这里还没有事项' : '这一天还没有安排'}</strong>
          <button className="mt-link" onClick={openCapture}><Icon name="plus" size={16} />添加日程</button>
        </div> :
        <div className="mt-rows">{rows.slice(0, limit).map(row => <Row key={row.task.id} row={row} zone={zone}
          showDate={isList || row.date !== day} reminder={completed ? undefined : next.get(row.task.id)}
          editable={!!memberships && canEditTask(row.task, memberships)}
          label={row.task.labels.map(id => labelNames.get(id)).filter(Boolean).join(' / ')} />)}
          {rows.length > limit && <button className="mt-link" onClick={() => setLimit(limit + 60)}>显示更多</button>}</div>}
    </section>
    <footer className="mt-footer"><button className="mt-compose" onClick={openCapture} aria-label="智能录入">
      <span className="mt-spark"><Icon name="sparkles" size={22} /></span>一句话安排日程…<span className="mt-cta"><Icon name="plus" size={24} /></span>
    </button>
      <nav className="mt-bottom" aria-label="日程导航">{tabs.map(([id, title, icon]) =>
        <button className="mt-nav-item" key={id} aria-current={mode === id ? 'page' : undefined}
          onClick={() => id === 'profile' ? setPanel('profile') : go(id, id === 'day' ? today : day)}>
          <Icon name={icon} size={23} />{title}</button>)}</nav>
    </footer>
    {(panel === 'profile' || panel === 'menu') && <Options {...props} close={close} day={day} profile={panel === 'profile'} />}
    {panel === 'brief' && <PhoneSheet title={<><Orb />{day === today ? '今日简报' : compactDate(day) + '简报'}</>} onClose={close}
      footer={day === today && assistant?.available && online && loaded && <button className="mt-primary" onClick={() => {
        close()
        openAssistantWith({ skill: 'brief-today', text: '今日简报', send: true })
      }}><Icon name="sparkles" size={18} />生成 AI 简报</button>}>
      <p className="mt-brieftext">{summary}</p>
      <div className="mt-options">{open.slice(0, 12).map(({ task, time, date, deadline }) =>
        <button key={task.id} className="mt-option" onClick={() => { close(); openTaskPanel(task.id) }}>
          <span>{date && date !== day ? compactDate(date) : time || (deadline ? '截止' : date ? '全天' : '待定')}</span><b>{task.title}</b><Icon name="chevron-right" /></button>)}</div>
      {open.length > 12 && <button className="mt-link" onClick={close}>返回时间轴查看全部 {open.length} 项</button>}
      {day === today && assistant?.available && online && <p className="mt-note">点「生成 AI 简报」后，助手会读取日程并交给已配置的模型整理。</p>}
    </PhoneSheet>}
  </div>
}

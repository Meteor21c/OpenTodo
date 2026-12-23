import * as words from './messages'
import * as smart from './smartMessages'
import { useMemo, useRef, useState, type CSSProperties, type TouchEvent } from 'react'
import { flushSync } from 'react-dom'
import { openAssistantWith, useAssistantStatus } from '../../lib/assistantStatus'
import { addDaysISO } from '../../lib/dates'
import { useAgenda, useAgendaPanel } from './useAgenda'
import { useLabels } from '../../lib/localData'
import { locationLabel, shownLocation, usePlaceRows } from '../../lib/locations'
import {
  categoryColor, compactDate, dayIndex, daySummary, fireLabel, monthDays, moveMonth, nextReminders,
  horizon, relativeDay, useAgendaReminders, weekDays, weekNames, type AgendaRow,
} from '../../lib/meteorAgenda'
import { hasLinkedDependents, readScheduleLink } from '../../lib/meteorLinks'
import { formatRecurrenceChinese } from '../../lib/meteorRecurrence'
import { useMeteorPrefs } from '../../lib/meteorPrefs'
import { focusMeteorInput, meteorSelection, meteorTarget } from '../../lib/meteorRequest'
import { requestConfirmDelete, requestMoveToWaitlist } from '../../lib/meteorTaskActions'
import { isWaitlistTask } from '../../lib/meteorWaitlist'
import { actionDialogCopy } from './waitlistCopy'
import {
  computeTrackingItems,
  confirmWaitingReply,
  createFollowUpTask,
  markTaskWaiting,
  snoozeTrackingAlert,
  useDueDeferralCounts,
} from '../../lib/meteorTracking'
import { useOnline } from '../../lib/online'
import { canEditTask } from '../../lib/sharing'
import { useMinuteNow } from '../../lib/timeEntries'
import type { Reminder, Task, User } from '../../lib/types'
import { Icon, Menu, MenuItem, MenuSeparator } from '../../ui'
import { act } from '../actionError'
import { showBulkToast } from '../bulk/toastStore'
import { openTaskPanel } from '../panel'
import { navigate } from '../router'
import { completeWithUndo, setDueWithUndo } from '../undoable'
import { useLook, meteorStyle, Orb, PhoneSheet } from './Elements'
import { Masthead } from './Masthead'
import { ReschedulePreviewSheet } from './ReschedulePreview'
import { SchedulePrefsSheet } from './SchedulePrefsSheet'
import { YearMonthPicker } from './YearMonthPicker'
import { pickYearMonth } from './yearMonthCopy'
import './desktop.css'
import './meteorTodayPolish.css'

type Props = { user: User; onMenu: () => void; onSearch: () => void; desktop: boolean }

function Dates({ day, today, marked, month, choose, desktop }: {
  desktop: boolean
  day: string; today: string; marked: Set<string>; month: boolean; choose: (d: string) => void
}) {
  const start = useRef<[number, number] | null>(null)
  const [pickingFor, setPickingFor] = useState(false)
  const picking = month && pickingFor
  const move = (sign: -1 | 1) => choose(month ? moveMonth(day, sign) : addDaysISO(day, sign * 7))
  function swipe(e: TouchEvent) {
    if (!start.current || !e.changedTouches.length) return
    const dx = e.changedTouches[0].clientX - start.current[0], dy = e.changedTouches[0].clientY - start.current[1]
    start.current = null
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.5) move(dx < 0 ? 1 : -1)
  }
  return <>
    {month && <div className="mt-month-title">
      <button type="button" aria-label={words.previousMonth} onClick={() => { setPickingFor(false); move(-1) }}><Icon name="chevron-left" size={20} /></button>
      <button type="button" className="mt-month-btn" aria-expanded={picking} aria-label={pickYearMonth}
        onClick={() => setPickingFor((v) => !v)}>
        <span>{day.slice(0, 4)} 年 {Number(day.slice(5, 7))} 月</span>
        <Icon name="chevron-down" size={15} className={picking ? 'rotate-180 transition-transform' : 'transition-transform'} />
      </button>
      <button type="button" aria-label={words.nextMonth} onClick={() => { setPickingFor(false); move(1) }}><Icon name="chevron-right" size={20} /></button>
    </div>}
    {picking ? (
      <YearMonthPicker day={day} today={today} onPick={(next) => { setPickingFor(false); choose(next) }} onClose={() => setPickingFor(false)} />
    ) : (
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
    )}
  </>
}

function Row({
  row,
  label,
  editable,
  shared,
  reminder,
  zone,
  showDate,
  place,
  planToday,
  linked,
  onSupplement,
  onReschedule,
}: {
  planToday?: string
  place: ReturnType<typeof shownLocation>
  row: AgendaRow
  label: string
  editable: boolean
  shared: boolean
  reminder?: Reminder
  zone: string
  showDate: boolean
  linked: boolean
  onSupplement?: (task: Task) => void
  onReschedule?: (task: Task) => void
}) {
  const { task, date, time, late, deadline, projected } = row
  const done = !!task.completed_at && !projected
  const canAct = !projected && editable
  const canSupplement = !done && onSupplement
  const canReschedule = !done && linked && onReschedule
  const canMoveToWaitlist = !done && !!task.due
  const canPlanToday = planToday && !task.due && !task.start
  const dayText = date && (late || showDate) ? compactDate(date) : ''
  const link = readScheduleLink(task)
  const waitingText = (task.waiting_for ?? '').trim()
  return <div className={'mt-row' + (done ? ' is-done' : '') + (projected ? ' is-projected' : '')} style={{ '--category': categoryColor(label) } as CSSProperties}>
    <button type="button" className="mt-item" onClick={() => openTaskPanel(task.id)}>
      <span className={'mt-time' + (late ? ' mt-late' : '')}>
        {time || (deadline ? '截止' : date ? '全天' : '待定')}
        {dayText && <small>{dayText}</small>}
      </span>
      <span className="mt-line"><i /></span>
      <span className="mt-words"><strong>{task.title}</strong>
        <span className="mt-meta">
          {label && <span className="mt-tag">{label}</span>}
          {task.recurrence && <span className="mt-mini"><Icon name="repeat" size={12} />{formatRecurrenceChinese(task.recurrence)}</span>}
          {task.deadline && !deadline && <span className="mt-due-label">{compactDate(task.deadline)} 截止</span>}
          {late && <span className="mt-late">{words.overdue}</span>}
          {reminder && !projected && <>{label && <em>·</em>}<span className={'mt-mini' + (reminder.urgent ? ' mt-urgent' : '')}>
            <Icon name={reminder.urgent ? 'alarm-clock' : 'bell'} size={13} />{fireLabel(reminder, date, zone)}
          </span></>}
          {link.fixed && <span className="mt-mini mt-due-label"><Icon name="lock" size={12} />{smart.fixedTag}</span>}
          {waitingText && <span className="mt-mini"><Icon name="hourglass" size={12} />{smart.waitingTag(waitingText)}</span>}
          {place && !place.encrypted && <span className="mt-mini mt-place"><Icon name="map-pin" size={13} /><span>{locationLabel(place)}</span></span>}
          {!editable && <span>只读</span>}
        </span>
      </span>
    </button>
    {canAct && <Menu kind="menu" label={'更多操作 · ' + task.title} title={task.title} tip="更多操作"
      triggerClassName="mt-row-act mt-day-menu" trigger={<Icon name="ellipsis" size={18} />}>
      {close => <>
        {canPlanToday && <MenuItem icon="calendar-days" label={words.planToday}
          onSelect={() => act(setDueWithUndo(task.id, { date: planToday }))} />}
        {canReschedule && <MenuItem icon="waypoints" label={smart.rescheduleAction} onSelect={() => canReschedule(task)} />}
        {canSupplement && <MenuItem icon="message-circle" label={smart.supplementAction} keepOpen onSelect={() => {
          // The phone menu makes the editor inert until the sheet is closed.
          flushSync(close)
          canSupplement(task)
        }} />}
        {canMoveToWaitlist && <MenuItem icon="inbox" label={actionDialogCopy.moveWaitBtnLabel}
          onSelect={() => requestMoveToWaitlist({ id: task.id, title: task.title, currentWaitGroup: task.wait_group })} />}
        {(canPlanToday || canReschedule || canSupplement || canMoveToWaitlist) && <MenuSeparator />}
        <MenuItem icon="trash-2" label={actionDialogCopy.deleteConfirm} danger
          onSelect={() => requestConfirmDelete({ id: task.id, title: task.title, shared })} />
      </>}
    </Menu>}
    {!projected && (
      <button type="button" className="mt-toggle" aria-label={(done ? '恢复 ' : '完成 ') + task.title} aria-pressed={done}
        disabled={!editable} onClick={() => act(completeWithUndo(task.id, !done))}>
        <span>{done && <Icon name="check" size={15} />}</span>
      </button>
    )}
  </div>
}

export default function Day({ user, desktop, onMenu, onSearch }: Props) {
  const { today, day, zone, selected, open, done, marked, visible, personal, memberships, loaded } = useAgenda(user.id)
  const [month, setMonth] = useState(false)
  const [brief, setBrief] = useState(false)
  const [completedFor, setCompletedFor] = useState<typeof selected | null>(null)
  const [limit, setLimit] = useState(60)
  const [rescheduleAnchor, setRescheduleAnchor] = useState<Task | null>(null)
  const [showPrefs, setShowPrefs] = useState(false)
  const completed = completedFor === selected
  const home = useRef<HTMLDivElement>(null)
  useAgendaPanel(desktop)
  const theme = useLook(), places = usePlaceRows(), labels = useLabels()
  const now = useMinuteNow(true), assistant = useAssistantStatus(), online = useOnline()
  const meteorPrefs = useMeteorPrefs()
  const deferrals = useDueDeferralCounts(now)
  const placeMap = useMemo(() => new Map(places.map(p => [p.id, p])), [places])
  const labelNames = useMemo(() => new Map(labels.map(l => [l.id, l.name])), [labels])
  const { upcoming, deadlines } = useMemo(() => horizon(personal, today, zone), [personal, today, zone])
  const inbox = useMemo(() => visible.filter(t => isWaitlistTask(t)).length, [visible])
  const ids = useMemo(() => [...open.slice(0, limit), ...upcoming.slice(0, 3), ...deadlines.slice(0, 3)].map(r => r.task.id),
    [open, limit, upcoming, deadlines])
  const reminders = useAgendaReminders(ids)
  const next = useMemo(() => nextReminders(reminders, now), [reminders, now])
  const hour = new Date(now).getHours()
  const hello = hour < 6 ? '夜深了' : hour < 12 ? '早上好' : hour < 14 ? '中午好' : hour < 18 ? '下午好' : '晚上好'
  const greeting = day === today ? hello + (user.name ? '，' + user.name : '') : compactDate(day) + '的安排'
  const ahead = day === today && !completed && loaded
  const tracking = useMemo(
    () => ahead && memberships
      ? computeTrackingItems({
          tasks: personal,
          allTasks: visible,
          memberships,
          deferrals,
          prefs: meteorPrefs,
          today,
          now,
          zone,
        })
      : [],
    [ahead, memberships, personal, visible, deferrals, meteorPrefs, today, now, zone],
  )
  const count = upcoming.length + deadlines.length
  const overdue = day === today ? open.filter(item => item.late).length : 0
  let summary = daySummary(open, next, day, today, zone, now)
  if (!loaded) summary = words.loadingAgenda
  else if (overdue) summary = `今天 ${open.length - overdue} 项，另有 ${overdue} 项逾期。`
  else if (!open.length && day === today && count) {
    summary = `今天没有待办，未来七天有 ${count} 项安排。` + (deadlines.length ? `其中 ${deadlines.length} 项临近截止。` : '')
  }
  const rows = completed ? done : open
  const later = [{ entries: deadlines, title: '临近截止' }, { entries: upcoming, title: '未来七天' }]
  function choose(date: string) {
    setLimit(60)
    meteorSelection.set({ day: date === today ? null : date })
    const scroll = home.current?.closest('[data-main-scroller]')
    if (scroll) scroll.scrollTop = 0
  }
  function handleSupplement(task: Task) {
    meteorTarget.set({ id: task.id, title: task.title })
    focusMeteorInput()
  }
  function row(item: AgendaRow, plan = false) {
    const editable = !!memberships && canEditTask(item.task, memberships)
    const shared = !!(item.task.project_id && memberships?.has(item.task.project_id))
    const linked = !!memberships && hasLinkedDependents(item.task.id, visible, memberships)
    return <Row key={item.projected ? `${item.task.id}@${item.date}` : item.task.id} row={item} zone={zone} planToday={plan ? today : undefined}
      place={shownLocation(item.task, placeMap)} showDate={item.date !== day} reminder={completed ? undefined : next.get(item.task.id)}
      editable={editable}
      shared={shared}
      linked={linked}
      onSupplement={handleSupplement}
      onReschedule={setRescheduleAnchor}
      label={item.task.labels.map(id => labelNames.get(id)).filter(Boolean).join(' / ')} />
  }
  return <div ref={home} className={'meteor-ui mt-page mt-day' + (desktop ? ' mt-desktop' : '')}
    data-meteor-mode={theme.mode} style={meteorStyle(theme)} data-testid="meteor-day">
    <Masthead title={relativeDay(day, today)} sky={theme.sky} desktop={desktop} onMenu={onMenu} onSearch={onSearch}
      today={day === today ? undefined : () => choose(today)}
      meta={<button className="mt-subdate" aria-expanded={month} onClick={() => setMonth(!month)}>
        {compactDate(day)}　星期{weekNames[dayIndex(day)]}<Icon name="chevron-down" size={15} /></button>}>
      <Dates desktop={desktop} day={day} today={today} marked={marked} month={month} choose={choose} />
    </Masthead>
    <button className="mt-brief" onClick={() => setBrief(true)}>
      <Orb /><span className="mt-btxt"><strong>{greeting}</strong><span>{summary}</span></span>
      <Icon name="chevron-right" size={18} />
    </button>
    <section className="mt-schedules">
      <div className="mt-section-top"><strong>{completed ? words.completed : day === today ? words.todayAgenda : compactDate(day)}</strong>
        {(completed || !!done.length) && <button className="mt-view-completed" onClick={() => { setCompletedFor(completed ? null : selected); setLimit(60) }}>
          <Icon name="circle-check-big" size={14} />{completed ? '待办 ' + open.length : '已完成 ' + done.length}<Icon name="chevron-right" size={13} /></button>}
      </div>
      {!loaded ? <div className="mt-blank" role="status">{words.loadingAgenda}</div> :
        !rows.length ? <div className={'mt-blank' + (ahead && (count || inbox) ? ' mt-compact-blank' : '')}>
          <Icon name={completed || done.length ? 'circle-check-big' : 'calendar-check'} size={30} />
          <strong>{completed ? words.noCompleted : done.length ? words.allDone : day === today ? words.emptyToday : words.emptyDay}</strong>
          <button className="mt-link" onClick={focusMeteorInput}><Icon name="plus" size={16} />{words.add}</button>
        </div> :
        <div className="mt-rows">{rows.slice(0, limit).map(item => row(item))}
          {rows.length > limit && <button className="mt-link" onClick={() => setLimit(limit + 60)}>{words.showMore}</button>}</div>}
    </section>
    {ahead && tracking.length > 0 && (
      <section className="mt-schedules mt-tracking" data-testid="meteor-tracking-section">
        <div className="mt-section-top">
          <strong>{smart.trackingTitle} <small>{tracking.length}</small></strong>
          <button type="button" className="mt-view-completed" onClick={() => setShowPrefs(true)}>
            <Icon name="sliders-horizontal" size={14} />{smart.trackingPrefs}<Icon name="chevron-right" size={13} />
          </button>
        </div>
        <div className="mt-track-list">
          {tracking.map(item => (
            <div key={item.task.id} className={'mt-track-card is-' + item.primary} data-testid="meteor-tracking-card" data-tracking-kind={item.primary}>
              <div className="mt-track-top">
                <button type="button" className="mt-track-title" onClick={() => openTaskPanel(item.task.id)}>
                  <strong>{item.task.title}</strong>
                  <span className="mt-track-badges">
                    {item.kinds.map(k => (
                      <span key={k} className={'mt-rel-badge is-' + (k === 'unblocked' ? 'ok' : k === 'waiting' ? 'blue' : 'warn')}>
                        {smart.trackingKinds[k]}
                      </span>
                    ))}
                  </span>
                </button>
              </div>
              <p className="mt-track-detail">{item.detail}</p>
              <div className="mt-chip-row mt-track-actions">
                {item.editable && item.task.due?.date !== today && (
                  <button type="button" className="mt-chip" onClick={() => act(setDueWithUndo(item.task.id, { date: today }))}>
                    {words.planToday}
                  </button>
                )}
                {item.editable && item.waitingText && (
                  <button type="button" className="mt-chip" onClick={() => act(confirmWaitingReply(item.task).then(r => showBulkToast(r.label, r.undoId)))}>
                    {smart.trackingClearWaiting}
                  </button>
                )}
                {item.editable && (item.kinds.includes('waiting') || item.kinds.includes('deadline_risk')) && (
                  <button type="button" className="mt-chip" onClick={() => act(createFollowUpTask(item.task, today).then(r => showBulkToast(r.label, r.undoId)))}>
                    {smart.trackingFollowUp}
                  </button>
                )}
                {item.editable && (item.kinds.includes('repeated_deferral') || item.kinds.includes('unblocked')) && (
                  <button type="button" className="mt-chip" onClick={() => handleSupplement(item.task)}>
                    {smart.trackingBreakDown}
                  </button>
                )}
                {item.editable && !item.waitingText && item.kinds.includes('repeated_deferral') && (
                  <button type="button" className="mt-chip" onClick={() => act(markTaskWaiting(item.task, smart.trackingDefaultWaiting).then(r => showBulkToast(r.label, r.undoId)))}>
                    {smart.trackingMarkWaiting}
                  </button>
                )}
                <button
                  type="button"
                  className="mt-chip"
                  onClick={() => act(snoozeTrackingAlert(meteorPrefs, item.task.id, today, item.sig).then(() => showBulkToast(smart.trackingSnoozed, null)))}
                >
                  {smart.trackingKeepWaiting}
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>
    )}
    {ahead && later.map(({ entries, title }) => {
      return entries.length > 0 && <section className="mt-schedules mt-ahead" key={title}>
        <div className="mt-section-top"><strong>{title} <small>{entries.length}</small></strong>
          {(entries === upcoming || entries.length > 3) && <button className="mt-view-completed" onClick={() => navigate({ view: 'upcoming' })}>{words.seeUpcoming}<Icon name="chevron-right" size={14} /></button>}</div>
        <div className="mt-rows">{entries.slice(0, 3).map(item => row(item, item.deadline))}</div>
      </section>
    })}
    {ahead && inbox > 0 && <button className="mt-inbox-link" onClick={() => navigate({ view: 'inbox' })}>
      <Icon name="inbox" size={18} />{words.inboxCount(inbox)}<Icon name="chevron-right" size={15} /></button>}
    {brief && <PhoneSheet title={<><Orb />{day === today ? words.todayBrief : compactDate(day) + '简报'}</>} onClose={() => setBrief(false)}
      footer={day === today && assistant?.available && online && loaded && <button className="mt-primary" onClick={() => {
        setBrief(false)
        openAssistantWith({ skill: 'brief-today', text: words.todayBrief, send: true })
      }}><Icon name="sparkles" size={18} />{words.startAI}</button>}>
      <p className="mt-brieftext">{summary}</p>
      <div className="mt-options">{(open.length || day !== today ? open : [...deadlines, ...upcoming]).slice(0, 12).map(({ task, time, date, deadline }) =>
        <button key={task.id} className="mt-option" onClick={() => { setBrief(false); openTaskPanel(task.id) }}>
          <span>{date && date !== day ? compactDate(date) : time || (deadline ? '截止' : date ? '全天' : '待定')}</span><b>{task.title}</b><Icon name="chevron-right" /></button>)}</div>
      {open.length > 12 && <button className="mt-link" onClick={() => setBrief(false)}>{words.showCount(open.length)}</button>}
      {day === today && assistant?.available && online && <p className="mt-note">{words.briefHint}</p>}
    </PhoneSheet>}
    {rescheduleAnchor && memberships && (
      <ReschedulePreviewSheet
        anchor={rescheduleAnchor}
        tasks={visible}
        memberships={memberships}
        today={today}
        zone={zone}
        weekendDefault={meteorPrefs.weekendDefault}
        onClose={() => setRescheduleAnchor(null)}
      />
    )}
    {showPrefs && <SchedulePrefsSheet userId={user.id} tasks={visible} onClose={() => setShowPrefs(false)} />}
  </div>
}

// Upgraded Meteor Calendar view (meteor-locations-scoped-ai-calendar-agent):
// defaults to Month view with a smooth animated 12-month Year overview expand/exit,
// two-tier visual selection highlighting (whole-day selected vs partial tasks selected),
// desktop empty-space pointer marquee box-selection, and task drag-to-reschedule.
import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react'
import { useCalendarLiveTasks } from '../../lib/allWorkspaces'
import { addDaysISO, dueFromView, localDueOf, logicalToday, viewerZone, viewedTask } from '../../lib/dates'
import { beginDrag } from '../../lib/dnd'
import { useLabels, useMembershipMap, useProjectsLoaded } from '../../lib/localData'
import { categoryColor, compactDate, dayIndex, monthDays, moveMonth, weekDays, weekNames } from '../../lib/meteorAgenda'
import {
  applyMarqueeSelection,
  meteorCalendarSelection,
  setCalendarVisibleRange,
  toggleCalendarTaskSelection,
  toggleWholeDaySelection,
} from '../../lib/meteorCalendarAgent'
import { walkOccurrences } from '../../lib/occurrences'
import { pieceRule, seriesBudget, seriesRule } from '../../lib/recurring'
import { canEditTask } from '../../lib/sharing'
import type { Due, Label, Project, Task } from '../../lib/types'
import { Button, DESKTOP_HEADER_QUERY, Icon, PageBody, PageHeader, useMediaQuery } from '../../ui'
import { act } from '../actionError'
import { closePanel, setPanelTaskId, usePanel } from '../panel'
import { navigate } from '../router'
import { completeWithUndo, setDueWithUndo } from '../undoable'
import { useLook, meteorStyle } from './Elements'
import { calendarUpgradeCopy, chipClockLabel } from './r25Copy'
import { r31Copy } from './r31Copy'
import './meteorCalendarPolish.css'

const MONTH_NUMS = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'] as const
type DayModifiers = Pick<MouseEvent, 'metaKey' | 'ctrlKey' | 'shiftKey'>

function calendarDayHeading(day: string) {
  return `${compactDate(day)} ${calendarUpgradeCopy.weekdayLabel(weekNames[dayIndex(day)])}`
}

interface MarqueeRect {
  x1: number
  y1: number
  x2: number
  y2: number
}

function rectsIntersect(a: { left: number; top: number; right: number; bottom: number }, b: DOMRect): boolean {
  return a.left <= b.right && a.right >= b.left && a.top <= b.bottom && a.bottom >= b.top
}

function YearOverviewGrid({
  year,
  activeMonth,
  today,
  tasksByDate,
  selectedDaysSet,
  selectedTasksSet,
  animStage,
  onPickMonth,
}: {
  year: string
  activeMonth: string
  today: string
  tasksByDate: ReadonlyMap<string, Task[]>
  selectedDaysSet: ReadonlySet<string>
  selectedTasksSet: ReadonlySet<string>
  animStage: string
  onPickMonth: (ym: string) => void
}) {
  return (
    <div
      className={'mt-cal-year-grid ' + animStage}
      data-testid="meteor-calendar-year-grid"
      role="region"
      aria-label={calendarUpgradeCopy.yearGridAria(year)}
    >
      {MONTH_NUMS.map((mm) => {
        const ym = `${year}-${mm}`
        const dates = monthDays(`${ym}-01`)
        let monthCount = 0
        for (const d of dates) {
          if (d.slice(0, 7) === ym) monthCount += tasksByDate.get(d)?.length ?? 0
        }
        const isCurrentMonth = today.slice(0, 7) === ym
        const isFocusedMonth = activeMonth === ym
        return (
          <button
            key={ym}
            type="button"
            data-year-month={ym}
            className={
              'mt-cal-year-card' +
              (isCurrentMonth ? ' is-current' : '') +
              (isFocusedMonth ? ' is-focused' : '')
            }
            onClick={() => onPickMonth(ym)}
          >
            <div className="mt-cal-year-card-head">
              <strong>{calendarUpgradeCopy.monthLabel(Number(mm))}</strong>
              <span>{calendarUpgradeCopy.monthTaskCount(monthCount)}</span>
            </div>
            <div className="mt-cal-mini-weekdays" aria-hidden="true">
              {weekNames.map((w) => <small key={w}>{w}</small>)}
            </div>
            <div className="mt-cal-mini-days" aria-hidden="true">
              {dates.map((d) => {
                const inMonth = d.slice(0, 7) === ym
                const dayTasks = inMonth ? (tasksByDate.get(d) ?? []) : []
                const wholeSel = inMonth && selectedDaysSet.has(d)
                const partSel = inMonth && !wholeSel && dayTasks.some((t) => selectedTasksSet.has(t.id))
                return (
                  <span
                    key={d}
                    className={
                      'mt-cal-mini-d' +
                      (!inMonth ? ' is-out' : '') +
                      (d === today ? ' is-today' : '') +
                      (wholeSel ? ' is-sel' : partSel ? ' is-part' : '')
                    }
                  >
                    {inMonth ? Number(d.slice(8, 10)) : ''}
                    {dayTasks.length > 0 && <i />}
                  </span>
                )
              })}
            </div>
          </button>
        )
      })}
    </div>
  )
}

function MonthDayCell({
  date,
  inMonth,
  isToday,
  dayTasks,
  projectedKeys,
  wholeSelected,
  agendaFocused,
  keyboardEntry,
  selectedTaskIds,
  multiSelectMode,
  desktop,
  compact,
  labelById,
  projectById,
  canEdit,
  onDayClick,
  onTaskClick,
  onDropTaskOnDay,
  onExpandDay,
}: {
  date: string
  inMonth: boolean
  isToday: boolean
  dayTasks: Task[]
  projectedKeys: ReadonlySet<string>
  wholeSelected: boolean
  agendaFocused: boolean
  keyboardEntry: boolean
  selectedTaskIds: ReadonlySet<string>
  multiSelectMode: boolean
  desktop: boolean
  compact: boolean
  labelById: ReadonlyMap<string, Label>
  projectById: ReadonlyMap<string, Project>
  canEdit: (t: Task) => boolean
  onDayClick: (date: string, e: DayModifiers) => void
  onTaskClick: (task: Task, date: string, dayTaskIds: string[], e: MouseEvent) => void
  onDropTaskOnDay: (taskId: string, targetDate: string) => void
  onExpandDay: (date: string) => void
}) {
  const selectedInDayCount = wholeSelected
    ? dayTasks.length
    : dayTasks.filter((t) => selectedTaskIds.has(t.id)).length
  const partialSelected = !wholeSelected && selectedInDayCount > 0
  const maxVisible = 3
  const shown = dayTasks.slice(0, maxVisible)
  const overflowCount = Math.max(0, dayTasks.length - shown.length)
  const dayTaskIds = useMemo(() => dayTasks.map((t) => t.id), [dayTasks])

  return (
    <div
      role="gridcell"
      aria-selected={wholeSelected || partialSelected}
      aria-current={isToday ? 'date' : undefined}
      aria-label={desktop ? undefined : `${calendarDayHeading(date)} · ${calendarUpgradeCopy.itemCountBadge(dayTasks.length)}`}
      tabIndex={desktop ? undefined : keyboardEntry ? 0 : -1}
      data-cal-day={date}
      data-drop-target={`day:${date}`}
      data-selection-tier={wholeSelected ? 'whole' : partialSelected ? 'partial' : 'none'}
      className={
        'mt-cal-cell' +
        (!desktop ? ' is-phone-cell' : compact ? ' is-compact-desktop' : '') +
        (!inMonth ? ' is-outside' : '') +
        (isToday ? ' is-today' : '') +
        (agendaFocused ? ' is-agenda-focused' : '') +
        (wholeSelected ? ' is-day-selected' : '') +
        (partialSelected ? ' is-partial-selected' : '')
      }
      onClick={(e) => {
        if ((e.target as HTMLElement | null)?.closest('[data-cal-task],[data-cal-more]')) return
        onDayClick(date, e)
      }}
      onKeyDown={desktop ? undefined : (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return
        e.preventDefault()
        onDayClick(date, e)
      }}
    >
      <div className="mt-cal-cell-head">
        <span className="mt-cal-day-num">{Number(date.slice(8, 10))}</span>
        {desktop && !compact && wholeSelected && (
          <span className="mt-cal-day-badge is-whole">
            <Icon name="check" size={11} />
            <span className="sr-only">{calendarUpgradeCopy.dayWholeSelectedAria}</span>
          </span>
        )}
        {desktop && !compact && partialSelected && (
          <span className="mt-cal-day-badge is-partial">
            {calendarUpgradeCopy.partialBadge(selectedInDayCount, dayTasks.length)}
          </span>
        )}
      </div>

      {compact ? (
        dayTasks.length > 0 && (
          <div className="mt-cal-dots" aria-hidden="true">
            {dayTasks.slice(0, 3).map((task) => {
              const firstLabel = task.labels.map((id) => labelById.get(id)?.name).find(Boolean) ?? ''
              const projName = task.project_id ? projectById.get(task.project_id)?.name : ''
              const color = categoryColor(firstLabel || projName || '')
              const isTaskSel = wholeSelected || selectedTaskIds.has(task.id)
              return (
                <i
                  key={task.id}
                  className={'mt-cal-dot' + (isTaskSel ? ' is-sel' : '')}
                  style={{ '--chip-color': color } as React.CSSProperties}
                />
              )
            })}
            {dayTasks.length > 3 && <small className="mt-cal-dot-more">+</small>}
          </div>
        )
      ) : (
      <div className="mt-cal-cell-body">
        {shown.map((task) => {
          const isTaskSel = wholeSelected || selectedTaskIds.has(task.id)
          const isProjected = projectedKeys.has(`${task.id}@${date}`)
          const firstLabel = task.labels.map((id) => labelById.get(id)?.name).find(Boolean) ?? ''
          const projName = task.project_id ? projectById.get(task.project_id)?.name : ''
          const color = categoryColor(firstLabel || projName || '')
          const editable = canEdit(task)
          const clock = chipClockLabel(task.due)
          return (
            <button
              key={isProjected ? `${task.id}@${date}` : task.id}
              type="button"
              data-cal-task={task.id}
              data-cal-projected={isProjected ? '1' : undefined}
              data-drag-id="month-task"
              aria-pressed={isTaskSel}
              aria-label={isProjected ? r31Copy.projectedChipTitle(task.title) : undefined}
              style={{ '--chip-color': color } as React.CSSProperties}
              className={'mt-cal-chip' + (isTaskSel ? ' is-task-selected' : '') + (isProjected ? ' is-projected' : '')}
              onPointerDown={(e) => {
                if (isProjected || !desktop || multiSelectMode || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || !editable) return
                e.stopPropagation()
                beginDrag(e, {
                  label: task.title,
                  onDrop: (key) => {
                    if (key.startsWith('day:')) onDropTaskOnDay(task.id, key.slice(4))
                  },
                })
              }}
              onClick={(e) => {
                e.stopPropagation()
                onTaskClick(task, date, dayTaskIds, e)
              }}
            >
              <i className="mt-cal-chip-bar" aria-hidden="true" />
              {clock && <time className="mt-cal-chip-time">{clock}</time>}
              <span className="mt-cal-chip-title">{task.title}</span>
              {(isProjected || task.recurrence) && <Icon name="repeat" size={10} className="shrink-0 text-muted" />}
              {isTaskSel && !wholeSelected && <Icon name="check" size={11} className="shrink-0" />}
            </button>
          )
        })}
        {overflowCount > 0 && (
          <button
            type="button"
            data-cal-more={date}
            className="mt-cal-more"
            onClick={(e) => {
              e.stopPropagation()
              onExpandDay(date)
            }}
          >
            {calendarUpgradeCopy.moreTasks(overflowCount)}
          </button>
        )}
      </div>
      )}
    </div>
  )
}

function MeteorCalendarToolbar({
  scaleMode,
  activeYear,
  anchor,
  today,
  desktop,
  compact,
  weekOnly,
  selection,
  onSwitchScale,
  onStepRange,
  onJumpToday,
}: {
  scaleMode: 'month' | 'year'
  activeYear: string
  anchor: string
  today: string
  desktop: boolean
  compact: boolean
  weekOnly: boolean
  selection: ReturnType<typeof meteorCalendarSelection.use>
  onSwitchScale: (next: 'month' | 'year', nextAnchor?: string) => void
  onStepRange: (dir: -1 | 1) => void
  onJumpToday: () => void
}) {
  const titleText =
    scaleMode === 'year'
      ? calendarUpgradeCopy.yearHeading(activeYear)
      : calendarUpgradeCopy.yearMonthHeading(activeYear, Number(anchor.slice(5, 7)))
  const zoomBtn = scaleMode === 'month' ? (
    <button type="button" className="mt-cal-zoom-btn" data-testid="meteor-calendar-to-year-btn" onClick={() => onSwitchScale('year')}>
      <Icon name="calendar-days" size={14} /><span>{calendarUpgradeCopy.backToYearBtn}</span>
    </button>
  ) : undefined
  return (
    <header className={'mt-cal-toolbar' + (desktop ? '' : ' is-phone')}>
      {desktop ? (
        <div className="mt-cal-title-group">
          <PageHeader kind="day" title={titleText} sticky={false} />
          {zoomBtn}
        </div>
      ) : (
        <PageHeader title={titleText} sticky={false} barActions actions={zoomBtn} />
      )}

      <div className="mt-cal-controls">
        <div className="mt-cal-nav-group" role="group" aria-label={calendarUpgradeCopy.title}>
          <Button variant="ghost" size="sm" icon="chevron-left"
            aria-label={scaleMode === 'year' ? calendarUpgradeCopy.prevYearAria : weekOnly ? calendarUpgradeCopy.prevWeekAria : calendarUpgradeCopy.prevMonthAria}
            onClick={() => onStepRange(-1)} />
          <Button variant="ghost" size="sm" onClick={onJumpToday}>{calendarUpgradeCopy.todayBtn}</Button>
          <Button variant="ghost" size="sm" icon="chevron-right"
            aria-label={scaleMode === 'year' ? calendarUpgradeCopy.nextYearAria : weekOnly ? calendarUpgradeCopy.nextWeekAria : calendarUpgradeCopy.nextMonthAria}
            onClick={() => onStepRange(1)} />
        </div>

        {desktop && !compact && scaleMode === 'month' && (
          <div className="mt-cal-mode-seg" role="group" aria-label={calendarUpgradeCopy.boxModeGroupAria}>
            <button type="button" aria-pressed={selection.boxMode === 'day'}
              onClick={() => meteorCalendarSelection.set({ ...selection, boxMode: 'day' })}>{calendarUpgradeCopy.boxModeDay}</button>
            <button type="button" aria-pressed={selection.boxMode === 'task'}
              onClick={() => meteorCalendarSelection.set({ ...selection, boxMode: 'task' })}>{calendarUpgradeCopy.boxModeTask}</button>
          </div>
        )}

        <button type="button" className={'mt-cal-multiselect-btn' + (selection.multiSelectMode ? ' is-active' : '')}
          aria-pressed={selection.multiSelectMode} data-testid="meteor-calendar-multiselect-btn"
          onClick={() => meteorCalendarSelection.set({ ...selection, multiSelectMode: !selection.multiSelectMode })}>
          <Icon name="check" size={13} />
          {selection.multiSelectMode ? calendarUpgradeCopy.exitMultiSelectBtn : calendarUpgradeCopy.multiSelectBtn}
        </button>

        <div className="mt-cal-mode-seg" role="group" aria-label={calendarUpgradeCopy.viewSwitchGroupAria}>
          {scaleMode === 'year' && <button type="button" aria-pressed="true" onClick={() => onSwitchScale('year')}>{calendarUpgradeCopy.modeYear}</button>}
          <button type="button" aria-pressed={scaleMode === 'month'} onClick={() => onSwitchScale('month')}>{calendarUpgradeCopy.modeMonth}</button>
          <button type="button" aria-pressed={false} onClick={() => navigate({ view: 'week', date: anchor === today ? undefined : anchor })}>{calendarUpgradeCopy.modeWeek}</button>
          <button type="button" aria-pressed={false} onClick={() => navigate({ view: 'day', date: anchor === today ? undefined : anchor })}>{calendarUpgradeCopy.modeDay}</button>
        </div>
      </div>
    </header>
  )
}

function DayAgendaCard({
  heading,
  day,
  tasks,
  projectedKeys,
  selectedDaysSet,
  selectedTasksSet,
  multiSelectMode,
  canEdit,
  onClose,
  gridToggle,
  testId,
  className,
}: {
  heading: string
  day: string
  tasks: Task[]
  projectedKeys: ReadonlySet<string>
  selectedDaysSet: ReadonlySet<string>
  selectedTasksSet: ReadonlySet<string>
  multiSelectMode: boolean
  canEdit: (t: Task) => boolean
  onClose?: () => void
  gridToggle?: { id: string; weekOnly: boolean; onToggle: () => void }
  testId?: string
  className: string
}) {
  const showLeftSelect = multiSelectMode || selectedDaysSet.has(day) || tasks.some((t) => selectedTasksSet.has(t.id))
  const dayTaskIds = tasks.map((x) => x.id)
  return (
    <section className={className} data-testid={testId} aria-label={`${heading} · ${calendarUpgradeCopy.itemCountBadge(tasks.length)}`}>
      <div className="mt-cal-agenda-head">
        <div className="mt-cal-agenda-caption">
          <strong className="text-body font-semibold">{heading}</strong>
          <span className="text-meta text-muted">· {calendarUpgradeCopy.itemCountBadge(tasks.length)}</span>
        </div>
        {onClose ? (
          <Button size="sm" variant="ghost" onClick={onClose}>{calendarUpgradeCopy.collapseBtn}</Button>
        ) : gridToggle && (
          <button
            type="button"
            className="mt-cal-grid-toggle"
            data-testid="meteor-calendar-grid-toggle"
            aria-controls={gridToggle.id}
            aria-expanded={!gridToggle.weekOnly}
            onClick={gridToggle.onToggle}
          >
            <Icon name={gridToggle.weekOnly ? 'chevrons-up-down' : 'chevrons-down-up'} size={14} />
            {gridToggle.weekOnly ? calendarUpgradeCopy.expandMonthGrid : calendarUpgradeCopy.compactMonthGrid}
          </button>
        )}
      </div>
      {tasks.length === 0 ? (
        <p className="mt-2 text-meta text-muted">{calendarUpgradeCopy.noTasksOnSelectedDay}</p>
      ) : (
        <ul className="mt-2.5 space-y-2">
          {tasks.map((t) => {
            const isSel = selectedDaysSet.has(day) || selectedTasksSet.has(t.id)
            const isProjected = projectedKeys.has(`${t.id}@${day}`)
            const clock = chipClockLabel(t.due)
            const editable = canEdit(t)
            return (
              <li
                key={isProjected ? `${t.id}@${day}` : t.id}
                className={'mt-cal-agenda-row' + (isSel ? ' is-selected' : '') + (isProjected ? ' is-projected' : '')}
              >
                {showLeftSelect && (
                  <label className="mt-cal-agenda-select">
                    <input
                      type="checkbox"
                      checked={isSel}
                      aria-label={calendarUpgradeCopy.selectTaskAria(t.title)}
                      onChange={() => toggleCalendarTaskSelection(t.id, day, dayTaskIds, true)}
                    />
                  </label>
                )}
                <button
                  type="button"
                  className="mt-cal-agenda-open"
                  onClick={() =>
                    multiSelectMode
                      ? toggleCalendarTaskSelection(t.id, day, dayTaskIds, true)
                      : setPanelTaskId(t.id)
                  }
                >
                  {clock && <time className="mt-cal-agenda-time">{clock}</time>}
                  <span className="mt-cal-agenda-title">{t.title}</span>
                  {(isProjected || t.recurrence) && (
                    <span className="mt-cal-rec-pill"><Icon name="repeat" size={11} />{r31Copy.projectedTag}</span>
                  )}
                </button>
                {!isProjected && (
                  <button
                    type="button"
                    className="mt-wait-check"
                    data-meteor-check-right=""
                    disabled={!editable}
                    aria-pressed={!!t.completed_at}
                    aria-label={calendarUpgradeCopy.completeTaskAria(t.title)}
                    onClick={() => act(completeWithUndo(t.id, !t.completed_at))}
                  >
                    <span aria-hidden="true" className="mt-wait-check-ring" />
                  </button>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

function useDesktopMarquee(
  desktop: boolean,
  scaleMode: 'month' | 'year',
  boxMode: 'day' | 'task',
) {
  const gridWrapRef = useRef<HTMLDivElement>(null)
  const [marquee, setMarquee] = useState<MarqueeRect | null>(null)
  const startRef = useRef<{ x: number; y: number; additive: boolean; altTaskMode: boolean; active: boolean } | null>(null)

  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    if (!desktop || scaleMode !== 'month' || e.button !== 0) return
    const target = e.target as HTMLElement | null
    if (target?.closest('button,a,input,select,[data-cal-task],[data-cal-more]')) return
    if (!gridWrapRef.current) return
    startRef.current = {
      x: e.clientX,
      y: e.clientY,
      additive: e.metaKey || e.ctrlKey || e.shiftKey,
      altTaskMode: e.altKey,
      active: false,
    }
  }

  function onPointerMove(e: PointerEvent<HTMLDivElement>) {
    const st = startRef.current
    if (!st) return
    if (!st.active && Math.hypot(Math.abs(e.clientX - st.x), Math.abs(e.clientY - st.y)) < 7) return
    if (!st.active) {
      st.active = true
      e.currentTarget.setPointerCapture?.(e.pointerId)
    }
    const rect: MarqueeRect = { x1: st.x, y1: st.y, x2: e.clientX, y2: e.clientY }
    setMarquee(rect)
    const wrap = gridWrapRef.current
    if (!wrap) return
    const box = {
      left: Math.min(rect.x1, rect.x2),
      right: Math.max(rect.x1, rect.x2),
      top: Math.min(rect.y1, rect.y2),
      bottom: Math.max(rect.y1, rect.y2),
    }
    if ((st.altTaskMode ? 'task' : boxMode) === 'day') {
      const hitDays: string[] = []
      wrap.querySelectorAll<HTMLElement>('[data-cal-day]').forEach((el) => {
        if (el.dataset.calDay && rectsIntersect(box, el.getBoundingClientRect())) hitDays.push(el.dataset.calDay)
      })
      applyMarqueeSelection('day', hitDays, [], st.additive)
    } else {
      const hitTasks: string[] = []
      wrap.querySelectorAll<HTMLElement>('[data-cal-task]').forEach((el) => {
        if (el.dataset.calTask && rectsIntersect(box, el.getBoundingClientRect())) hitTasks.push(el.dataset.calTask)
      })
      applyMarqueeSelection('task', [], hitTasks, st.additive)
    }
  }

  function onPointerUp() {
    startRef.current = null
    setMarquee(null)
  }

  return { gridWrapRef, marquee, onPointerDown, onPointerMove, onPointerUp }
}

function MonthGrid({
  id, animStage, activeMonth, compact, desktop, weeks, weekOnly, drag, onKeyboardDay, renderDay,
}: {
  id: string
  animStage: string
  activeMonth: string
  compact: boolean
  desktop: boolean
  weeks: string[][]
  weekOnly: boolean
  drag: ReturnType<typeof useDesktopMarquee>
  onKeyboardDay: (day: string) => void
  renderDay: (day: string) => ReactNode
}) {
  const { gridWrapRef, marquee, onPointerDown, onPointerMove, onPointerUp } = drag
  const label = weekOnly ? calendarUpgradeCopy.weekGridAria(calendarDayHeading(weeks[0][0])) : calendarUpgradeCopy.monthGridAria(activeMonth)

  function handleGridKeys(e: KeyboardEvent<HTMLDivElement>) {
    const date = (e.target as HTMLElement).closest<HTMLElement>('[data-cal-day]')?.dataset.calDay
    if (!date) return
    const dates = weeks.flat()
    const i = dates.indexOf(date)
    if (i < 0) return
    const col = i % 7
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -col, End: 6 - col }[e.key]
    if (step === undefined) return
    e.preventDefault()
    const next = dates[i + step]
    if (!next) return
    onKeyboardDay(next)
    e.currentTarget.querySelector<HTMLElement>(`[data-cal-day="${next}"]`)?.focus()
  }

  return (
    <div ref={gridWrapRef} id={id} className={'mt-cal-month-stage ' + animStage} data-testid="meteor-calendar-month-grid"
      role="grid" aria-label={label} data-calendar-density={weekOnly ? 'week' : 'month'}
      data-drag-id="meteor-calendar-marquee" onKeyDown={desktop ? undefined : handleGridKeys}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
      <div className="mt-cal-weekdays" role="row">
        {weekNames.map((w) => <div key={w} role="columnheader" className="mt-cal-weekday">{desktop && !compact ? calendarUpgradeCopy.weekdayLabel(w) : w}</div>)}
      </div>
      <div className="mt-cal-grid" role="rowgroup">
        {weeks.map((week) => <div key={week[0]} className="mt-cal-grid-row" role="row">{week.map(renderDay)}</div>)}
      </div>
      {marquee && (
        <div className="mt-cal-marquee" aria-hidden="true"
          style={{ /* physical: pointer viewport coordinates */ left: Math.min(marquee.x1, marquee.x2), top: Math.min(marquee.y1, marquee.y2), width: Math.abs(marquee.x2 - marquee.x1), height: Math.abs(marquee.y2 - marquee.y1) }} />
      )}
    </div>
  )
}

function buildProjectedCalendarMap(
  viewedTasks: readonly Task[],
  rawTasks: readonly Task[],
  allLiveTasks: readonly Task[],
  today: string,
  rangeFrom: string,
  rangeTo: string,
  zone: string,
  scaleMode: 'month' | 'year',
): { tasksByDate: Map<string, Task[]>; projectedKeys: Set<string> } {
  const map = new Map<string, Task[]>()
  const seenOnDay = new Set<string>()
  const projKeys = new Set<string>()
  const add = (d: string, vt: Task, isProj: boolean) => {
    const k = `${vt.id}@${d}`
    if (seenOnDay.has(k)) return
    seenOnDay.add(k)
    if (isProj) projKeys.add(k)
    const arr = map.get(d)
    if (arr) arr.push(vt)
    else map.set(d, [vt])
  }
  for (const vt of viewedTasks) {
    const d = vt.due?.date
    if (d) add(d, vt, false)
  }
  const maxPerSeries = scaleMode === 'year' ? 366 : 62
  for (let i = 0; i < rawTasks.length; i++) {
    const raw = rawTasks[i]
    if (!raw.recurrence || raw.series_id || !raw.due || raw.habit_graduated_at != null) continue
    const rule = seriesRule(raw)
    if (!rule) continue
    const base = raw.due
    const dueOn = (dateStr: string): Due => (base.time ? { date: dateStr, time: base.time, ...(base.tz ? { tz: base.tz } : {}) } : { date: dateStr })
    const b = seriesBudget(raw, allLiveTasks, base.date, today)
    const walk = walkOccurrences(
      pieceRule(rule, b),
      base.date,
      today,
      b.taken,
      rangeFrom,
      rangeTo,
      (dStr) => localDueOf(dueOn(dStr), zone).date,
      b.except,
      maxPerSeries,
    )
    const vt = viewedTasks[i]
    for (const occ of walk.dates) {
      const seen = localDueOf(dueOn(occ), zone)
      if (seen.date >= rangeFrom && seen.date <= rangeTo) add(seen.date, vt, true)
    }
  }
  for (const list of map.values()) {
    list.sort((a, b) => (a.due?.time ?? '99:99').localeCompare(b.due?.time ?? '99:99') || a.position - b.position)
  }
  return { tasksByDate: map, projectedKeys: projKeys }
}

export default function MeteorCalendarView({ date }: { date?: string }) {
  const today = logicalToday()
  const zone = viewerZone()
  const desktop = useMediaQuery(DESKTOP_HEADER_QUERY)
  const panelOpen = !!usePanel()
  const theme = useLook()
  const selection = meteorCalendarSelection.use()

  const [anchor, setAnchor] = useState(() => date ?? today)
  const [agendaDay, setAgendaDay] = useState<string | null>(() => selection.selectedDays[0] ?? null)
  const [keyboardDay, setKeyboardDay] = useState<string | null>(null)
  const [compactMonth, setCompactMonth] = useState(false)
  const monthGridId = useId()
  const [scaleMode, setScaleMode] = useState<'month' | 'year'>('month')
  const [animStage, setAnimStage] = useState<string>('is-settled')
  const [lastClickedDay, setLastClickedDay] = useState<string | null>(null)
  const [expandedDay, setExpandedDay] = useState<string | null>(null)
  const [gridWidth, setGridWidth] = useState(0)
  const compact = !desktop || panelOpen || (gridWidth > 0 && gridWidth < 680)
  const weekOnly = !desktop && scaleMode === 'month' && compactMonth
  const drag = useDesktopMarquee(desktop, scaleMode, compact ? 'day' : selection.boxMode)
  const { gridWrapRef } = drag

  useEffect(() => {
    const el = gridWrapRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width ?? 0
      if (w > 0) setGridWidth(Math.round(w))
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [gridWrapRef, scaleMode])

  useEffect(() => {
    if (date && date !== anchor) {
      setAnchor(date)
      setAgendaDay(date)
      setKeyboardDay(null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- sync external route date changes
  }, [date])

  const liveTasks = useCalendarLiveTasks()
  const projectsLoaded = useProjectsLoaded()
  const labels = useLabels()
  const memberships = useMembershipMap()

  const activeYear = anchor.slice(0, 4)
  const activeMonth = anchor.slice(0, 7)
  const monthGridDates = useMemo(() => monthDays(`${activeMonth}-01`), [activeMonth])
  const focusedPhoneDay = agendaDay && (weekOnly || monthGridDates.includes(agendaDay)) ? agendaDay : anchor
  const displayedWeeks = useMemo(() => {
    if (weekOnly) return [weekDays(focusedPhoneDay)]
    return Array.from({ length: monthGridDates.length / 7 }, (_, i) => monthGridDates.slice(i * 7, i * 7 + 7))
  }, [focusedPhoneDay, monthGridDates, weekOnly])
  const displayedDates = displayedWeeks.flat()
  const keyboardEntry = keyboardDay && displayedDates.includes(keyboardDay) ? keyboardDay : focusedPhoneDay
  const rangeFrom = scaleMode === 'year' ? `${activeYear}-01-01` : monthGridDates[0]
  const rangeTo = scaleMode === 'year' ? `${activeYear}-12-31` : monthGridDates[monthGridDates.length - 1]

  const allLiveTasks = useMemo(() => liveTasks ?? [], [liveTasks])
  const rawTasks = useMemo(
    () => allLiveTasks.filter((t) => !t.deleted_at && !t.skipped && !t.completed_at),
    [allLiveTasks],
  )
  const rawMap = useMemo(() => new Map(rawTasks.map((t) => [t.id, t])), [rawTasks])
  const viewedTasks = useMemo(() => rawTasks.map((t) => viewedTask(t, zone)), [rawTasks, zone])
  const { tasksByDate, projectedKeys } = useMemo(
    () => buildProjectedCalendarMap(viewedTasks, rawTasks, allLiveTasks, today, rangeFrom, rangeTo, zone, scaleMode),
    [viewedTasks, rawTasks, allLiveTasks, today, rangeFrom, rangeTo, zone, scaleMode],
  )

  const labelById = useMemo(() => new Map(labels.map((l) => [l.id, l])), [labels])
  const projectById = useMemo(() => new Map((projectsLoaded ?? []).map((p) => [p.id, p])), [projectsLoaded])
  const selectedDaysSet = useMemo(() => new Set(selection.selectedDays), [selection.selectedDays])
  const selectedTasksSet = useMemo(() => new Set(selection.selectedTaskIds), [selection.selectedTaskIds])

  useEffect(() => {
    setCalendarVisibleRange(rangeFrom, rangeTo)
  }, [rangeFrom, rangeTo])

  const canEdit = useCallback(
    (task: Task) => {
      const raw = rawMap.get(task.id) ?? task
      return canEditTask(raw, memberships)
    },
    [rawMap, memberships],
  )

  const dropTaskOnDay = useCallback(
    (taskId: string, targetDate: string) => {
      const raw = rawMap.get(taskId)
      const vt = viewedTasks.find((x) => x.id === taskId)
      if (!raw || !vt || vt.due?.date === targetDate || !canEditTask(raw, memberships)) return
      act(
        setDueWithUndo(
          taskId,
          dueFromView(raw.due, { date: targetDate, ...(vt.due?.time ? { time: vt.due.time } : {}) }, zone),
        ),
      )
    },
    [rawMap, viewedTasks, memberships, zone],
  )

  function switchWithSmoothTransition(nextScale: 'month' | 'year', nextAnchor?: string) {
    const reduced =
      typeof window !== 'undefined' &&
      (document.documentElement.dataset.motion === 'none' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
    if (nextAnchor) {
      setAnchor(nextAnchor)
      setAgendaDay(nextAnchor)
      setKeyboardDay(null)
      navigate({ view: 'month', date: nextAnchor === today ? undefined : nextAnchor }, { replace: true })
    }
    if (nextScale === 'year') setCompactMonth(false)
    if (reduced) {
      setScaleMode(nextScale)
      setAnimStage('is-settled')
      return
    }
    setAnimStage(nextScale === 'month' ? 'is-zooming-in' : 'is-zooming-out')
    setScaleMode(nextScale)
    window.setTimeout(() => setAnimStage('is-settled'), 240)
  }

  function stepRange(dir: -1 | 1) {
    const next =
      scaleMode === 'year' ? `${Number(activeYear) + dir}-${anchor.slice(5, 10)}`
      : weekOnly ? addDaysISO(focusedPhoneDay, dir * 7)
      : moveMonth(anchor, dir)
    setAnchor(next)
    setAgendaDay(next)
    setKeyboardDay(null)
    navigate({ view: 'month', date: next === today ? undefined : next }, { replace: true })
  }

  function handleDayClick(d: string, e: DayModifiers) {
    const additive = e.metaKey || e.ctrlKey
    const range = e.shiftKey ? lastClickedDay : null
    toggleWholeDaySelection(d, additive, range)
    setLastClickedDay(d)
    setAgendaDay(d)
    setKeyboardDay(d)
  }

  function handleTaskClick(task: Task, d: string, dayTaskIds: string[], e: MouseEvent) {
    const additive = e.metaKey || e.ctrlKey || e.shiftKey
    if (selection.multiSelectMode || additive || selection.boxMode === 'task') {
      toggleCalendarTaskSelection(task.id, d, dayTaskIds, additive || selection.multiSelectMode)
      return
    }
    setPanelTaskId(task.id)
  }

  const expandedTasks = expandedDay ? (tasksByDate.get(expandedDay) ?? []) : []
  return (
    <PageBody
      width="full"
      className="meteor-ui mt-cal-page flex flex-col pb-44"
      data-meteor-mode={theme.mode}
      style={meteorStyle(theme)}
      data-testid="meteor-calendar-view"
    >
      <MeteorCalendarToolbar
        scaleMode={scaleMode}
        activeYear={activeYear}
        anchor={anchor}
        today={today}
        desktop={desktop}
        compact={compact}
        weekOnly={weekOnly}
        selection={selection}
        onSwitchScale={switchWithSmoothTransition}
        onStepRange={stepRange}
        onJumpToday={() => {
          closePanel()
          setAnchor(today)
          setAgendaDay(today)
          setKeyboardDay(null)
          if (scaleMode === 'year') switchWithSmoothTransition('month', today)
          else navigate({ view: 'month' }, { replace: true })
        }}
      />

      {scaleMode === 'year' ? (
        <YearOverviewGrid year={activeYear} activeMonth={activeMonth} today={today} tasksByDate={tasksByDate}
          selectedDaysSet={selectedDaysSet} selectedTasksSet={selectedTasksSet} animStage={animStage}
          onPickMonth={(ym) => switchWithSmoothTransition('month', ym === today.slice(0, 7) ? today : `${ym}-01`)} />
      ) : (
        <MonthGrid id={monthGridId} animStage={animStage} activeMonth={activeMonth} compact={compact} desktop={desktop}
          weeks={displayedWeeks} weekOnly={weekOnly} drag={drag} onKeyboardDay={setKeyboardDay}
          renderDay={(d) => (
            <MonthDayCell key={d} date={d} inMonth={d.slice(0, 7) === activeMonth} isToday={d === today}
              dayTasks={tasksByDate.get(d) ?? []} projectedKeys={projectedKeys} wholeSelected={selectedDaysSet.has(d)} selectedTaskIds={selectedTasksSet}
              agendaFocused={compact && d === focusedPhoneDay} keyboardEntry={d === keyboardEntry}
              multiSelectMode={selection.multiSelectMode} desktop={desktop} compact={compact} labelById={labelById} projectById={projectById}
              canEdit={canEdit} onDayClick={handleDayClick} onTaskClick={handleTaskClick}
              onDropTaskOnDay={dropTaskOnDay} onExpandDay={setExpandedDay} />
          )} />
      )}

      {expandedDay && (
        <DayAgendaCard heading={calendarDayHeading(expandedDay)} day={expandedDay} tasks={expandedTasks}
          projectedKeys={projectedKeys}
          selectedDaysSet={selectedDaysSet} selectedTasksSet={selectedTasksSet}
          multiSelectMode={selection.multiSelectMode} canEdit={canEdit}
          onClose={() => setExpandedDay(null)}
          testId="meteor-calendar-day-drawer" className="mt-cal-day-drawer" />
      )}
      {compact && !expandedDay && scaleMode === 'month' && (
        <DayAgendaCard heading={calendarDayHeading(focusedPhoneDay)} day={focusedPhoneDay} tasks={tasksByDate.get(focusedPhoneDay) ?? []}
          projectedKeys={projectedKeys}
          selectedDaysSet={selectedDaysSet} selectedTasksSet={selectedTasksSet}
          multiSelectMode={selection.multiSelectMode} canEdit={canEdit}
          gridToggle={desktop ? undefined : {
            id: monthGridId,
            weekOnly,
            onToggle: () => {
              setKeyboardDay(null)
              if (weekOnly && focusedPhoneDay.slice(0, 7) !== activeMonth) {
                setAnchor(focusedPhoneDay)
                navigate({ view: 'month', date: focusedPhoneDay === today ? undefined : focusedPhoneDay }, { replace: true })
              }
              if (!weekOnly) setAgendaDay(focusedPhoneDay)
              setCompactMonth(!weekOnly)
            },
          }}
          className="mt-cal-phone-agenda" />
      )}
    </PageBody>
  )
}

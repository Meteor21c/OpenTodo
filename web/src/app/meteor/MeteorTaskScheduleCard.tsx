// Meteor Task Schedule & Waitlist card: Chinese planned date (with YearMonthPicker
// & quick chips), wall-clock time without English timezone suffixes, Chinese repeat
// presets, optional deadline, and one-tap bidirectional switching with Eisenhower
// 4-quadrant Waitlist categories (meteor-task-detail-and-subpages).
import { useState } from 'react'
import { addDaysISO, dueFromView, localDueOf, logicalToday, viewerZone } from '../../lib/dates'
import { compactDate, dayIndex, weekNames } from '../../lib/meteorAgenda'
import { useMeteorPrefs } from '../../lib/meteorPrefs'
import {
  allWaitCategories,
  moveTaskToWaitlist,
  resolveWaitGroupId,
  scheduleWaitlistTask,
  setTaskWaitGroup,
} from '../../lib/meteorWaitlist'
import type { Task } from '../../lib/types'
import { deadlineUndoable, recurrenceUndoable } from '../../lib/undoActions'
import { Icon } from '../../ui'
import { act } from '../actionError'
import { showBulkToast } from '../bulk/toastStore'
import { setDueWithUndo } from '../undoable'
import { taskDetailCopy } from './meteorTaskDetailCopy'
import { YearMonthPicker } from './YearMonthPicker'

const REPEAT_PRESETS = [
  { value: '', label: taskDetailCopy.repeatNone },
  { value: 'every day', label: taskDetailCopy.repeatDaily },
  { value: 'every weekday', label: taskDetailCopy.repeatWeekday },
  { value: 'every week', label: taskDetailCopy.repeatWeekly },
  { value: 'every month', label: taskDetailCopy.repeatMonthly },
  { value: 'every year', label: taskDetailCopy.repeatYearly },
] as const

function nextMonday(fromIso: string): string {
  const idx = dayIndex(fromIso)
  const delta = idx === 0 ? 7 : 7 - idx
  return addDaysISO(fromIso, delta)
}

function normalizeRepeatPreset(rule: string | null | undefined): string {
  const clean = (rule ?? '').trim().toLowerCase()
  if (!clean) return ''
  if (clean === 'daily' || clean === 'every day') return 'every day'
  if (clean === 'every weekday' || clean === 'weekdays') return 'every weekday'
  if (clean === 'weekly' || clean === 'every week') return 'every week'
  if (clean === 'monthly' || clean === 'every month') return 'every month'
  if (clean === 'yearly' || clean === 'annually' || clean === 'every year') return 'every year'
  return clean
}

function formatChineseDueSummary(date: string, time: string | undefined, today: string): string {
  const tomorrow = addDaysISO(today, 1)
  const dayWord =
    date === today
      ? taskDetailCopy.quickToday
      : date === tomorrow
        ? taskDetailCopy.quickTomorrow
        : `${compactDate(date)} 周${weekNames[dayIndex(date)]}`
  return `${dayWord} · ${time || taskDetailCopy.allDayBadge}`
}

export default function MeteorTaskScheduleCard({
  task,
  readOnly,
}: {
  task: Task
  readOnly: boolean
}) {
  const today = logicalToday()
  const tomorrow = addDaysISO(today, 1)
  const monday = nextMonday(today)
  const zone = viewerZone()
  const prefs = useMeteorPrefs()
  const waitCategories = allWaitCategories(prefs)
  const activeWaitGroup = resolveWaitGroupId(task.wait_group, prefs)

  const localDue = localDueOf(task.due, zone)
  const hasDue = !!localDue?.date
  const dueDate = localDue?.date ?? ''
  const dueTime = localDue?.time ?? ''

  const [showYm, setShowYm] = useState(false)
  const [showDeadlineInput, setShowDeadlineInput] = useState(false)

  const rawRule = task.recurrence ?? ''
  const normalizedRule = normalizeRepeatPreset(rawRule)
  const isKnownPreset = REPEAT_PRESETS.some((p) => p.value === normalizedRule)

  function applyDate(nextDate: string, keepTime = dueTime) {
    if (!nextDate || readOnly) return
    const nextDue = dueFromView(task.due, { date: nextDate, ...(keepTime ? { time: keepTime } : {}) }, zone)
    if (!nextDue) return
    if (!hasDue) {
      act(scheduleWaitlistTask(task.id, nextDue).then(() => showBulkToast(taskDetailCopy.scheduledToast, null)))
      return
    }
    act(setDueWithUndo(task.id, nextDue))
  }

  function applyTime(nextTime: string) {
    if (!dueDate || readOnly) return
    const nextDue = dueFromView(task.due, { date: dueDate, ...(nextTime ? { time: nextTime } : {}) }, zone)
    act(setDueWithUndo(task.id, nextDue))
  }

  function moveBackToWaitlist() {
    if (readOnly) return
    setShowYm(false)
    act(
      moveTaskToWaitlist(task.id, activeWaitGroup).then(() =>
        showBulkToast(taskDetailCopy.movedToWaitlistToast, null),
      ),
    )
  }

  function changeRepeat(nextVal: string) {
    if (readOnly) return
    act(recurrenceUndoable(task.id, nextVal || null, { today }))
  }

  function changeDeadline(nextDeadline: string | null) {
    if (readOnly) return
    act(deadlineUndoable(task.id, nextDeadline || null))
    if (!nextDeadline) setShowDeadlineInput(false)
  }

  const deadlineShown = !!task.deadline || showDeadlineInput

  return (
    <section className="mt-td-card" data-testid="meteor-task-schedule-card" aria-label={hasDue ? taskDetailCopy.scheduleCardTitle : taskDetailCopy.waitlistCardTitle}>
      <div className="mt-td-card-head">
        <span className="mt-td-card-title">
          <Icon name={hasDue ? 'calendar-days' : 'inbox'} size={15} />
          <strong>{hasDue ? taskDetailCopy.scheduleCardTitle : taskDetailCopy.waitlistCardTitle}</strong>
        </span>
        {hasDue ? (
          <div className="mt-td-head-end">
            <span className={'mt-td-badge' + (dueDate < today && !task.completed_at ? ' is-overdue' : '')}>
              {formatChineseDueSummary(dueDate, dueTime, today)}
            </span>
            {!readOnly && !task.recurrence && (
              <button
                type="button"
                className="mt-td-pill-btn"
                data-testid="meteor-detail-to-waitlist"
                onClick={moveBackToWaitlist}
              >
                {taskDetailCopy.moveToWaitlistBtn}
              </button>
            )}
          </div>
        ) : (
          !readOnly && (
            <button
              type="button"
              className="mt-td-pill-btn is-accent"
              data-testid="meteor-detail-schedule-now"
              onClick={() => applyDate(today, '')}
            >
              <Icon name="calendar-days" size={13} />
              {taskDetailCopy.scheduleDateBtn}
            </button>
          )
        )}
      </div>

      {hasDue ? (
        <div className="mt-td-stack">
          {!readOnly && (
            <div className="mt-chip-row">
              <button type="button" className="mt-chip" aria-pressed={dueDate === today} onClick={() => applyDate(today)}>
                {taskDetailCopy.quickToday}
              </button>
              <button type="button" className="mt-chip" aria-pressed={dueDate === tomorrow} onClick={() => applyDate(tomorrow)}>
                {taskDetailCopy.quickTomorrow}
              </button>
              <button type="button" className="mt-chip" aria-pressed={dueDate === monday} onClick={() => applyDate(monday)}>
                {taskDetailCopy.quickNextWeek}
              </button>
              <button type="button" className="mt-chip" aria-expanded={showYm} onClick={() => setShowYm((v) => !v)}>
                <Icon name="calendar-days" size={12} />
                {taskDetailCopy.ymFastPick}
              </button>
            </div>
          )}

          {showYm && !readOnly && (
            <YearMonthPicker
              day={dueDate || today}
              today={today}
              compact
              onPick={(picked) => {
                applyDate(picked)
                setShowYm(false)
              }}
              onClose={() => setShowYm(false)}
            />
          )}

          <div className="mt-td-datetime-row">
            <input
              type="date"
              disabled={readOnly}
              value={dueDate}
              aria-label={taskDetailCopy.plannedDateAria}
              className="mt-td-input"
              onChange={(e) => applyDate(e.target.value)}
            />
            <input
              type="time"
              disabled={readOnly}
              value={dueTime}
              aria-label={taskDetailCopy.plannedTimeAria}
              className="mt-td-input"
              onChange={(e) => applyTime(e.target.value)}
            />
            {dueTime && !readOnly && (
              <button type="button" className="mt-chip" onClick={() => applyTime('')}>
                {taskDetailCopy.clearTimeAllDay}
              </button>
            )}
          </div>

          <div className="mt-td-field-row">
            <span className="mt-td-field-label">
              <Icon name="repeat" size={13} />
              {taskDetailCopy.repeatLabel}
            </span>
            <select
              disabled={readOnly}
              aria-label={taskDetailCopy.repeatLabel}
              value={isKnownPreset ? normalizedRule : rawRule}
              className="mt-td-select"
              onChange={(e) => changeRepeat(e.target.value)}
            >
              {!isKnownPreset && rawRule && (
                <option value={rawRule}>{taskDetailCopy.repeatCustomPrefix}{rawRule}</option>
              )}
              {REPEAT_PRESETS.map((opt) => (
                <option key={opt.value || 'none'} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      ) : (
        <div className="mt-rem-wait" role="radiogroup" aria-label={taskDetailCopy.waitlistCardTitle} data-testid="meteor-detail-waitgroup">
          {waitCategories.map((cat) => {
            const chosen = activeWaitGroup === cat.id
            return (
              <button
                key={cat.id}
                type="button"
                role="radio"
                disabled={readOnly}
                aria-checked={chosen}
                data-wait-color={cat.color}
                className={'mt-wait-pill' + (chosen ? ' is-active' : '')}
                onClick={() => act(setTaskWaitGroup(task.id, cat.id))}
              >
                <i className="mt-wait-dot" aria-hidden="true" />
                <span>{cat.name}</span>
              </button>
            )
          })}
        </div>
      )}

      <div className="mt-td-subrow">
        {deadlineShown ? (
          <div className="mt-td-field-row">
            <span className="mt-td-field-label">
              <Icon name="hourglass" size={13} />
              {taskDetailCopy.deadlineLabel}
            </span>
            <div className="mt-td-inline-controls">
              <input
                type="date"
                disabled={readOnly}
                value={task.deadline ?? ''}
                aria-label={taskDetailCopy.deadlineLabel}
                className="mt-td-input"
                onChange={(e) => changeDeadline(e.target.value || null)}
              />
              {!readOnly && (
                <button
                  type="button"
                  className="mt-td-icon-pill"
                  aria-label={taskDetailCopy.clearDeadlineAria}
                  onClick={() => changeDeadline(null)}
                >
                  <Icon name="x" size={13} />
                </button>
              )}
            </div>
          </div>
        ) : (
          !readOnly && (
            <button type="button" className="mt-td-quiet-add" onClick={() => setShowDeadlineInput(true)}>
              <Icon name="hourglass" size={13} />
              {taskDetailCopy.addDeadlineBtn}
            </button>
          )
        )}
      </div>
    </section>
  )
}

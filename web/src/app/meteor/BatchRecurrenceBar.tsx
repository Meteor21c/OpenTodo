// Batch timetable / recurring schedule controls displayed atop capture review
// cards whenever repeating drafts (or multi-item schedules) are extracted:
// aligns Week 1 Monday (preserving odd/even week parity), switches all repeating
// items between open-ended / N weeks / explicit end date, and batch-sets relative
// reminders so every future occurrence rings automatically.
import { useMemo, useState } from 'react'
import { addDaysISO, logicalToday } from '../../lib/dates'
import {
  alignDueToStartWeek,
  buildCanonicalRecurrence,
  endDateForWeeks,
  rewriteRecurrenceEnd,
  weekMondayOf,
} from '../../lib/meteorRecurrence'
import type { CaptureTask } from '../../meteor/parse'
import { Icon } from '../../ui'
import { r31Copy } from './r31Copy'

const WEEK_PRESETS = [8, 12, 16, 18] as const

export default function BatchRecurrenceBar({
  tasks,
  busy,
  onRevise,
}: {
  tasks: readonly CaptureTask[]
  busy: boolean
  onRevise: (next: CaptureTask[]) => void
}) {
  const recurringTasks = useMemo(() => tasks.filter((t) => !!t.recurrence?.trim()), [tasks])
  const oddCount = useMemo(() => recurringTasks.filter((t) => t.weekParity === 'odd').length, [recurringTasks])
  const evenCount = useMemo(() => recurringTasks.filter((t) => t.weekParity === 'even').length, [recurringTasks])

  const defaultStartMonday = useMemo(() => {
    const dated = recurringTasks
      .map((t) => ({ d: t.due.slice(0, 10), parity: t.weekParity ?? 'all' }))
      .filter((x) => /^\d{4}-\d\d-\d\d$/.test(x.d))
      .sort((a, b) => a.d.localeCompare(b.d))
    if (!dated.length) return weekMondayOf(logicalToday())
    const earliest = weekMondayOf(dated[0].d)
    // When every recurring draft is even-week-only (starts in Week 2), Week 1 Monday
    // sits one week earlier so week-span presets count from semester Week 1 without
    // pushing even-week start dates forward.
    return dated.every((x) => x.parity === 'even') ? addDaysISO(earliest, -7) : earliest
  }, [recurringTasks])

  const [startMonday, setStartMonday] = useState(defaultStartMonday)
  const [spanMode, setSpanMode] = useState<'forever' | 'weeks' | 'until'>('forever')
  const [weeks, setWeeks] = useState<number>(16)
  const [customUntil, setCustomUntil] = useState(() => endDateForWeeks(defaultStartMonday, 16))
  const [batchUrgent, setBatchUrgent] = useState(false)

  // Show a subtle one-tap converter when >= 2 dated tasks exist with no recurrence yet (e.g. plain pasted timetable)
  if (recurringTasks.length === 0) {
    const datedCount = tasks.filter((t) => /^\d{4}-\d\d-\d\d/.test(t.due)).length
    if (datedCount < 2) return null
    return (
      <div className="mt-batch-rec is-collapsed" data-testid="meteor-batch-recurrence-toggle">
        <button
          type="button"
          className="mt-chip"
          disabled={busy}
          onClick={() => {
            onRevise(
              tasks.map((t) => {
                if (!/^\d{4}-\d\d-\d\d/.test(t.due)) return t
                const rule = buildCanonicalRecurrence(
                  { frequency: 'weekly', weekdays: [], endMode: 'forever', until: '', count: 16 },
                  t.due.slice(0, 10),
                )
                return rule ? { ...t, recurrence: rule, weekParity: 'all', reminderAt: undefined } : t
              }),
            )
          }}
        >
          <Icon name="repeat" size={13} />
          {r31Copy.batchConvertAllWeekly}
        </button>
      </div>
    )
  }

  // Only shift individual `due` dates when the user explicitly changes Week 1 Monday.
  // Changing the span (`forever` / `N weeks` / explicit `until` date) MUST preserve
  // every task's existing first occurrence date (including even-week-only classes).
  function applyStartAndSpan(
    nextMonday: string,
    nextMode: 'forever' | 'weeks' | 'until',
    nextWeeks: number,
    nextUntil: string,
    realignStart: boolean,
  ) {
    const cleanMonday = /^\d{4}-\d\d-\d\d$/.test(nextMonday) ? weekMondayOf(nextMonday) : startMonday
    const resolvedUntil = nextMode === 'weeks' ? endDateForWeeks(cleanMonday, nextWeeks) : nextUntil
    onRevise(
      tasks.map((t) => {
        if (!t.recurrence?.trim()) return t
        const nextDue = realignStart ? alignDueToStartWeek(t.due, cleanMonday, t.weekParity ?? 'all') : t.due
        const nextRec = rewriteRecurrenceEnd(
          t.recurrence,
          nextMode === 'forever' ? { mode: 'forever' } : { mode: 'until', until: resolvedUntil },
        )
        return {
          ...t,
          due: nextDue,
          recurrence: nextRec ?? t.recurrence,
        }
      }),
    )
  }

  function applyBatchReminder(minutes: number | null, urgent: boolean) {
    setBatchUrgent(urgent)
    onRevise(
      tasks.map((t) => {
        if (!t.recurrence?.trim()) return t
        return {
          ...t,
          reminderMinutes: minutes,
          reminderAt: undefined,
          urgent: minutes !== null && urgent,
        }
      }),
    )
  }

  return (
    <section className="mt-batch-rec" data-testid="meteor-batch-recurrence" aria-label={r31Copy.batchTitle}>
      <div className="mt-batch-rec-head">
        <strong>
          <Icon name="repeat" size={14} />
          {r31Copy.batchTitle}
        </strong>
        <span>{r31Copy.batchSummary(recurringTasks.length, oddCount, evenCount)}</span>
      </div>

      <div className="mt-batch-rec-row">
        <label className="mt-batch-rec-field">
          <span>{r31Copy.batchStartMondayLabel}</span>
          <input
            type="date"
            disabled={busy}
            aria-label={r31Copy.batchStartMondayAria}
            className="mt-td-input"
            value={startMonday}
            onChange={(e) => {
              if (!e.target.value) return
              const mon = weekMondayOf(e.target.value)
              setStartMonday(mon)
              const nextUntil = spanMode === 'weeks' ? endDateForWeeks(mon, weeks) : customUntil
              if (spanMode === 'weeks') setCustomUntil(nextUntil)
              applyStartAndSpan(mon, spanMode, weeks, nextUntil, true)
            }}
          />
        </label>
      </div>

      <div className="mt-batch-rec-row">
        <span className="mt-batch-rec-lbl">{r31Copy.batchSpanLabel}</span>
        <div className="mt-chip-row">
          <button
            type="button"
            className={'mt-chip' + (spanMode === 'forever' ? ' is-primary' : '')}
            disabled={busy}
            aria-pressed={spanMode === 'forever'}
            onClick={() => {
              setSpanMode('forever')
              applyStartAndSpan(startMonday, 'forever', weeks, customUntil, false)
            }}
          >
            {r31Copy.batchForeverBtn}
          </button>
          {WEEK_PRESETS.map((w) => (
            <button
              key={w}
              type="button"
              className={'mt-chip' + (spanMode === 'weeks' && weeks === w ? ' is-primary' : '')}
              disabled={busy}
              aria-pressed={spanMode === 'weeks' && weeks === w}
              data-batch-weeks={w}
              onClick={() => {
                setSpanMode('weeks')
                setWeeks(w)
                const u = endDateForWeeks(startMonday, w)
                setCustomUntil(u)
                applyStartAndSpan(startMonday, 'weeks', w, u, false)
              }}
            >
              {r31Copy.batchWeeksPreset(w)}
            </button>
          ))}
          <label className="mt-batch-weeks-custom">
            <input
              type="number"
              min={1}
              max={104}
              disabled={busy}
              aria-label={r31Copy.batchCustomWeeksAria}
              value={weeks}
              onChange={(e) => {
                const n = Math.max(1, Math.min(104, Number(e.target.value) || 1))
                setWeeks(n)
                setSpanMode('weeks')
                const u = endDateForWeeks(startMonday, n)
                setCustomUntil(u)
                applyStartAndSpan(startMonday, 'weeks', n, u, false)
              }}
            />
            <span>{r31Copy.batchWeeksUnit}</span>
          </label>
          <input
            type="date"
            disabled={busy}
            aria-label={r31Copy.batchUntilAria}
            className="mt-td-input"
            value={customUntil}
            onChange={(e) => {
              if (!e.target.value) return
              setSpanMode('until')
              setCustomUntil(e.target.value)
              applyStartAndSpan(startMonday, 'until', weeks, e.target.value, false)
            }}
          />
        </div>
      </div>

      <div className="mt-batch-rec-row">
        <span className="mt-batch-rec-lbl">{r31Copy.batchReminderLabel}</span>
        <div className="mt-chip-row">
          <button type="button" className="mt-chip" disabled={busy} onClick={() => applyBatchReminder(null, false)}>
            {r31Copy.batchRemOff}
          </button>
          <button type="button" className="mt-chip" disabled={busy} onClick={() => applyBatchReminder(0, batchUrgent)}>
            {r31Copy.batchRemAtTime}
          </button>
          <button type="button" className="mt-chip" disabled={busy} onClick={() => applyBatchReminder(10, batchUrgent)}>
            {r31Copy.batchRem10}
          </button>
          <button type="button" className="mt-chip" disabled={busy} data-batch-rem="15" onClick={() => applyBatchReminder(15, batchUrgent)}>
            {r31Copy.batchRem15}
          </button>
          <button type="button" className="mt-chip" disabled={busy} onClick={() => applyBatchReminder(30, batchUrgent)}>
            {r31Copy.batchRem30}
          </button>
          <button
            type="button"
            className={'mt-chip' + (batchUrgent ? ' is-primary' : '')}
            disabled={busy}
            aria-pressed={batchUrgent}
            onClick={() => {
              const nextUrgent = !batchUrgent
              setBatchUrgent(nextUrgent)
              onRevise(
                tasks.map((t) => {
                  if (!t.recurrence?.trim()) return t
                  const lead = t.reminderMinutes ?? 15
                  return { ...t, reminderMinutes: lead, reminderAt: undefined, urgent: nextUrgent }
                }),
              )
            }}
          >
            <Icon name={batchUrgent ? 'alarm-clock' : 'bell'} size={12} />
            {batchUrgent ? r31Copy.batchRemUrgent : r31Copy.batchRemNormal}
          </button>
        </div>
      </div>
    </section>
  )
}

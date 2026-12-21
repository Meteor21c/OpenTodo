import * as words from './messages'
import * as smart from './smartMessages'
import { useMemo, useState } from 'react'
import { addDaysISO, dueFromView, localDueOf } from '../../lib/dates'
import { compactDate, weekNames } from '../../lib/meteorAgenda'
import {
  applyReschedulePreview,
  computeReschedulePreview,
  type ReschedulePreview,
  type RescheduleRow,
} from '../../lib/meteorLinks'
import type { WeekendPolicy } from '../../lib/meteorPrefs'
import type { Membership, Task } from '../../lib/types'
import { Field, Icon, Input } from '../../ui'
import { showBulkToast } from '../bulk/toastStore'
import { Orb, PhoneSheet } from './Elements'

function formatRowDay(date: string | null, time: string): string {
  if (!date) return words.noTime
  const base = compactDate(date)
  return time ? base + ' ' + time : base
}

export function ReschedulePreviewList({
  preview,
  onChange,
  compact = false,
  disabled = false,
}: {
  preview: ReschedulePreview
  onChange: (next: ReschedulePreview) => void
  compact?: boolean
  disabled?: boolean
}) {
  const displayRows = compact ? preview.rows.filter(r => r.kind !== 'anchor') : preview.rows
  if (!displayRows.length) return null

  function patchRow(taskId: string, patch: Partial<RescheduleRow>) {
    onChange({
      ...preview,
      rows: preview.rows.map(r => r.taskId === taskId ? { ...r, ...patch } : r),
    })
  }

  return (
    <div className={'mt-cascade' + (compact ? ' is-compact' : '')} data-testid="meteor-reschedule-list">
      {compact && (
        <div className="mt-cascade-head">
          <Icon name="waypoints" size={14} />
          <span>{smart.reschedulePreviewHeading}</span>
        </div>
      )}
      {displayRows.map(row => {
        const effDate = row.weekendPrompt && row.shiftWeekendEarly ? row.weekendPrompt.prevWorkday : row.newDate
        const changed = !!effDate && effDate !== row.oldDate
        const weekendDay = row.weekendPrompt ? weekNames[row.weekendPrompt.weekday] : ''
        const iconName =
          row.kind === 'anchor' ? 'calendar-sync' :
          row.kind === 'fixed' ? 'lock' :
          row.kind === 'waiting' ? (row.clearWaiting ? 'circle-check-big' : 'hourglass') :
          row.kind === 'move' ? 'calendar-clock' : 'clock'

        return (
          <div key={row.taskId} className={'mt-cascade-row is-' + row.kind + (row.clearWaiting ? ' is-cleared' : '') + (row.kind === 'move' && !row.included ? ' is-excluded' : '')}>
            <span className="mt-cascade-icon"><Icon name={iconName} size={15} /></span>
            <div className="mt-cascade-main">
              <strong>{row.title}</strong>
              <span className="mt-cascade-rule">
                {row.kind === 'waiting' && row.waitingText ? smart.waitingTag(row.waitingText) : row.ruleLabel}
              </span>
              {row.warning && <span className="mt-late">{row.warning}</span>}
              {row.kind === 'skipped_done' && <span className="mt-cascade-skip">{smart.rescheduleSkippedDone}</span>}
              {row.kind === 'skipped_readonly' && <span className="mt-cascade-skip">{smart.rescheduleSkippedReadonly}</span>}
              {row.kind === 'skipped_series' && <span className="mt-cascade-skip">{smart.rescheduleSkippedSeries}</span>}
            </div>
            <div className="mt-cascade-val">
              {row.kind === 'fixed' ? (
                <>
                  <b>{formatRowDay(row.oldDate, row.oldTime)}</b>
                  <small><Icon name="lock" size={12} />{smart.rescheduleFixedTag}</small>
                </>
              ) : row.kind === 'waiting' ? (
                <label className="mt-cascade-check">
                  <input
                    type="checkbox"
                    checked={!!row.clearWaiting}
                    disabled={disabled}
                    onChange={e => patchRow(row.taskId, { clearWaiting: e.target.checked })}
                  />
                  <span>{smart.rescheduleWaitingConfirm}</span>
                </label>
              ) : row.kind === 'move' ? (
                <>
                  <div className="mt-cascade-dates">
                    {row.oldDate && changed && <del>{formatRowDay(row.oldDate, row.oldTime)}</del>}
                    {row.oldDate && changed && <Icon name="arrow-right" size={12} />}
                    <b className={row.included && changed ? 'is-new' : ''}>
                      {row.included ? formatRowDay(effDate, row.newTime) : formatRowDay(row.oldDate, row.oldTime)}
                    </b>
                  </div>
                  <button
                    type="button"
                    className="mt-chip"
                    aria-pressed={row.included}
                    disabled={disabled}
                    onClick={() => patchRow(row.taskId, { included: !row.included })}
                  >
                    {row.included ? smart.rescheduleIncluded : smart.rescheduleExcluded}
                  </button>
                </>
              ) : (
                <div className="mt-cascade-dates">
                  {row.oldDate && changed && <del>{formatRowDay(row.oldDate, row.oldTime)}</del>}
                  {row.oldDate && changed && <Icon name="arrow-right" size={12} />}
                  <b className={changed ? 'is-new' : ''}>{formatRowDay(effDate, row.newTime)}</b>
                </div>
              )}
            </div>
            {row.kind === 'move' && row.included && row.weekendPrompt && (
              <div className="mt-weekend-prompt">
                <span>{smart.rescheduleWeekendAsk(compactDate(row.weekendPrompt.date), weekendDay)}</span>
                <button
                  type="button"
                  className="mt-weekend-btn"
                  disabled={disabled}
                  onClick={() => patchRow(row.taskId, { shiftWeekendEarly: !row.shiftWeekendEarly })}
                >
                  {row.shiftWeekendEarly ? smart.rescheduleKeepWeekend(weekendDay) : smart.rescheduleShiftFriday}
                </button>
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

export function ReschedulePreviewSheet({
  anchor,
  tasks,
  memberships,
  today,
  zone,
  weekendDefault,
  onClose,
}: {
  anchor: Task
  tasks: readonly Task[]
  memberships: Map<string, Membership>
  today: string
  zone: string
  weekendDefault: WeekendPolicy
  onClose: () => void
}) {
  const currentLocal = localDueOf(anchor.due, zone)
  const baseDate = currentLocal?.date ?? today
  const baseTime = currentLocal?.time ?? ''
  const [targetDate, setTargetDate] = useState(baseDate)
  const [overrides, setOverrides] = useState<Record<string, Partial<RescheduleRow>>>({})
  const [saving, setSaving] = useState(false)

  const computed = useMemo(() => {
    const nextDue = dueFromView(anchor.due, { date: targetDate || baseDate, ...(baseTime ? { time: baseTime } : {}) }, zone) ?? { date: targetDate || baseDate }
    return computeReschedulePreview({ anchor, newDue: nextDue, tasks, memberships, zone, weekendDefault })
  }, [anchor, baseDate, baseTime, memberships, targetDate, tasks, weekendDefault, zone])

  const preview = useMemo<ReschedulePreview>(() => ({
    ...computed,
    rows: computed.rows.map(row => overrides[row.taskId] ? { ...row, ...overrides[row.taskId] } : row),
  }), [computed, overrides])

  const dateChanged = !!targetDate && targetDate !== baseDate
  const moveCount = (dateChanged ? 1 : 0) + preview.rows.filter(r => r.kind === 'move' && r.included && dateChanged).length
  const clearCount = preview.rows.filter(r => r.kind === 'waiting' && r.clearWaiting).length
  const totalChanges = moveCount + clearCount
  const lockedCount = preview.rows.filter(r => r.kind === 'fixed').length
  const waitingCount = preview.rows.filter(r => r.kind === 'waiting' && !r.clearWaiting).length

  function handleChange(next: ReschedulePreview) {
    const map: Record<string, Partial<RescheduleRow>> = {}
    for (const r of next.rows) {
      map[r.taskId] = { included: r.included, shiftWeekendEarly: r.shiftWeekendEarly, clearWaiting: r.clearWaiting }
    }
    setOverrides(map)
  }

  async function apply() {
    if (saving || totalChanges === 0) return
    setSaving(true)
    try {
      const result = await applyReschedulePreview(preview, memberships)
      if (result.applied > 0) showBulkToast(result.label, result.undoId)
      onClose()
    } finally {
      setSaving(false)
    }
  }

  return (
    <PhoneSheet
      title={<><Orb />{smart.rescheduleTitle}</>}
      label={smart.rescheduleTitle}
      testId="meteor-reschedule-sheet"
      onClose={onClose}
      dismissable={!saving}
      footer={
        <>
          <button type="button" className="mt-secondary" disabled={saving} onClick={onClose}>{words.cancel}</button>
          <button type="button" className="mt-primary" disabled={saving || totalChanges === 0} onClick={() => void apply()}>
            {saving ? smart.rescheduleApplying : totalChanges === 0 ? smart.rescheduleNoMove : smart.rescheduleApply(totalChanges)}
          </button>
        </>
      }
    >
      <div className="mt-reschedule-controls">
        <Field label={smart.rescheduleTargetDate}>
          <Input type="date" value={targetDate} disabled={saving} onChange={e => { setTargetDate(e.target.value); setOverrides({}) }} />
        </Field>
        <div className="mt-chip-row">
          {[1, 3, 7].map(days => {
            const shifted = addDaysISO(baseDate, days)
            return (
              <button
                key={days}
                type="button"
                className="mt-chip"
                aria-pressed={targetDate === shifted}
                disabled={saving}
                onClick={() => { setTargetDate(shifted); setOverrides({}) }}
              >
                {smart.rescheduleQuickPlus(days)}
              </button>
            )
          })}
        </div>
      </div>
      <ReschedulePreviewList preview={preview} onChange={handleChange} disabled={saving} />
      <p className="mt-note" role="status">
        {smart.rescheduleSummary(totalChanges, lockedCount, waitingCount)}
      </p>
    </PhoneSheet>
  )
}

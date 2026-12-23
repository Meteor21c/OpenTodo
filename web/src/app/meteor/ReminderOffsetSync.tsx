// Compact bidirectional relative lead-time dropdown + custom duration synced
// with absolute civil date/time for timed, non-recurring Meteor reminders.
import { useEffect, useState } from 'react'
import { dueToInstant } from '../../lib/dates'
import { formatAbsoluteReminderAt, parseAbsoluteReminderAt } from '../../lib/meteorReminders'
import type { Due } from '../../lib/types'
import { offsetSyncCopy } from './reminderCopy'

export type OffsetUnit = 'minute' | 'hour' | 'day'

export const MAX_OFFSET_MINUTES = 525_600 // 365 days

const UNIT_MINUTES: Record<OffsetUnit, number> = {
  minute: 1,
  hour: 60,
  day: 1440,
}

export function splitOffsetDuration(minutes: number): { amount: number; unit: OffsetUnit } {
  const safe = Math.max(0, Math.round(minutes))
  if (safe > 0 && safe % 1440 === 0) return { amount: safe / 1440, unit: 'day' }
  if (safe > 0 && safe % 60 === 0) return { amount: safe / 60, unit: 'hour' }
  return { amount: safe, unit: 'minute' }
}

function formatDurationSpan(totalMinutes: number): string {
  const safe = Math.max(0, Math.round(totalMinutes))
  if (safe === 0) return '0 分钟'
  const days = Math.floor(safe / 1440)
  const remAfterDays = safe % 1440
  const hours = Math.floor(remAfterDays / 60)
  const mins = remAfterDays % 60
  const parts: string[] = []
  if (days > 0) parts.push(`${days} 天`)
  if (hours > 0) parts.push(`${hours} 小时`)
  if (mins > 0) parts.push(`${mins} 分钟`)
  return parts.join(' ')
}

export function formatOffsetLeadLabel(minutes: number): string {
  const safe = Math.round(minutes)
  if (safe === 0) return offsetSyncCopy.onTimeSummary
  if (safe > 0) return offsetSyncCopy.beforeSummary(formatDurationSpan(safe))
  return offsetSyncCopy.afterSummary(formatDurationSpan(-safe))
}

export function computeOffsetMinutes(due: Due | null | undefined, civil: string, zone: string): number | null {
  if (!due?.date || !due.time) return null
  const dueMs = dueToInstant(due, zone)
  const remMs = parseAbsoluteReminderAt(civil, zone)
  if (!Number.isFinite(dueMs) || remMs === null) return null
  return Math.round((dueMs - remMs) / 60_000)
}

export default function ReminderOffsetSync({
  due,
  civil,
  zone,
  disabled,
  onChangeCivil,
}: {
  due: Due | null | undefined
  civil: string
  zone: string
  disabled: boolean
  onChangeCivil: (nextCivil: string) => void
}) {
  const offsetMin = computeOffsetMinutes(due, civil, zone)
  const dueMs = due?.date && due.time ? dueToInstant(due, zone) : NaN
  const matchedPreset = offsetMin !== null && offsetSyncCopy.presets.some((p) => p.value === offsetMin)

  const [customOpen, setCustomOpen] = useState(false)
  const [draftAmount, setDraftAmount] = useState(() => String(splitOffsetDuration(offsetMin ?? 10).amount))
  const [draftUnit, setDraftUnit] = useState<OffsetUnit>(() => splitOffsetDuration(offsetMin ?? 10).unit)
  const [tooLong, setTooLong] = useState(false)
  const [lastSyncedCivil, setLastSyncedCivil] = useState(civil)
  const [lastSyncedDueMs, setLastSyncedDueMs] = useState(dueMs)

  // Sync local custom input state when absolute reminder time or due anchor changes externally.
  useEffect(() => {
    if (civil === lastSyncedCivil && dueMs === lastSyncedDueMs) return
    setLastSyncedCivil(civil)
    setLastSyncedDueMs(dueMs)
    if (offsetMin === null) return
    setTooLong(false)
    if (offsetMin >= 0) {
      const split = splitOffsetDuration(offsetMin)
      setDraftAmount(String(split.amount))
      setDraftUnit(split.unit)
    }
    if (offsetSyncCopy.presets.some((p) => p.value === offsetMin)) {
      setCustomOpen(false)
    } else if (offsetMin > 0) {
      setCustomOpen(true)
    }
  }, [civil, dueMs, lastSyncedCivil, lastSyncedDueMs, offsetMin])

  if (!due?.date || !due.time || !Number.isFinite(dueMs)) return null

  const isLate = offsetMin !== null && offsetMin < 0
  const showCustom = customOpen || (offsetMin !== null && offsetMin > 0 && !matchedPreset)
  const selectValue = isLate
    ? 'late'
    : showCustom
      ? 'custom'
      : offsetMin !== null && matchedPreset
        ? String(offsetMin)
        : 'custom'

  function applyMinutes(minutes: number, keepCustomOpen: boolean) {
    if (disabled || !Number.isFinite(dueMs)) return
    const clamped = Math.round(minutes)
    if (clamped < 0) return
    if (clamped > MAX_OFFSET_MINUTES) {
      setTooLong(true)
      return
    }
    setTooLong(false)
    const nextCivil = formatAbsoluteReminderAt(dueMs - clamped * 60_000, zone)
    setLastSyncedCivil(nextCivil)
    setLastSyncedDueMs(dueMs)
    const split = splitOffsetDuration(clamped)
    if (!keepCustomOpen) {
      setDraftAmount(String(split.amount))
      setDraftUnit(split.unit)
      setCustomOpen(false)
    }
    onChangeCivil(nextCivil)
  }

  function handleSelectChange(raw: string) {
    if (disabled) return
    if (raw === 'custom') {
      const base = offsetMin !== null && offsetMin >= 0 ? offsetMin : 10
      const split = splitOffsetDuration(base)
      setDraftAmount(String(split.amount))
      setDraftUnit(split.unit)
      setTooLong(false)
      setCustomOpen(true)
      return
    }
    const n = Number(raw)
    if (Number.isInteger(n) && n >= 0) applyMinutes(n, false)
  }

  function handleAmountChange(raw: string) {
    setDraftAmount(raw)
    if (raw.trim() === '') {
      setTooLong(false)
      return
    }
    const n = Number(raw)
    if (!Number.isFinite(n) || n < 0) return
    applyMinutes(n * UNIT_MINUTES[draftUnit], true)
  }

  function handleUnitChange(unit: OffsetUnit) {
    setDraftUnit(unit)
    if (draftAmount.trim() === '') return
    const n = Number(draftAmount)
    if (!Number.isFinite(n) || n < 0) return
    applyMinutes(n * UNIT_MINUTES[unit], true)
  }

  const customLabel = offsetMin !== null && offsetMin > 0 && !matchedPreset
    ? offsetSyncCopy.customWithValue(formatOffsetLeadLabel(offsetMin))
    : offsetSyncCopy.customOption

  return (
    <span className="mt-rem-offset" data-testid="meteor-reminder-offset-sync">
      <select
        disabled={disabled}
        aria-label={offsetSyncCopy.selectAria}
        className={'mt-rem-offset-select' + (isLate ? ' is-warn' : '')}
        data-testid="meteor-reminder-offset-select"
        value={selectValue}
        onChange={(e) => handleSelectChange(e.target.value)}
      >
        {isLate && offsetMin !== null && (
          <option value="late">{formatOffsetLeadLabel(offsetMin)}</option>
        )}
        {offsetSyncCopy.presets.map((preset) => (
          <option key={preset.value} value={String(preset.value)}>
            {preset.label}
          </option>
        ))}
        <option value="custom">{customLabel}</option>
      </select>

      {showCustom && (
        <span className="mt-rem-offset-custom" data-testid="meteor-reminder-offset-custom">
          <span>{offsetSyncCopy.customPrefix}</span>
          <input
            type="number"
            inputMode="numeric"
            min={0}
            max={draftUnit === 'day' ? 365 : draftUnit === 'hour' ? 8760 : MAX_OFFSET_MINUTES}
            step={1}
            disabled={disabled}
            aria-label={offsetSyncCopy.customValueAria}
            value={draftAmount}
            onChange={(e) => handleAmountChange(e.target.value)}
          />
          <select
            disabled={disabled}
            aria-label={offsetSyncCopy.customUnitAria}
            value={draftUnit}
            onChange={(e) => handleUnitChange(e.target.value as OffsetUnit)}
          >
            <option value="minute">{offsetSyncCopy.unitLabels.minute}</option>
            <option value="hour">{offsetSyncCopy.unitLabels.hour}</option>
            <option value="day">{offsetSyncCopy.unitLabels.day}</option>
          </select>
        </span>
      )}
      {tooLong && <span className="mt-rem-offset-warn" role="alert">{offsetSyncCopy.maxHint}</span>}
    </span>
  )
}

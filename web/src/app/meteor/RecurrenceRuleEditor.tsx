// Structured Chinese recurrence rule editor supporting daily, weekday,
// multi-weekday weekly, odd/even biweekly, monthly, yearly, plus open-ended,
// end-date (`until`), and count (`for N times`) bounds.
import {
  buildCanonicalRecurrence,
  formatRecurrenceChinese,
  toStructuredRecurrence,
  WEEKDAY_CN,
  type RepeatEndMode,
  type RepeatFrequency,
} from '../../lib/meteorRecurrence'
import { Icon } from '../../ui'
import { r31Copy } from './r31Copy'

const FREQ_ORDER: RepeatFrequency[] = ['none', 'daily', 'weekday', 'weekly', 'biweekly', 'monthly', 'yearly']
const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const

export default function RecurrenceRuleEditor({
  value,
  dueDate,
  disabled,
  compact = false,
  onChange,
}: {
  value: string | null | undefined
  dueDate?: string
  disabled?: boolean
  compact?: boolean
  onChange: (nextCanonical: string | null) => void
}) {
  const structured = toStructuredRecurrence(value, dueDate)
  const isCustom = !!structured.customRaw

  function emit(patch: Partial<typeof structured>) {
    if (disabled) return
    const merged = { ...structured, customRaw: undefined, ...patch }
    onChange(buildCanonicalRecurrence(merged, dueDate))
  }

  function toggleWeekday(wd: number) {
    if (disabled) return
    const exists = structured.weekdays.includes(wd)
    const next = exists
      ? structured.weekdays.filter((x) => x !== wd)
      : [...structured.weekdays, wd].sort((a, b) => a - b)
    if (!next.length) return
    emit({ weekdays: next })
  }

  return (
    <div className={'mt-rec-editor' + (compact ? ' is-compact' : '')} data-testid="meteor-recurrence-editor">
      <div className="mt-td-field-row">
        <span className="mt-td-field-label">
          <Icon name="repeat" size={13} />
          {r31Copy.repeatHeading}
        </span>
        <select
          disabled={disabled}
          aria-label={r31Copy.repeatFreqAria}
          className="mt-td-select"
          value={isCustom ? '__custom__' : structured.frequency}
          onChange={(e) => {
            const nextVal = e.target.value
            if (nextVal === '__custom__') return
            emit({ frequency: nextVal as RepeatFrequency })
          }}
        >
          {isCustom && (
            <option value="__custom__">
              {r31Copy.repeatCustomPrefix}{formatRecurrenceChinese(structured.customRaw)}
            </option>
          )}
          {FREQ_ORDER.map((freq) => (
            <option key={freq} value={freq}>
              {r31Copy.repeatFreqOptions[freq]}
            </option>
          ))}
        </select>
      </div>

      {!isCustom && (structured.frequency === 'weekly' || structured.frequency === 'biweekly') && (
        <div className="mt-rec-weekdays" role="group" aria-label={r31Copy.repeatWeekdaysLabel}>
          {WEEKDAYS.map((wd) => {
            const on = structured.weekdays.includes(wd)
            return (
              <button
                key={wd}
                type="button"
                disabled={disabled}
                aria-pressed={on}
                className={'mt-rec-wd' + (on ? ' is-active' : '')}
                onClick={() => toggleWeekday(wd)}
              >
                {WEEKDAY_CN[wd]}
              </button>
            )
          })}
        </div>
      )}

      {!isCustom && structured.frequency !== 'none' && (
        <div className="mt-rec-end">
          <div className="mt-rem-seg" role="group" aria-label={r31Copy.repeatEndLabel}>
            {(['forever', 'until', 'count'] as RepeatEndMode[]).map((em) => (
              <button
                key={em}
                type="button"
                disabled={disabled}
                aria-pressed={structured.endMode === em}
                onClick={() => emit({ endMode: em })}
              >
                {em === 'forever' ? r31Copy.repeatEndForever : em === 'until' ? r31Copy.repeatEndUntil : r31Copy.repeatEndCount}
              </button>
            ))}
          </div>

          {structured.endMode === 'until' && (
            <input
              type="date"
              disabled={disabled}
              aria-label={r31Copy.repeatEndDateAria}
              className="mt-td-input"
              value={structured.until}
              onChange={(e) => emit({ endMode: 'until', until: e.target.value })}
            />
          )}

          {structured.endMode === 'count' && (
            <label className="mt-rec-count-wrap">
              <input
                type="number"
                min={1}
                max={10000}
                disabled={disabled}
                aria-label={r31Copy.repeatEndCountAria}
                className="mt-td-input mt-rec-count-input"
                value={structured.count}
                onChange={(e) => {
                  const n = Math.max(1, Math.min(10000, Number(e.target.value) || 1))
                  emit({ endMode: 'count', count: n })
                }}
              />
              <span>{r31Copy.repeatTimesUnit}</span>
            </label>
          )}
        </div>
      )}
    </div>
  )
}

import { useState } from 'react'
import { setYearMonth } from '../../lib/meteorAgenda'
import { Icon } from '../../ui'
import * as words from './yearMonthCopy'

const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const
const MIN_YEAR = 1900
const MAX_YEAR = 2100

function decadeStart(year: number) {
  return Math.max(MIN_YEAR, Math.min(MAX_YEAR - 11, Math.floor((year - 2000) / 12) * 12 + 2000))
}

export function YearMonthPicker({ day, today, compact = false, onPick, onClose }: {
  day: string
  today: string
  compact?: boolean
  onPick: (nextDay: string) => void
  onClose: () => void
}) {
  const selectedYear = Number(day.slice(0, 4))
  const selectedMonth = Number(day.slice(5, 7))
  const todayYear = Number(today.slice(0, 4))
  const todayMonth = Number(today.slice(5, 7))
  const [viewYear, setViewYear] = useState(selectedYear)
  const [mode, setMode] = useState<'months' | 'years'>('months')
  const [rangeStart, setRangeStart] = useState(() => decadeStart(selectedYear))

  const stepYear = (delta: number) => {
    setViewYear((y) => Math.max(MIN_YEAR, Math.min(MAX_YEAR, y + delta)))
  }
  const stepDecade = (delta: number) => {
    setRangeStart((s) => Math.max(MIN_YEAR, Math.min(MAX_YEAR - 11, s + delta * 12)))
  }
  const years = Array.from({ length: 12 }, (_, i) => rangeStart + i)

  return (
    <div className={'mt-ym-picker' + (compact ? ' is-compact' : '')} data-meteor-ym-picker
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }}>
      <div className="mt-ym-bar">
        <button type="button" className="mt-ym-nav"
          aria-label={mode === 'years' ? words.previousDecade : words.previousYear}
          onClick={() => (mode === 'years' ? stepDecade(-1) : stepYear(-1))}>
          <Icon name="chevron-left" size={compact ? 15 : 17} />
        </button>
        <button type="button" className="mt-ym-title"
          aria-label={mode === 'years' ? words.backToMonths : words.chooseYear}
          onClick={() => {
            if (mode === 'months') { setRangeStart(decadeStart(viewYear)); setMode('years') }
            else setMode('months')
          }}>
          <span>{mode === 'years' ? words.yearRangeLabel(rangeStart, rangeStart + 11) : words.yearLabel(viewYear)}</span>
          <Icon name="chevron-down" size={compact ? 13 : 15} className={mode === 'years' ? 'rotate-180 transition-transform' : 'transition-transform'} />
        </button>
        <button type="button" className="mt-ym-nav"
          aria-label={mode === 'years' ? words.nextDecade : words.nextYear}
          onClick={() => (mode === 'years' ? stepDecade(1) : stepYear(1))}>
          <Icon name="chevron-right" size={compact ? 15 : 17} />
        </button>
        <button type="button" className="mt-ym-today" onClick={() => onPick(today)}>
          {words.jumpToday}
        </button>
      </div>
      {mode === 'years' ? (
        <div className="mt-ym-grid" data-meteor-ym-years>
          {years.map((y) => (
            <button key={y} type="button" data-ym-year={y}
              className={'mt-ym-cell' + (y === selectedYear ? ' sel' : '') + (y === todayYear ? ' cur' : '')}
              aria-pressed={y === selectedYear}
              onClick={() => { setViewYear(y); setMode('months') }}>
              {y}
            </button>
          ))}
        </div>
      ) : (
        <div className="mt-ym-grid" data-meteor-ym-months>
          {MONTHS.map((m) => {
            const isSel = viewYear === selectedYear && m === selectedMonth
            const isCur = viewYear === todayYear && m === todayMonth
            return (
              <button key={m} type="button" data-ym-month={m}
                className={'mt-ym-cell' + (isSel ? ' sel' : '') + (isCur ? ' cur' : '')}
                aria-pressed={isSel}
                onClick={() => onPick(setYearMonth(day, viewYear, m))}>
                {words.monthShortLabel(m)}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

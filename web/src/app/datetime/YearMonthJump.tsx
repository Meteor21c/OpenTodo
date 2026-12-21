import { useState } from 'react'
import { daysInMonth, monthName } from '../../lib/dates'
import { t } from '../../lib/i18n'
import { Icon, IconButton } from '../../ui'

const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const
const MIN_YEAR = 1900
const MAX_YEAR = 2100

function decadeStart(year: number) {
  return Math.max(MIN_YEAR, Math.min(MAX_YEAR - 11, Math.floor((year - 2000) / 12) * 12 + 2000))
}

function clampDate(iso: string, year: number, month: number) {
  const y = Math.min(MAX_YEAR, Math.max(MIN_YEAR, Math.trunc(year)))
  const m = Math.min(12, Math.max(1, Math.trunc(month)))
  const d = Math.min(Number(iso.slice(8, 10)) || 1, daysInMonth(y, m))
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

export function YearMonthJump({ anchor, today, onSelect, onClose }: {
  anchor: string
  today: string
  onSelect: (iso: string) => void
  onClose?: () => void
}) {
  const activeYear = Number(anchor.slice(0, 4))
  const activeMonth = Number(anchor.slice(5, 7))
  const todayYear = Number(today.slice(0, 4))
  const todayMonth = Number(today.slice(5, 7))
  const [viewYear, setViewYear] = useState(activeYear)
  const [mode, setMode] = useState<'months' | 'years'>('months')
  const [rangeStart, setRangeStart] = useState(() => decadeStart(activeYear))
  const years = Array.from({ length: 12 }, (_, i) => rangeStart + i)

  const stepYear = (delta: number) => setViewYear((y) => Math.max(MIN_YEAR, Math.min(MAX_YEAR, y + delta)))
  const stepDecade = (delta: number) => setRangeStart((s) => Math.max(MIN_YEAR, Math.min(MAX_YEAR - 11, s + delta * 12)))

  return (
    <div className="space-y-2 py-1" data-ym-jump onKeyDown={(e) => { if (e.key === 'Escape' && onClose) { e.stopPropagation(); onClose() } }}>
      <div className="flex items-center gap-1">
        <IconButton icon="chevron-left" label={t('Previous month')} size="sm"
          onClick={() => (mode === 'years' ? stepDecade(-1) : stepYear(-1))} />
        <button type="button" data-ym-mode-toggle
          aria-label={mode === 'years' ? t('Month') : t('Year')}
          onClick={() => {
            if (mode === 'months') { setRangeStart(decadeStart(viewYear)); setMode('years') }
            else setMode('months')
          }}
          className="inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-control px-2 text-body font-semibold tabular-nums text-strong hover:bg-sunken focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus">
          <span>{mode === 'years' ? `${rangeStart} – ${rangeStart + 11}` : `${viewYear}`}</span>
          <Icon name="chevron-down" size="xs" className={mode === 'years' ? 'rotate-180 transition-transform' : 'transition-transform'} />
        </button>
        <IconButton icon="chevron-right" label={t('Next month')} size="sm"
          onClick={() => (mode === 'years' ? stepDecade(1) : stepYear(1))} />
        <button type="button" onClick={() => onSelect(today)}
          className="h-7 rounded-control bg-accent-soft px-2.5 text-meta font-medium text-on-accent-soft hover:bg-accent hover:text-on-accent focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus">
          {t('Today')}
        </button>
      </div>
      {mode === 'years' ? (
        <div className="grid grid-cols-3 gap-1.5" data-ym-years>
          {years.map((y) => (
            <button key={y} type="button" data-ym-year={y} aria-pressed={y === activeYear}
              onClick={() => { setViewYear(y); setMode('months') }}
              className={[
                'h-8 rounded-control text-meta font-medium tabular-nums transition duration-(--duration-ui) focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus',
                y === activeYear ? 'bg-accent font-semibold text-on-accent' : 'text-default hover:bg-sunken',
                y === todayYear && y !== activeYear ? 'font-semibold text-accent ring-1 ring-inset ring-accent' : '',
              ].join(' ')}>
              {y}
            </button>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-3 gap-1.5" data-ym-months>
          {MONTHS.map((m) => {
            const mm = String(m).padStart(2, '0')
            const isSel = viewYear === activeYear && m === activeMonth
            const isCur = viewYear === todayYear && m === todayMonth
            return (
              <button key={m} type="button" data-ym-month={m} aria-pressed={isSel}
                onClick={() => onSelect(clampDate(anchor, viewYear, m))}
                className={[
                  'h-8 rounded-control text-meta font-medium tabular-nums transition duration-(--duration-ui) focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus',
                  isSel ? 'bg-accent font-semibold text-on-accent' : 'text-default hover:bg-sunken',
                  isCur && !isSel ? 'font-semibold text-accent ring-1 ring-inset ring-accent' : '',
                ].join(' ')}>
                {monthName(`${viewYear}-${mm}`, 'short', false)}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

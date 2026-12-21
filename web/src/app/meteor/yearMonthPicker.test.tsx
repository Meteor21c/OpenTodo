// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { click, key, render, waitFor } from '../../ui/test-utils'
import { setYearMonth } from '../../lib/meteorAgenda'
import { setDateTime } from '../../lib/dates'
import { CalendarGrid } from '../datetime/DateField'
import { YearMonthPicker } from './YearMonthPicker'
import { MeteorHelpPanel, MeteorHelpView } from './MeteorHelp'
import MeteorAbout from './MeteorAbout'

const SYS = { order: 'DM' as const, hour12: false, weekStart: 1 as const }

describe('setYearMonth', () => {
  it('switches year and month while clamping end-of-month days', () => {
    expect(setYearMonth('2026-01-31', 2027, 2)).toBe('2027-02-28')
    expect(setYearMonth('2026-01-31', 2028, 2)).toBe('2028-02-29')
    expect(setYearMonth('2026-12-21', 2030, 5)).toBe('2030-05-21')
    expect(setYearMonth('2026-12-21', 1800, 1)).toBe('1900-01-21')
  })
})

describe('YearMonthPicker', () => {
  it('jumps directly to any year in the 12-year grid and selects a month', async () => {
    const onPick = vi.fn()
    const onClose = vi.fn()
    const { container, unmount } = await render(
      <YearMonthPicker day="2026-12-21" today="2026-12-21" onPick={onPick} onClose={onClose} />,
    )
    // Open 12-year grid
    const modeBtn = container.querySelector<HTMLButtonElement>('.mt-ym-title')!
    expect(modeBtn.textContent).toContain('2026 年')
    await click(modeBtn)
    expect(container.querySelector('[data-meteor-ym-years]')).toBeTruthy()
    // Jump forward one 12-year block (2024-2035 -> 2036-2047)
    await click(container.querySelector<HTMLButtonElement>('[aria-label="后十二年"]')!)
    const y2040 = container.querySelector<HTMLButtonElement>('[data-ym-year="2040"]')!
    expect(y2040).toBeTruthy()
    await click(y2040)
    // Back on month grid for 2040, click March
    expect(container.querySelector('[data-meteor-ym-months]')).toBeTruthy()
    await click(container.querySelector<HTMLButtonElement>('[data-ym-month="3"]')!)
    expect(onPick).toHaveBeenCalledWith('2040-03-21')
    await unmount()
  })

  it('supports jumping back to today and closing on Escape', async () => {
    const onPick = vi.fn()
    const onClose = vi.fn()
    const { container, unmount } = await render(
      <YearMonthPicker day="2029-05-10" today="2026-12-21" onPick={onPick} onClose={onClose} />,
    )
    await click(container.querySelector<HTMLButtonElement>('.mt-ym-today')!)
    expect(onPick).toHaveBeenCalledWith('2026-12-21')
    await key(container.querySelector<HTMLElement>('[data-meteor-ym-picker]')!, 'Escape')
    expect(onClose).toHaveBeenCalledTimes(1)
    await unmount()
  })
})

describe('CalendarGrid year/month jump', () => {
  it('opens year/month selector, switches year and month, and returns to day grid', async () => {
    const prefs = setDateTime({ date_format: 'day-month', time_format: '24h', week_start: 'mon' }, SYS)
    const { container, unmount } = await render(<CalendarGrid value="2026-12-21" prefs={prefs} today="2026-12-21" onPick={() => {}} />)
    await click(container.querySelector<HTMLButtonElement>('[data-ym-toggle]')!)
    await waitFor(() => !!container.querySelector('[data-ym-jump]'), 'year-month jump opens')
    await click(container.querySelector<HTMLButtonElement>('[data-ym-mode-toggle]')!)
    await click(container.querySelector<HTMLButtonElement>('[data-ym-year="2028"]')!)
    await click(container.querySelector<HTMLButtonElement>('[data-ym-month="4"]')!)
    expect(container.querySelector('[data-ym-jump]')).toBeNull()
    expect(container.querySelector('[data-date="2028-04-21"]')).toBeTruthy()
    await unmount()
  })
})

describe('Meteor Chinese Help and About', () => {
  it('renders Chinese help for routines without any English guide notice', async () => {
    const { container, unmount } = await render(<MeteorHelpPanel screen="routines" trigger={null} onClose={() => {}} />)
    const dialog = document.body.querySelector('[data-help-panel]')!
    expect(dialog.textContent).toContain('例行流程与起步模板')
    expect(dialog.textContent).not.toContain('English')
    expect(dialog.textContent).not.toContain('帮助文档目前仅有英文')
    await unmount()
    expect(container).toBeTruthy()
  })

  it('renders MeteorHelpView and MeteorAbout in Chinese', async () => {
    const view = await render(<MeteorHelpView />)
    expect(view.container.textContent).toContain('使用帮助')
    expect(view.container.textContent).toContain('例行流程与起步模板')
    expect(view.container.textContent).not.toContain('OpenTodo')
    await view.unmount()

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ version: '2.2.1' }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    )
    try {
      const about = await render(<MeteorAbout />)
      expect(about.container.textContent).toContain('关于流星日程')
      expect(about.container.textContent).toContain('本版更新内容')
      expect(about.container.textContent).not.toContain('Buy Me a Coffee')
      expect(about.container.textContent).not.toContain('open-todo.app')
      await about.unmount()
    } finally {
      fetchSpy.mockRestore()
    }
  })
})

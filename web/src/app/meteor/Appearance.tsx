import { DENSITIES, readAppearance, setAppearance } from '../../lib/appearance'
import { completionSoundOn, setCompletionSound } from '../../lib/completionSoundPref'
import { deadlineDatesOn, setDeadlineDates } from '../../lib/deadlineDates'
import { fullTitlesOn, setFullTitles } from '../../lib/fullTitles'
import { hapticsPrefOn, setHapticsPref } from '../../lib/haptics'
import { useUserPrefsRow } from '../../lib/localData'
import { weekDays, weekNames } from '../../lib/meteorAgenda'
import { PRIORITY_CIRCLE_STYLES, readPriorityCircleStyle, setPriorityCircleStyle } from '../../lib/priorityCircleStyle'
import { readRowClick, ROW_CLICK_PREFS, setRowClick, useServerRowClick, type RowClickPref } from '../../lib/rowClickPref'
import { accountRowLayout, ROW_LAYOUTS, setAccountRowLayout } from '../../lib/rowLayout'
import { setTextSize, TEXT_SIZES, useTextSize, type TextSize } from '../../lib/textSize'
import { setAllowZoom, useAllowZoom } from '../../lib/touchZoom'
import { readTaskOpen, setTaskOpen } from '../../lib/userPrefs'
import { Select, SettingRow, Switch } from '../../ui'
import { act } from '../actionError'
import { Segmented } from '../AppearanceSection'
import { useToday } from '../useViews'
import { useLook } from './Elements'
import { AccentChoices, ModeChoices, setBackdrop } from './LookControls'
import type { MeteorSettings } from './appearanceSettings'
import * as words from './messages'
import dawn from './dawn.svg?inline'
import './appearance.css'

// A non-interactive sample of the real week, including the device backdrop.
// No tasks are read or shown on an account settings screen.
function WeekPreview({ sky }: { sky: boolean }) {
  const today = useToday()
  return <div className="mt-look-preview" aria-hidden="true">
    {sky && <img src={dawn} alt="" />}
    <div>{weekDays(today).map((day, i) => <span key={day}>
      {weekNames[i]}<b data-today={day === today || undefined}>{Number(day.slice(8))}</b>
    </span>)}</div>
  </div>
}

type Entry = MeteorSettings['entries'][number]

export function MeteorAppearance({ page, settings }: { page: string; settings: MeteorSettings }) {
  const theme = useLook()
  const row = useUserPrefsRow()
  const textSize = useTextSize()
  const zoom = useAllowZoom()
  const click = useServerRowClick()
  const display = page === 'theme'
  const entries = settings.entries.filter(e => e.page === page)
  const deviceOnly = (e: Entry) => e.rowKey === 'sky' || e.rowKey === 'textSize' || e.rowKey === 'zoom'
  const secondary = (e: Entry) => e.cardId === 'task-details' || e.rowKey === 'haptics' || e.rowKey === 'completionSound'

  function control({ rowKey, anchor, label }: Entry) {
    const toggle = (checked: boolean, onChange: (on: boolean) => void) =>
      <Switch id={anchor + '-control'} label={label} checked={checked} onChange={onChange} hideLabel />
    const props = { label, testId: anchor }
    switch (rowKey) {
      case 'mode': return <ModeChoices theme={theme} />
      case 'theme': return <AccentChoices theme={theme} picker />
      case 'sky': return toggle(theme.sky, setBackdrop)
      case 'textSize': return <Select id={anchor + '-control'} value={textSize} onChange={e => setTextSize(e.target.value as TextSize)}>
        {TEXT_SIZES.map(size => <option key={size} value={size}>{words.textSizeNames[size]}</option>)}
      </Select>
      case 'zoom': return toggle(zoom, setAllowZoom)
      case 'completionSound': return toggle(completionSoundOn(row), on => act(setCompletionSound(on)))
      case 'haptics': return toggle(hapticsPrefOn(row), on => act(setHapticsPref(on)))
      case 'density': return <Segmented {...props} value={readAppearance(row).density ?? 'comfortable'} items={DENSITIES}
        labels={words.densityNames} onChange={d => act(setAppearance('density', d))} />
      case 'rows': return <Segmented {...props} value={accountRowLayout(row)} items={ROW_LAYOUTS}
        labels={words.taskRowNames} onChange={v => act(setAccountRowLayout(v))} />
      case 'priorityCircles': return <Segmented {...props} value={readPriorityCircleStyle(row)} items={PRIORITY_CIRCLE_STYLES}
        labels={words.circleNames} onChange={v => act(setPriorityCircleStyle(v))} />
      case 'titles': return toggle(fullTitlesOn(row), on => act(setFullTitles(on)))
      case 'deadlineDates': return toggle(deadlineDatesOn(row), on => act(setDeadlineDates(on)))
      case 'open': return <Segmented {...props} items={['page', 'panel', 'dialog'] as const} value={readTaskOpen(row)}
        labels={words.detailNames} onChange={v => act(setTaskOpen(v))} />
      case 'click': return <Select id={anchor + '-control'} value={readRowClick(row)} onChange={e => act(setRowClick(e.target.value as RowClickPref))}>
        {ROW_CLICK_PREFS.map(v => <option key={v} value={v}>{v ? words.clickNames[v] : words.defaultClick(words.clickNames[click])}</option>)}
      </Select>
    }
  }

  function group(title: string, rows: Entry[], primary = false) {
    if (!rows.length) return null
    return <section aria-label={title} className="mt-look-group">
      {!primary && <h2>{title}</h2>}
      <div className="mt-look-rows">
        {primary && display && <WeekPreview sky={theme.sky} />}
        {rows.map(e => {
          const group = ['mode', 'theme', 'density', 'priorityCircles', 'rows', 'open'].includes(e.rowKey)
          return <SettingRow key={e.anchor} id={e.anchor} label={e.label} description={deviceOnly(e) ? undefined : e.description}
            htmlFor={group ? undefined : e.anchor + '-control'} control={control(e)} />
        })}
      </div>
    </section>
  }
  return <div className="meteor-ui mt-appearance" data-meteor-appearance={page}>
    {!display && <p className="mt-look-note">{words.listSummary}</p>}
    {group(display ? words.displayGroup : words.listGroup, entries.filter(e => !secondary(e) && !deviceOnly(e)), true)}
    {display && group(words.deviceGroup, entries.filter(deviceOnly))}
    {group(display ? words.feedbackGroup : words.detailGroup, entries.filter(secondary))}
  </div>
}

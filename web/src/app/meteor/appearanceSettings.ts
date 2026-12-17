import { useMemo } from 'react'
import { canVibrate } from '../../lib/haptics'
import { useMediaQuery } from '../../ui'
import { canPlayCompletionSound } from '../completionSound'
import { SETTINGS_TWO_COLUMN_QUERY } from '../router'
import type { SettingsEntry } from '../settingsIndex'
import type { SettingsSection } from '../settingsSections'
import * as words from './messages'

type Key = keyof typeof words.appearanceRows
type Row = SettingsEntry & { rowKey: Key }
type Capabilities = { wide: boolean; pointer: boolean; zoom: boolean; sound: boolean; vibration: boolean }
export interface MeteorSettings {
  section: SettingsSection
  entries: Row[]
}

const section: SettingsSection = {
  id: 'appearance', group: 'you', icon: 'palette', label: words.appearanceTitle,
  description: () => words.appearanceSummary,
  pages: [
    { id: 'theme', icon: 'palette', label: words.displayPage },
    { id: 'layout', icon: 'list', label: words.listsPage },
  ],
}

const anchors: Record<Key, string> = {
  mode: 'appearance-mode', theme: 'appearance-theme', sky: 'appearance-sky', textSize: 'appearance-text-size',
  zoom: 'appearance-zoom', completionSound: 'appearance-completion-sound', haptics: 'appearance-haptics',
  density: 'appearance-density', rows: 'appearance-rows', priorityCircles: 'appearance-priority-circles',
  titles: 'appearance-titles', deadlineDates: 'appearance-deadline-dates', open: 'task-open', click: 'row-click',
}

// Only the controls rendered on this device participate in either search.
export function workspaceSettings({ wide, pointer, zoom, sound, vibration }: Capabilities): MeteorSettings {
  const entries: Row[] = []
  function add(page: 'theme' | 'layout', ...keys: Key[]) {
    for (const rowKey of keys) {
      const [label, description, keywords] = words.appearanceRows[rowKey]
      const cardId = rowKey === 'open' || rowKey === 'click' ? 'task-details' : 'appearance'
      entries.push({ section: 'appearance', cardId, rowKey, page, anchor: anchors[rowKey], label, description, keywords })
    }
  }
  add('theme', 'mode', 'theme', 'sky', 'textSize')
  if (zoom) add('theme', 'zoom')
  if (sound) add('theme', 'completionSound')
  if (vibration) add('theme', 'haptics')
  add('layout', 'density', 'rows', 'priorityCircles', 'titles', 'deadlineDates')
  if (wide) add('layout', 'open')
  if (pointer) add('layout', 'click')
  return { section, entries }
}

export function useMeteorSettings(enabled: boolean) {
  const wide = useMediaQuery(SETTINGS_TWO_COLUMN_QUERY)
  const pointer = useMediaQuery('(any-pointer: fine)')
  const zoom = useMediaQuery('(pointer: coarse)')
  return useMemo(() => enabled ? workspaceSettings({
    wide, pointer, zoom, sound: canPlayCompletionSound(), vibration: zoom && canVibrate(),
  }) : undefined, [enabled, wide, pointer, zoom])
}

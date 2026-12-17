import { Suspense, useRef, useState } from 'react'
import { setAppearance, setCustomAccent } from '../../lib/appearance'
import { colors, look, type Look } from '../../lib/meteorLook'
import { Icon, LazyAccentPicker, Popover, Skeleton } from '../../ui'
import { act } from '../actionError'
import * as words from './messages'

export function ModeChoices({ theme }: { theme: Look }) {
  return <div className="mt-segment" role="group" aria-label={words.appearanceRows.mode[0]}>
    {(['auto', 'light', 'dark'] as const).map(mode =>
      <button type="button" key={mode} aria-pressed={theme.mode === mode} onClick={() => {
        look.set({ ...theme, mode })
        act(setAppearance('theme_mode', mode === 'auto' ? 'system' : mode))
      }}>{words.modeNames[mode]}</button>)}
  </div>
}

export function AccentChoices({ theme, picker = false }: { theme: Look; picker?: boolean }) {
  const [picking, setPicking] = useState(false)
  const anchor = useRef<HTMLButtonElement>(null)
  const custom = !colors.includes(theme.accent)
  function choose(accent: string) {
    look.set({ ...theme, accent })
    act(setCustomAccent(accent))
  }
  return <div className="mt-swatches" role="group" aria-label={words.accent}>
    {colors.map((accent, i) =>
      <button key={accent} type="button" aria-label={words.accentNames[i]} aria-pressed={theme.accent === accent}
        onClick={() => choose(accent)}><span style={{ background: accent }}>
          {theme.accent === accent && <Icon name="check" size={16} />}</span></button>)}
    {(picker || custom) && <button type="button" ref={anchor} aria-label={words.customColor} aria-pressed={custom}
      aria-haspopup="dialog" onClick={() => setPicking(true)}>
      <span className="mt-custom-color" style={custom ? { background: 'var(--solid)' } : undefined}>
        <Icon name={custom ? 'check' : 'plus'} size={16} />
      </span>
    </button>}
    {picking && <Popover open onClose={() => setPicking(false)} anchor={anchor} label={words.customColor} align="end" width="sm:w-80" className="p-3">
      <Suspense fallback={<Skeleton count={3} />}>
        <LazyAccentPicker value={theme.accent} onPick={choose} onDone={() => setPicking(false)} />
      </Suspense>
    </Popover>}
  </div>
}

export function setBackdrop(sky: boolean) {
  look.set({ ...look.get(), sky })
}

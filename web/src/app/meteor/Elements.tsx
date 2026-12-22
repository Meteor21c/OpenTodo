import { useEffect, useLayoutEffect, type ComponentProps, type CSSProperties } from 'react'
import { onAppearanceApplied, readAppearance } from '../../lib/appearance'
import { useUserPrefsRow } from '../../lib/localData'
import { colors, look, type Look } from '../../lib/meteorLook'
import { resettable } from '../../lib/moduleState'
import { setSystemBars } from '../../lib/shell'
import { Dialog } from '../../ui'
import { meteorSystemBarHex } from './bootCopy'
import './meteor.css'

// Reads the same appearance setting as the rest of the app. The device's
// previous Meteor look remains a fallback until the user chooses a theme.
export function useLook(): Look {
  const local = look.use()
  const row = useUserPrefsRow()
  const prefs = readAppearance(row)
  const mode = !row?.theme_mode ? local.mode : prefs.mode === 'system' ? 'auto' : prefs.mode
  const accent = prefs.accent === 'custom' && prefs.custom ? prefs.custom : local.accent
  return { mode, sky: local.sky, accent }
}

// Use the picker’s contrast-adjusted button colour for arbitrary custom
// colours. The four workspace swatches keep their established values.
function workspaceAccent(accent: string) {
  return colors.includes(accent) ? accent
    : `light-dark(var(--ot-al-accent, ${colors[0]}),var(--ot-ad-accent,var(--ot-al-accent, ${colors[0]})))`
}

let workspaceLookOwners = 0
resettable('meteor.workspaceLook', () => { workspaceLookOwners = 0 })

export function useWorkspaceLook() {
  const theme = useLook()
  const { mode, accent, sky } = theme
  useLayoutEffect(() => {
    workspaceLookOwners += 1
    const root = document.body
    root.dataset.meteorMode = mode
    root.dataset.meteorSky = sky ? 'on' : 'off'
    root.style.setProperty('--mt-accent', workspaceAccent(accent))
    return () => {
      workspaceLookOwners = Math.max(0, workspaceLookOwners - 1)
      if (workspaceLookOwners === 0) {
        delete root.dataset.meteorMode
        delete root.dataset.meteorSky
        root.style.removeProperty('--mt-accent')
      }
    }
  }, [mode, accent, sky])
  return theme
}

export function useMeteorSystemBars(skyHome: boolean) {
  const theme = useLook()
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)')
    const syncBars = () => {
      const htmlTheme = document.documentElement.dataset.theme
      const dark =
        theme.mode === 'dark' ||
        (theme.mode === 'auto' &&
          (htmlTheme === 'dark' || (htmlTheme !== 'light' && !!mq?.matches)))
      setSystemBars(meteorSystemBarHex(skyHome && theme.sky, dark))
    }
    syncBars()
    const offAppearance = onAppearanceApplied(syncBars)
    mq?.addEventListener?.('change', syncBars)
    return () => {
      offAppearance()
      mq?.removeEventListener?.('change', syncBars)
    }
  }, [skyHome, theme.mode, theme.sky])
}

export function Orb() {
  return <span className="mt-orb" aria-hidden="true"><b /><b /><b /><i /></span>
}

export function meteorStyle(value: Look): CSSProperties {
  return { '--mt-accent': workspaceAccent(value.accent), colorScheme: value.mode === 'auto' ? undefined : value.mode } as CSSProperties
}

export function PhoneSheet({ children, title, footer, ...props }: ComponentProps<typeof Dialog>) {
  const appearance = useLook()
  return <Dialog {...props} placement="bottom" data-meteor-sheet="" data-meteor-mode={appearance.mode}
    title={<span className="meteor-ui mt-sheet-title" style={meteorStyle(appearance)}>{title}</span>}
    footer={footer && <div className="meteor-ui mt-sheet-actions" style={meteorStyle(appearance)}>{footer}</div>}>
    <div className="meteor-ui" style={meteorStyle(appearance)}>{children}</div>
  </Dialog>
}

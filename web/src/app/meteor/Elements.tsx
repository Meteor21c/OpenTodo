import { useLayoutEffect, type ComponentProps, type CSSProperties } from 'react'
import { readAppearance } from '../../lib/appearance'
import { useUserPrefsRow } from '../../lib/localData'
import { look, type Look } from '../../lib/meteorLook'
import { Dialog } from '../../ui'
import './meteor.css'

// Reads the same appearance setting as the rest of the app. The device's
// previous Meteor look remains a fallback until the user chooses a theme.
export function useLook(): Look {
  const local = look.use()
  const row = useUserPrefsRow()
  const prefs = readAppearance(row)
  const mode = !row?.theme_mode ? local.mode : prefs.mode === 'system' ? 'auto' : prefs.mode
  const accent = prefs.custom ?? local.accent
  return { mode, sky: local.sky, accent }
}

export function useWorkspaceLook() {
  const theme = useLook()
  const { mode, accent, sky } = theme
  useLayoutEffect(() => {
    const root = document.body
    root.dataset.meteorMode = mode
    root.dataset.meteorSky = sky ? 'on' : 'off'
    root.style.setProperty('--mt-accent', accent)
    return () => {
      delete root.dataset.meteorMode
      delete root.dataset.meteorSky
      root.style.removeProperty('--mt-accent')
    }
  }, [mode, accent, sky])
  return theme
}

export function Orb() {
  return <span className="mt-orb" aria-hidden="true"><b /><b /><b /><i /></span>
}

export function meteorStyle(value: Look): CSSProperties {
  return { '--mt-accent': value.accent, colorScheme: value.mode === 'auto' ? undefined : value.mode } as CSSProperties
}

export function PhoneSheet({ children, title, footer, ...props }: ComponentProps<typeof Dialog>) {
  const appearance = useLook()
  return <Dialog {...props} placement="bottom" data-meteor-sheet="" data-meteor-mode={appearance.mode}
    title={<span className="meteor-ui mt-sheet-title" style={meteorStyle(appearance)}>{title}</span>}
    footer={footer && <div className="meteor-ui mt-sheet-actions" style={meteorStyle(appearance)}>{footer}</div>}>
    <div className="meteor-ui" style={meteorStyle(appearance)}>{children}</div>
  </Dialog>
}

import type { ComponentProps, CSSProperties } from 'react'
import { createStoredValue, jsonCodec } from '../../lib/deviceStorage'
import { Dialog } from '../../ui'
import './meteor.css'

export const colors = ['#1871ee', '#6157df', '#078674', '#d25432']
type Look = { mode: 'auto' | 'light' | 'dark'; accent: string; sky: boolean }
const initial: Look = { mode: 'auto', accent: colors[0], sky: true }

export const look = createStoredValue('ot.meteor.look', jsonCodec<Look>(initial, (v) => {
  const entry = v as Partial<Look> | null
  if (!entry || !entry.mode || !['auto', 'dark', 'light'].includes(entry.mode)) return null
  return entry.accent && colors.includes(entry.accent) && typeof entry.sky === 'boolean' ? entry as Look : null
}))

export function Orb() {
  return <span className="mt-orb" aria-hidden="true"><b /><b /><b /><i /></span>
}

export function meteorStyle(value: Look): CSSProperties {
  return { '--mt-accent': value.accent, colorScheme: value.mode === 'auto' ? undefined : value.mode } as CSSProperties
}

export function PhoneSheet({ children, title, footer, ...props }: ComponentProps<typeof Dialog>) {
  const appearance = look.use()
  return <Dialog {...props} placement="bottom" data-meteor-sheet="" data-meteor-mode={appearance.mode}
    title={<span className="meteor-ui mt-sheet-title" style={meteorStyle(appearance)}>{title}</span>}
    footer={footer && <div className="meteor-ui mt-sheet-actions" style={meteorStyle(appearance)}>{footer}</div>}>
    <div className="meteor-ui" style={meteorStyle(appearance)}>{children}</div>
  </Dialog>
}

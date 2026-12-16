import { CUSTOM_HEX } from './appearance'
import { createStoredValue, jsonCodec } from './deviceStorage'

// These are the values of the synced custom accent preference. Keep the
// original palette and storage key so existing devices retain their choice.
export const colors = ['#1871ee', '#6157df', '#078674', '#d25432']
export type Look = { mode: 'auto' | 'light' | 'dark'; accent: string; sky: boolean }
const initial: Look = { mode: 'auto', accent: colors[0], sky: true }

export const look = createStoredValue('ot.meteor.look', jsonCodec<Look>(initial, (v) => {
  const entry = v as Partial<Look> | null
  if (!entry || !entry.mode || !['auto', 'dark', 'light'].includes(entry.mode)) return null
  return typeof entry.accent === 'string' && CUSTOM_HEX.test(entry.accent) && typeof entry.sky === 'boolean' ? entry as Look : null
}))

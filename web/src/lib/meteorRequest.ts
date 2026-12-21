import { createStore } from './store'

// Manual quick-add and the standard distribution share the existing dialog.
export const meteorRequest = createStore<'sidebar' | 'sheet' | null>('meteorCapture', null)
export const meteorPhoneBuild = () => import.meta.env.VITE_METEOR_PHONE === '1'
export const meteorDesktopBuild = () => import.meta.env.VITE_METEOR_DESKTOP === '1'
export const meteorSelection = createStore<{ day: string | null }>('meteorSelection', { day: null })
export const meteorTarget = createStore<{ id: string; title: string } | null>('meteorTarget', null)
export const meteorPrefill = createStore<string | null>('meteorPrefill', null)
export const meteorOnboardingOpen = createStore<boolean>('meteorOnboardingOpen', false)

export function requestMeteorOnboarding(): void {
  meteorOnboardingOpen.set(true)
}

export function focusMeteorInput() {
  const entry = document.querySelector<HTMLElement>('[data-meteor-input]')
  if (!entry || entry.closest('[hidden],[inert]')) return false
  if (entry.tagName === 'BUTTON') entry.click()
  else entry.focus()
  return true
}

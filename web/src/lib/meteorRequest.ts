import { createStore } from './store'
import { createStoredValue } from './deviceStorage'

// Both the sidebar and the quick-add sheet open one lazy dialog in the shell.
// The visibility flag never holds the text of a task or a user's settings.
export const meteorRequest = createStore<'sidebar' | 'sheet' | 'phone' | null>('meteorCapture', null)

// Only the Meteor distribution opts into this home. Standard OpenTodo builds keep their own navigation.
export const meteorPhoneBuild = () => import.meta.env.VITE_METEOR_PHONE === '1'

// Keep the design choice on this device. Never put drafts in the navigation store.
export const classicPhone = createStoredValue('ot.meteor.classic', {
  parse: (v) => v === '1',
  serialize: (v: boolean) => v ? '1' : null,
})

export const meteorSelection = createStore<{ day: string | null; mode: 'day' | 'month' | 'list'; label?: string }>('meteorSelection', { day: null, mode: 'day' })

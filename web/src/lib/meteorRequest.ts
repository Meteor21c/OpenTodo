import { createSignal, createStore } from './store'
import type { CaptureTask } from '../meteor/parse'
import { createStoredValue } from './deviceStorage'

// Both the sidebar and the quick-add sheet open one lazy dialog in the shell.
// The visibility flag never holds the text of a task or a user's settings.
export const meteorRequest = createStore<'sidebar' | 'sheet' | 'phone' | null>('meteorCapture', null)

// Only the Meteor distribution opts into this home. Standard OpenTodo builds keep their own navigation.
export const meteorPhoneBuild = () => import.meta.env.VITE_METEOR_PHONE === '1'
export const meteorDesktopBuild = () => import.meta.env.VITE_METEOR_DESKTOP === '1'

// Only the mounted shell owns the desktop review. It survives navigation within
// that workspace, never a reload, sign-out or change of workspace.
export type Editing = { index: number; task: CaptureTask } | null
type Review = {
  text: string
  preview: { tasks: CaptureTask[]; source: 'ai' | 'local'; warning?: string } | null
  editing: Editing
  saving: boolean
  error: string
}
export function createReview(text = '') {
  const { subscribe, notify } = createSignal()
  let value: Review = { text, preview: null, editing: null, saving: false, error: '' }
  return {
    subscribe, read: () => value,
    change(patch: Partial<Review>) { value = { ...value, ...patch }; notify() },
  }
}
export type CaptureReview = ReturnType<typeof createReview>

// Keep the design choice on this device. Never put drafts in the navigation store.
const classicCodec = {
  parse: (v: string | null) => v === '1',
  serialize: (v: boolean) => v ? '1' : null,
}
export const classicPhone = createStoredValue('ot.meteor.classic', classicCodec)
export const classicDesktop = createStoredValue('ot.meteor.classicDesktop', classicCodec)

export const meteorSelection = createStore<{ day: string | null; mode: 'day' | 'month' | 'list'; label?: string }>('meteorSelection', { day: null, mode: 'day' })

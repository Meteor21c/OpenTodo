import { createStore } from './store'

// Both the sidebar and the quick-add sheet open one lazy dialog in the shell.
// The visibility flag never holds the text of a task or a user's settings.
export const meteorRequest = createStore<'sidebar' | 'sheet' | null>('meteorCapture', null)

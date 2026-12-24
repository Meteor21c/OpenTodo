import { validActions, type IntakeChoice } from '../meteor/intake'
import { validDraft, type CaptureResult, type CaptureTask } from '../meteor/parse'
import { readJSON, removeItem, writeJSON } from './deviceStorage'
import { encryptionSnapshot } from './e2ee'
import { createSignal } from './store'

export type Editing = { index: number; task: CaptureTask } | null
export type Destination = {
  day?: string
  projectId?: string
  assigneeId?: string
  label?: string
  shared?: boolean
  targetTaskId?: string
  targetTaskTitle?: string
}
type Review = {
  text: string
  destination: Destination
  preview: CaptureResult | null
  choice?: IntakeChoice
  editing: Editing
  minimised: boolean
  saving: boolean
  error: string
}
const initial = (text: string): Review => ({ text, destination: {}, preview: null, editing: null, minimised: false, saving: false, error: '' })

// Like comment drafts, the tab owns its unsent text. Signing out clears the
// ot.draft. namespace. Tabs cannot overwrite one another or revive a request.
const storage = (user: string) => 'ot.draft.meteor.' + user
export const reviewKey = (user: string, workspace: string, all = false) => JSON.stringify([user, workspace, all])
export function clearReviewStorage(user: string) {
  removeItem(storage(user), 'session')
}
function protectedAccount() {
  const enc = encryptionSnapshot()
  return enc.enabled || enc.recordMissing || !!enc.migration
}

function readScopes(user: string): Record<string, unknown> {
  return readJSON<Record<string, unknown>>(storage(user), {}, v =>
    v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null, 'session')
}

function restore(user: string, key: string) {
  const value = readScopes(user)[key] as Partial<Review> | undefined
  if (!value || typeof value.text !== 'string') return initial('')
  const out = initial(value.text)
  const d = value.destination
  if (d && typeof d === 'object' && !Array.isArray(d) &&
    (d.day === undefined || (typeof d.day === 'string' && /^\d{4}-\d\d-\d\d$/.test(d.day) && Number.isFinite(Date.parse(d.day)))) &&
    [d.projectId, d.assigneeId, d.label, d.targetTaskId, d.targetTaskTitle].every(x => x === undefined || typeof x === 'string') &&
    (d.shared === undefined || typeof d.shared === 'boolean')) out.destination = d
  if (value.choice && ['auto', 'quick', 'check', 'plan'].includes(value.choice)) out.choice = value.choice
  const { preview, editing } = value
  const waiting = preview?.kind === 'clarify' && typeof preview.question === 'string' && !!preview.question.trim() && validActions(preview.actions)
  const plan = preview?.mode === 'plan' && (preview.kind === 'plan' || preview.kind === 'answer') && typeof preview.answer === 'string' && !!preview.answer.trim()
  if (preview && Array.isArray(preview.tasks) && (preview.tasks.length ? preview.tasks.length <= 60 && preview.tasks.every(validDraft) : waiting || plan) &&
    (preview.source === 'ai' || preview.source === 'local') && (!preview.warning || typeof preview.warning === 'string')) {
    out.preview = preview
    out.minimised = value.minimised === true
    if (editing && Number.isInteger(editing.index) && preview.tasks[editing.index] && validDraft(editing.task)) out.editing = editing
  }
  return out
}

export function createReview(text = '', user = '', key?: string) {
  const { subscribe, notify } = createSignal()
  let value: Review = key && !protectedAccount() ? restore(user, key) : initial(text)
  return {
    subscribe, read: () => value,
    resolveDefault(workspace: string) {
      const emptyPrefix = reviewKey(user, '')
      if (!key || !workspace || !key.startsWith(emptyPrefix)) return
      const suffix = key.slice(emptyPrefix.length)
      if (suffix && !suffix.startsWith(':')) return
      const before = key
      key = reviewKey(user, workspace) + suffix
      if (protectedAccount()) return
      const drafts = readScopes(user)
      if (drafts[before] && !drafts[key]) {
        drafts[key] = drafts[before]
        delete drafts[before]
        writeJSON(storage(user), drafts, 'session')
      } else if (!value.text && !value.preview && drafts[key]) {
        value = restore(user, key)
        notify()
      }
    },
    change(patch: Partial<Review>) {
      value = { ...value, ...patch }
      if (key && !protectedAccount()) {
        const drafts = readScopes(user)
        const { text, preview, editing, destination, minimised, choice } = value
        if (text || preview) drafts[key] = { text, destination, preview, editing, minimised, choice }
        else delete drafts[key]
        if (Object.keys(drafts).length) writeJSON(storage(user), drafts, 'session')
        else clearReviewStorage(user)
      }
      notify()
    },
  }
}

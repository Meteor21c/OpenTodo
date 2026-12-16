// Chinese capture writes the same records as Quick Add. A category is a personal
// label, never a project: a model must not choose who gets to see these tasks.
import type { CaptureTask } from '../meteor/parse'
import { addDaysISO } from './dates'
import { MAX_DEFAULT_OFFSET } from './defaultReminder'
import { readJSON, writeJSON } from './deviceStorage'
import { uuid } from './ids'
import { findLabelByName, labelKey, LABEL_PALETTE } from './labels'
import { planNewTasks, type Change, type NewTaskInput } from './ops'
import type { Due } from './types'
import { applyBatch } from './undo'
import { preferredPlacement } from './userPrefs'
import { workspaceFields } from './workspaces'

const CAPTURE_ZONE = 'Asia/Shanghai'

export interface CapturePrefs {
  autoClassify: boolean
  defaultMinutes: number | null
  defaultUrgent: boolean
}

const defaults: CapturePrefs = { autoClassify: true, defaultMinutes: 10, defaultUrgent: false }
const prefsKey = (user: string) => 'ot.meteorCapture.' + user
const validOffset = (n: number | null) => n === null || (Number.isInteger(n) && n >= 0 && n <= MAX_DEFAULT_OFFSET)

export function capturePrefs(user: string): CapturePrefs {
  return readJSON(prefsKey(user), defaults, (v) => {
    if (!v || typeof v !== 'object') return null
    const { autoClassify, defaultMinutes, defaultUrgent } = v as CapturePrefs
    if (typeof autoClassify !== 'boolean' || typeof defaultUrgent !== 'boolean' || !validOffset(defaultMinutes)) return null
    return { autoClassify, defaultMinutes, defaultUrgent }
  })
}

export function saveCapturePrefs(user: string, prefs: CapturePrefs): void {
  if (validOffset(prefs.defaultMinutes)) writeJSON(prefsKey(user), prefs)
}

/** Timed captures are interpreted in Shanghai, even if another device is travelling. */
export function captureDue(value: string): Due | null {
  if (!value) return null
  if (!/^\d{4}-\d\d-\d\d(?:T(?:[01]\d|2[0-3]):[0-5]\d)?$/.test(value)) return null
  const [date, time] = value.split('T')
  if (addDaysISO(date, 0) !== date) return null
  return time ? { date, time, tz: CAPTURE_ZONE } : { date }
}

export function captureError(t: CaptureTask): string {
  if (!t.title.trim()) return '请填写事项名称。'
  if (t.due && !captureDue(t.due)) return '请检查日期和时间。'
  if (t.project.trim().length > 48) return '分类名称最多 48 个字符。'
  if (!validOffset(t.reminderMinutes)) return '提醒需提前 0 至 525600 个整分钟。'
  if (t.reminderMinutes !== null && !t.due) return '请选择日期，或取消提醒。'
  return ''
}

/** Plan label creation before applying one undoable, offline-capable batch. */
export async function saveCapture(tasks: readonly CaptureTask[]) {
  if (!tasks.length || tasks.some((t) => captureError(t))) throw new Error('请先检查每条事项。')
  const labels: Change[] = []
  const cache = new Map<string, string>()
  const workspace = await workspaceFields()
  const now = Date.now()
  async function labelIds(category: string) {
    const name = category.trim()
    if (!name) return []
    const key = labelKey(name)
    let id = cache.get(key) ?? (await findLabelByName(name))?.id
    if (!id) {
      id = uuid()
      const color = LABEL_PALETTE[labels.length % LABEL_PALETTE.length]
      labels.push({ entity: 'label', entityId: id, patch: {
        name, color, created_at: now, position: now + labels.length, deleted_at: null, ...workspace,
      } })
    }
    cache.set(key, id)
    return [id]
  }
  const inputs: NewTaskInput[] = []
  for (const t of tasks) {
    inputs.push({
      title: t.title.trim(), description: t.notes.trim(), due: captureDue(t.due),
      labels: await labelIds(t.project),
      reminders: t.reminderMinutes === null ? [] : [{ kind: 'offset', minutes: -t.reminderMinutes || 0 }],
    })
  }
  const { ids, changes } = await planNewTasks(inputs, await preferredPlacement())
  const urgent = new Set(ids.filter((_, i) => tasks[i].urgent && tasks[i].reminderMinutes !== null))
  for (const c of changes) {
    if (c.entity === 'reminder' && urgent.has(String(c.patch.task_id))) c.patch.urgent = true
  }
  const label = '已添加 ' + tasks.length + ' 条事项'
  const entry = await applyBatch([...labels, ...changes].map((c) => ({ ...c, create: true })), {
    source: 'bulk', label, remindersReviewed: true,
  })
  return { ids, label, undoId: entry?.id ?? null }
}

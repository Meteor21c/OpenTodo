import { db } from './db'
import { encryptionSnapshot } from './e2ee'
import { captureError } from './meteorCapture'
import { reviewKey, type Destination } from './meteorReview'
import { dismissReminder, snoozeReminder } from './reminders'
import { dueReminders } from './reminderWatcher'
import { canEditTask, currentUserId, membershipMap } from './sharing'
import { readWorkspaceState } from './workspaces'
import { validDraft, type CaptureTask } from '../meteor/parse'

export async function desktopTask(id: string, edit = false) {
  const task = await db.tasks.get(id)
  if (!task || task.deleted_at || (edit && !canEditTask(task, await membershipMap()))) return null
  return task
}

export interface DesktopRequest {
  action: 'parse' | 'save' | 'cancel' | 'open' | 'complete' | 'today' | 'notifications' | 'snooze' | 'dismiss' | 'refresh'
  session: string
  request: string
  text?: string
  ai?: boolean
  target?: string
  label?: string
  ticket?: string
  tasks?: CaptureTask[]
  id?: string
  fireAt?: number
  minutes?: number
}
export interface Review { ticket: string; destination: Destination; zone: string; count: number }
export const categories = ['科研', '教学', '学习', '工作', '生活', '其他']
export const changed = '账号或工作区已改变，请重新整理。'
const inactive = '此提醒已处理或改期。'
export const fail = (message: string) => ({ error: message })

export function reviewedTasks(review: Review, tasks: unknown): CaptureTask[] | null {
  if (!Array.isArray(tasks) || !tasks.length || tasks.length > review.count || !tasks.every(validDraft)) return null
  // The panel may edit personal fields. The only shared destination is the
  // one explicitly selected *before* this exact review was prepared.
  const clean = tasks.map(({ title, notes, project, due, deadline, reminderMinutes, urgent }) => ({
    title, notes, project, due, deadline, reminderMinutes, urgent: reminderMinutes !== null && urgent,
    zone: review.zone, ...review.destination,
  }))
  return clean.some(t => captureError(t)) ? null : clean
}

export async function currentScope(expected: string) {
  const [me, state] = await Promise.all([currentUserId(), readWorkspaceState()])
  const enc = encryptionSnapshot()
  return !!me && !enc.recordMissing && !enc.migration && (!enc.enabled || enc.unlocked) &&
    reviewKey(me, state.current, state.all) === expected
}

export async function notificationAction(req: DesktopRequest) {
  if (!req.id || !Number.isSafeInteger(req.fireAt)) return fail(inactive)
  const alarm = await db.reminders.get(req.id)
  if (!alarm || alarm.deleted_at) return fail(inactive)
  const [task, projects, prefs] = await Promise.all([db.tasks.get(alarm.task_id), db.projects.toArray(), db.userPrefs.get('me')])
  if (!task || dueReminders([alarm], new Map([[task.id, task]]), Date.now(), {},
    new Map(projects.map(p => [p.id, p])), prefs?.away)[0]?.reminder.fire_at !== req.fireAt) return fail(inactive)
  const now = Date.now()
  if (req.action === 'dismiss') await dismissReminder(alarm.id)
  else if (req.action === 'snooze' && req.minutes && [5, 10, 30].includes(req.minutes)) await snoozeReminder(alarm.id, now + req.minutes * 60000)
  else return fail('请选择稍后提醒的时间。')
  void import('./shellPublish').then(m => m.publishReminders()).catch(() => undefined)
  return { handled: true }
}

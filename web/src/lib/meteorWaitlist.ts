// Meteor Waitlist (待安排) data helpers: four color-coded Eisenhower quadrants
// (defaulting undated tasks to green "不紧急且不重要"), synced custom categories,
// two-way scheduling between Calendar/Today and Waitlist, and conservative
// personal-project matching during capture (meteor-waitlist-trash-ux).
import { mutate } from './ops'
import { uuid } from './ids'
import {
  type MeteorSchedulePrefs,
  type MeteorWaitCategory,
  type MeteorWaitColor,
  writeMeteorPrefs,
} from './meteorPrefs'
import type { Task, Due } from './types'

export type BuiltinWaitGroupId =
  | 'urgent_important'
  | 'not_urgent_important'
  | 'urgent_not_important'
  | 'not_urgent_not_important'

export interface WaitCategoryOption extends MeteorWaitCategory {
  builtin: boolean
}

export const DEFAULT_WAIT_GROUP: BuiltinWaitGroupId = 'not_urgent_not_important'

export const BUILTIN_WAIT_CATEGORIES: readonly WaitCategoryOption[] = [
  { id: 'urgent_important', name: '紧急且重要', color: 'crimson', builtin: true },
  { id: 'not_urgent_important', name: '不紧急但重要', color: 'orange', builtin: true },
  { id: 'urgent_not_important', name: '紧急但不重要', color: 'purple', builtin: true },
  { id: 'not_urgent_not_important', name: '不紧急且不重要', color: 'green', builtin: true },
] as const

export const CUSTOM_WAIT_COLOR_CHOICES: ReadonlyArray<{ id: MeteorWaitColor; label: string }> = [
  { id: 'blue', label: '蓝色' },
  { id: 'teal', label: '青色' },
  { id: 'amber', label: '琥珀' },
  { id: 'pink', label: '粉色' },
  { id: 'slate', label: '灰蓝' },
  { id: 'green', label: '绿色' },
  { id: 'purple', label: '紫色' },
  { id: 'orange', label: '橙色' },
  { id: 'crimson', label: '深红' },
]

export function isBuiltinWaitGroup(value: unknown): value is BuiltinWaitGroupId {
  return value === 'urgent_important'
    || value === 'not_urgent_important'
    || value === 'urgent_not_important'
    || value === 'not_urgent_not_important'
}

export function allWaitCategories(prefs: Pick<MeteorSchedulePrefs, 'waitCategories'>): WaitCategoryOption[] {
  return [
    ...BUILTIN_WAIT_CATEGORIES,
    ...(prefs.waitCategories ?? []).map((c) => ({ ...c, builtin: false })),
  ]
}

export function resolveWaitGroupId(
  rawGroup: string | null | undefined,
  prefs: Pick<MeteorSchedulePrefs, 'waitCategories'>,
): string {
  const id = (rawGroup ?? '').trim()
  if (!id) return DEFAULT_WAIT_GROUP
  if (isBuiltinWaitGroup(id)) return id
  if ((prefs.waitCategories ?? []).some((c) => c.id === id)) return id
  return DEFAULT_WAIT_GROUP
}

/** Open, non-deleted, undated tasks belong to Meteor Waitlist (待安排). */
export function isWaitlistTask(task: Pick<Task, 'completed_at' | 'deleted_at' | 'due'>): boolean {
  return !task.completed_at && !task.deleted_at && !task.due
}

/** Update the waiting category of a task without touching due/labels/project. */
export async function setTaskWaitGroup(taskId: string, waitGroup: string): Promise<void> {
  await mutate('task', taskId, { wait_group: waitGroup || DEFAULT_WAIT_GROUP })
}

/** Move a scheduled task back into Waitlist (clears due/start, keeps notes/labels/project). */
export async function moveTaskToWaitlist(taskId: string, waitGroup: string): Promise<void> {
  await mutate('task', taskId, {
    due: null,
    start: null,
    wait_group: waitGroup || DEFAULT_WAIT_GROUP,
  })
}

/** Schedule a Waitlist task onto a calendar date/time. */
export async function scheduleWaitlistTask(taskId: string, due: Due): Promise<void> {
  await mutate('task', taskId, { due, start: null })
}

/** Add a custom Waitlist category synced via user_prefs.meteor_prefs.waitCategories. */
export async function addWaitCategory(
  prefs: MeteorSchedulePrefs,
  name: string,
  color: MeteorWaitColor,
): Promise<MeteorWaitCategory | null> {
  const clean = name.trim().slice(0, 24)
  if (!clean) return null
  if (allWaitCategories(prefs).some((c) => c.name === clean)) return null
  const created: MeteorWaitCategory = { id: `custom_${uuid().slice(0, 8)}`, name: clean, color }
  await writeMeteorPrefs({ ...prefs, waitCategories: [...prefs.waitCategories, created] })
  return created
}

/** Remove a custom Waitlist category; existing tasks fall back cleanly to DEFAULT_WAIT_GROUP on read. */
export async function removeWaitCategory(prefs: MeteorSchedulePrefs, id: string): Promise<void> {
  const next = prefs.waitCategories.filter((c) => c.id !== id)
  await writeMeteorPrefs({ ...prefs, waitCategories: next })
}

/**
 * Conservative local matching for personal non-shared projects during capture:
 * never forces a project; only matches when the text explicitly names a project
 * (at least 2 chars), preferring the longest match.
 */
export function matchPersonalProject(rawText: string, personalProjects?: readonly string[]): string {
  if (!personalProjects?.length) return ''
  const text = rawText.trim().toLowerCase()
  if (!text) return ''
  let best = ''
  for (const name of personalProjects) {
    const clean = name.trim()
    if ([...clean].length < 2) continue
    if (text.includes(clean.toLowerCase()) && clean.length > best.length) {
      best = clean
    }
  }
  return best
}

/** Local heuristic for undated task quadrant; defaults to green (不紧急且不重要). */
export function guessLocalWaitGroup(rawText: string): BuiltinWaitGroupId {
  const urgent = /紧急|加急|马上|立刻|赶紧|急事|很急|火速/.test(rawText) && !/不紧急|不急/.test(rawText)
  const important = /重要|关键|核心|必须|务必/.test(rawText) && !/不重要/.test(rawText)
  if (urgent && important) return 'urgent_important'
  if (important) return 'not_urgent_important'
  if (urgent) return 'urgent_not_important'
  return DEFAULT_WAIT_GROUP
}

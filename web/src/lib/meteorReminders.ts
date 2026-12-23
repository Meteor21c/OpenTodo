// Meteor reminder governance, device urgent-alarm opt-in, mode guide versioning
// and collaborative shared-project urgent push (meteor-reminders-and-urgent-push).
import { useLiveQuery } from 'dexie-react-hooks'
import { dueToInstant, instantToLocalDue, viewerZone } from './dates'
import { db, getMeta, setMeta } from './db'
import { readJSON, writeJSON } from './deviceStorage'
import { uuid } from './ids'
import {
  readMeteorPrefs,
  writeMeteorPrefs,
  type MeteorDevicePlatform,
  type MeteorDeviceRecord,
  type MeteorSchedulePrefs,
} from './meteorPrefs'
import { META_ACCEPT_URGENT } from './meteorReminderFilter'
import { getDeviceId } from './ops'
import { heldAway, inQuietProject, type ProjectLink } from './reminderWatcher'
import { nextFireAt } from './repeatReminder'
import { shell } from './shell'
import type { Membership, Project, Reminder, Task } from './types'
import { USER_PREFS_ID } from './userPrefs'

/** Bump only when phone/desktop reminder behavior meaningfully changes. */
export const REMINDER_GUIDE_VERSION = 1

export type ReminderMode = 'normal' | 'urgent'
export type ReminderScope = 'device' | 'sync'

export interface UrgentPushPayload {
  id: string
  by: string
  at: number
}

export interface ArrivedUrgentItem {
  reminderId: string
  taskId: string
  title: string
  fireAt: number
}

export interface PendingCollabPushItem {
  pushId: string
  taskId: string
  projectId: string
  projectName: string
  title: string
  senderId: string
  senderName: string
  pushedAt: number
  /** Default local YYYY-MM-DDTHH:mm alarm time for one-tap acceptance. */
  defaultAlarmAt: string
  hasTaskTime: boolean
}

const DEVICE_HEARTBEAT_MS = 6 * 60 * 60 * 1000
const WEEK_MS = 7 * 24 * 60 * 60 * 1000
const HOUR_MS = 60 * 60 * 1000

const scopeKey = (userId: string) => 'ot.meteorCapture.scope.' + userId
const guideKey = (userId: string) => 'ot.meteor.reminderGuide.' + userId
const acceptKey = (userId: string) => 'ot.meteor.acceptUrgent.' + userId
const seenKey = (userId: string) => 'ot.meteor.seenUrgent.' + userId
const pushKey = (userId: string) => 'ot.meteor.pushHandled.' + userId

/** Detect the current client platform for device labeling, capabilities and tutorials. */
export function detectDevicePlatform(): MeteorDevicePlatform {
  const s = shell()
  if (s?.platform === 'ios') return 'ios'
  if (s?.platform === 'android') return 'android'
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : ''
  const plat = typeof navigator !== 'undefined' ? navigator.platform : ''
  if (s?.platform === 'desktop' || (typeof window !== 'undefined' && !!window.meteorDesktop)) {
    return /win/i.test(plat) || /windows/i.test(ua) ? 'windows' : 'mac'
  }
  return 'web'
}

export function supportsUrgentAlarms(platform: MeteorDevicePlatform): boolean {
  return platform !== 'web'
}

export function defaultDeviceName(platform: MeteorDevicePlatform): string {
  switch (platform) {
    case 'mac': return 'Mac 桌面端'
    case 'windows': return 'Windows 桌面端'
    case 'ios': return 'iPhone 客户端'
    case 'android': return 'Android 客户端'
    default: return '网页浏览器'
  }
}

export function platformShortLabel(platform: MeteorDevicePlatform): string {
  switch (platform) {
    case 'mac': return 'Mac'
    case 'windows': return 'Windows'
    case 'ios': return 'iPhone'
    case 'android': return 'Android'
    default: return '网页'
  }
}

/**
 * Default absolute reminder civil time when manually enabling a reminder on an
 * undated task: today (or tomorrow if past 23:00) at current time + 1 hour.
 */
export function defaultCaptureReminderAt(now = Date.now(), zone = viewerZone()): string {
  const local = instantToLocalDue(now + HOUR_MS, zone)
  return `${local.date}T${local.time ?? '09:00'}`
}

/** Convert an absolute civil YYYY-MM-DDTHH:mm string in `zone` to an epoch ms instant. */
export function parseAbsoluteReminderAt(value: string, zone = viewerZone()): number | null {
  if (!/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) return null
  const [date, time] = value.split('T')
  const ms = dueToInstant({ date, time, tz: zone }, zone)
  return Number.isFinite(ms) ? ms : null
}

/** Format an epoch ms instant as local civil YYYY-MM-DDTHH:mm in `zone`. */
export function formatAbsoluteReminderAt(ms: number, zone = viewerZone()): string {
  const local = instantToLocalDue(ms, zone)
  return `${local.date}T${local.time ?? '09:00'}`
}

export function reminderScopePref(userId: string): ReminderScope {
  return readJSON<ReminderScope>(scopeKey(userId), 'sync', (v) => (v === 'device' || v === 'sync' ? v : null))
}

export function saveReminderScopePref(userId: string, scope: ReminderScope): void {
  writeJSON(scopeKey(userId), scope)
}

type GuideState = { normal?: number; urgent?: number }

export function needsReminderGuide(userId: string, mode: ReminderMode): boolean {
  const saved = readJSON<GuideState>(guideKey(userId), {}, (v) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as GuideState) : null))
  return saved[mode] !== REMINDER_GUIDE_VERSION
}

export function dismissReminderGuide(userId: string, mode: ReminderMode, permanently: boolean): void {
  if (!permanently) return
  const saved = readJSON<GuideState>(guideKey(userId), {}, (v) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as GuideState) : null))
  writeJSON(guideKey(userId), { ...saved, [mode]: REMINDER_GUIDE_VERSION })
}

/** Local fast mirror of this device's urgent alarm opt-in (defaults to false). */
export function localAcceptUrgent(userId: string): boolean {
  return readJSON<boolean>(acceptKey(userId), false, (v) => (typeof v === 'boolean' ? v : null))
}

export function eligibleUrgentDevices(prefs: MeteorSchedulePrefs): MeteorDeviceRecord[] {
  return Object.values(prefs.devices)
    .filter((d) => d.platform !== 'web' && d.acceptUrgent)
    .sort((a, b) => b.lastSyncedAt - a.lastSyncedAt)
}

export async function setDeviceAcceptUrgent(
  userId: string,
  enabled: boolean,
  opts: { platform?: MeteorDevicePlatform; appVersion?: string; now?: number } = {},
): Promise<boolean> {
  const platform = opts.platform ?? detectDevicePlatform()
  const next = supportsUrgentAlarms(platform) ? enabled : false
  const deviceId = await getDeviceId()
  writeJSON(acceptKey(userId), next)
  await setMeta(META_ACCEPT_URGENT, next)
  const row = await db.userPrefs.get(USER_PREFS_ID)
  const prefs = readMeteorPrefs(row)
  const existing = prefs.devices[deviceId]
  const now = opts.now ?? Date.now()
  const record: MeteorDeviceRecord = {
    id: deviceId,
    platform,
    name: existing?.customName && existing.name ? existing.name : existing?.name || defaultDeviceName(platform),
    ...(existing?.customName ? { customName: true } : {}),
    acceptUrgent: next,
    appVersion: opts.appVersion ?? existing?.appVersion ?? '',
    lastSyncedAt: now,
  }
  await writeMeteorPrefs({ ...prefs, devices: { ...prefs.devices, [deviceId]: record } })
  if (shell()?.capabilities.includes('reminders')) {
    void import('./shellPublish').then((m) => m.publishReminders()).catch(() => undefined)
  }
  return next
}

export async function renameDeviceRecord(deviceId: string, name: string): Promise<void> {
  const clean = name.trim().slice(0, 48)
  if (!clean) return
  const row = await db.userPrefs.get(USER_PREFS_ID)
  const prefs = readMeteorPrefs(row)
  const existing = prefs.devices[deviceId]
  if (!existing) return
  await writeMeteorPrefs({
    ...prefs,
    devices: { ...prefs.devices, [deviceId]: { ...existing, name: clean, customName: true } },
  })
}

export async function removeDeviceRecord(deviceId: string): Promise<void> {
  const row = await db.userPrefs.get(USER_PREFS_ID)
  const prefs = readMeteorPrefs(row)
  if (!prefs.devices[deviceId]) return
  const next = { ...prefs.devices }
  delete next[deviceId]
  await writeMeteorPrefs({ ...prefs, devices: next })
}

/**
 * Ensure the current device is present in `meteor_prefs.devices` and local meta
 * mirrors its `acceptUrgent` state without writing unnecessary ops on every render.
 */
export async function syncCurrentDeviceRecord(
  userId: string,
  appVersion: string,
  now = Date.now(),
  platform = detectDevicePlatform(),
): Promise<MeteorDeviceRecord> {
  const deviceId = await getDeviceId()
  const row = await db.userPrefs.get(USER_PREFS_ID)
  const prefs = readMeteorPrefs(row)
  const existing = prefs.devices[deviceId]
  const canUrgent = supportsUrgentAlarms(platform)
  const acceptUrgent = canUrgent && (existing ? existing.acceptUrgent : localAcceptUrgent(userId))
  writeJSON(acceptKey(userId), acceptUrgent)
  await setMeta(META_ACCEPT_URGENT, acceptUrgent)

  const record: MeteorDeviceRecord = {
    id: deviceId,
    platform,
    name: existing?.customName && existing.name ? existing.name : defaultDeviceName(platform),
    ...(existing?.customName ? { customName: true } : {}),
    acceptUrgent,
    appVersion,
    lastSyncedAt: now,
  }
  const stale = !existing ||
    existing.platform !== record.platform ||
    existing.acceptUrgent !== record.acceptUrgent ||
    existing.appVersion !== record.appVersion ||
    now - existing.lastSyncedAt >= DEVICE_HEARTBEAT_MS
  if (stale) {
    await writeMeteorPrefs({ ...prefs, devices: { ...prefs.devices, [deviceId]: record } })
  }
  return record
}

type SeenUrgentMap = Record<string, number>

export function readSeenUrgent(userId: string): SeenUrgentMap {
  return readJSON<SeenUrgentMap>(seenKey(userId), {}, (v) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as SeenUrgentMap) : null))
}

export function markUrgentSeen(userId: string, entries: ReadonlyArray<{ id: string; fireAt: number }>): void {
  if (!entries.length) return
  const map = { ...readSeenUrgent(userId) }
  for (const e of entries) map[e.id] = e.fireAt
  const keys = Object.keys(map)
  if (keys.length > 200) {
    keys.sort((a, b) => map[b] - map[a])
    for (const drop of keys.slice(200)) delete map[drop]
  }
  writeJSON(seenKey(userId), map)
}

/**
 * Find future synced urgent reminders that arrived from another device and have
 * not yet been acknowledged in the foreground on this opted-in device.
 */
export function findArrivedUrgentReminders(input: {
  reminders: readonly Reminder[]
  tasks: readonly Task[]
  projects: readonly ProjectLink[]
  userId: string
  currentDeviceId: string
  acceptUrgent: boolean
  now: number
  away?: string
  hideTitles?: boolean
}): ArrivedUrgentItem[] {
  if (!input.acceptUrgent || !input.currentDeviceId) return []
  const seen = readSeenUrgent(input.userId)
  const taskById = new Map(input.tasks.map((t) => [t.id, t]))
  const projectById = new Map(input.projects.map((p) => [p.id, p]))
  const out: ArrivedUrgentItem[] = []

  for (const stored of input.reminders) {
    if (stored.deleted_at || stored.urgent !== true) continue
    const only = typeof stored.only_device === 'string' ? stored.only_device.trim() : ''
    if (only && only !== input.currentDeviceId) continue
    // Reminders created or marked urgent on THIS device never self-notify.
    if (stored._clock?.created_at?.device === input.currentDeviceId || stored._clock?.urgent?.device === input.currentDeviceId) continue

    const task = taskById.get(stored.task_id)
    if (!task || task.deleted_at || task.completed_at) continue
    if (inQuietProject(task.project_id, projectById)) continue

    const next = stored.fire_at != null && stored.fire_at < input.now ? nextFireAt(stored, task, input.now) : null
    const fireAt = next ?? stored.fire_at
    if (fireAt == null || fireAt < input.now || fireAt > input.now + WEEK_MS) continue
    if (stored.dismissed_at != null && stored.dismissed_at >= fireAt) continue
    if (heldAway(input.away, fireAt)) continue
    if (seen[stored.id] === fireAt) continue

    out.push({
      reminderId: stored.id,
      taskId: task.id,
      title: input.hideTitles ? '日程事项' : (task.title || '未命名事项'),
      fireAt,
    })
  }
  return out.sort((a, b) => a.fireAt - b.fireAt)
}

/** Parse compact `task.urgent_push` JSON; returns null when ordinary/empty/malformed. */
export function readUrgentPush(task?: Pick<Task, 'urgent_push'> | null): UrgentPushPayload | null {
  const raw = task?.urgent_push
  if (typeof raw !== 'string' || !raw.trim()) return null
  try {
    const parsed = JSON.parse(raw) as Partial<UrgentPushPayload> | null
    if (!parsed || typeof parsed !== 'object') return null
    const id = typeof parsed.id === 'string' ? parsed.id.trim().slice(0, 64) : ''
    const by = typeof parsed.by === 'string' ? parsed.by.trim().slice(0, 64) : ''
    const at = typeof parsed.at === 'number' && Number.isFinite(parsed.at) && parsed.at > 0 ? Math.trunc(parsed.at) : 0
    if (!id || !by || !at) return null
    return { id, by, at }
  } catch {
    return null
  }
}

export function createUrgentPush(userId: string, now = Date.now()): string {
  return JSON.stringify({ id: uuid(), by: userId, at: now } satisfies UrgentPushPayload)
}

export type HandledPushMap = Record<string, 'added' | 'ignored'>

export function readHandledPushes(userId: string): HandledPushMap {
  return readJSON<HandledPushMap>(pushKey(userId), {}, (v) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as HandledPushMap) : null))
}

export function markPushesHandled(userId: string, pushIds: readonly string[], status: 'added' | 'ignored'): void {
  if (!pushIds.length) return
  const map = { ...readHandledPushes(userId) }
  for (const id of pushIds) map[id] = status
  const keys = Object.keys(map)
  if (keys.length > 300) {
    for (const drop of keys.slice(0, keys.length - 300)) delete map[drop]
  }
  writeJSON(pushKey(userId), map)
}

/** Default local YYYY-MM-DDTHH:mm alarm time for a collaborative urgent push row. */
export function defaultAlarmAtForTask(task: Pick<Task, 'due'>, now = Date.now(), zone = viewerZone()): { at: string; hasTaskTime: boolean } {
  if (task.due?.date) {
    if (task.due.time) {
      const ms = dueToInstant(task.due, zone)
      if (Number.isFinite(ms)) return { at: formatAbsoluteReminderAt(ms, zone), hasTaskTime: true }
    }
    return { at: `${task.due.date}T09:00`, hasTaskTime: true }
  }
  return { at: defaultCaptureReminderAt(now, zone), hasTaskTime: false }
}

/** Collect unhandled collaborative urgent pushes across shared projects for the current member. */
export function findPendingCollabPushes(input: {
  tasks: readonly Task[]
  projects: readonly Project[]
  memberships: ReadonlyMap<string, Membership>
  userId: string
  handled: HandledPushMap
  sessionDeferred: ReadonlySet<string>
  now: number
  zone?: string
}): PendingCollabPushItem[] {
  const zone = input.zone ?? viewerZone()
  const projectById = new Map(input.projects.map((p) => [p.id, p]))
  const out: PendingCollabPushItem[] = []

  for (const task of input.tasks) {
    if (task.deleted_at || task.completed_at || !task.project_id) continue
    const membership = input.memberships.get(task.project_id)
    if (!membership) continue
    const project = projectById.get(task.project_id)
    if (!project || project.deleted_at || project.archived) continue

    const push = readUrgentPush(task)
    if (!push || push.by === input.userId) continue
    if (input.handled[push.id] || input.sessionDeferred.has(push.id)) continue

    const sender = membership.members.find((m) => m.userId === push.by)
    const def = defaultAlarmAtForTask(task, input.now, zone)
    out.push({
      pushId: push.id,
      taskId: task.id,
      projectId: project.id,
      projectName: project.name || '共享项目',
      title: task.title || '未命名事项',
      senderId: push.by,
      senderName: sender?.name || sender?.email || '协作者',
      pushedAt: push.at,
      defaultAlarmAt: def.at,
      hasTaskTime: def.hasTaskTime,
    })
  }
  return out.sort((a, b) => b.pushedAt - a.pushedAt || a.taskId.localeCompare(b.taskId))
}

/** Live reactive list of all stored personal reminders (for Meteor foreground sync notices). */
export function useAllReminders(): Reminder[] | undefined {
  return useLiveQuery(() => db.reminders.toArray(), [])
}

export type DeviceNotifHealth = 'checking' | 'on' | 'local-only' | 'off' | 'denied' | 'unsupported'

/**
 * Passive, zero-network local read of this device's ordinary notification status.
 * Never prompts the OS or hits `/api/v1/push/key`.
 * Distinguishes unsupported browsers, foreground-only fallback, and full push/shell readiness (P1-3).
 */
export async function readDeviceNotifHealth(inShell: boolean): Promise<DeviceNotifHealth> {
  const browserPerm = typeof Notification === 'undefined' ? 'unsupported' : Notification.permission
  if (inShell) {
    const [enabled, autoOff] = await Promise.all([
      getMeta<boolean>('shell:notifications', true),
      getMeta<boolean>('shell:notificationsAutoOff', false),
    ])
    if (autoOff || browserPerm === 'denied') return 'denied'
    return enabled ? 'on' : 'off'
  }
  if (browserPerm === 'unsupported') return 'unsupported'
  if (browserPerm === 'denied') return 'denied'
  const pushEnabled = await getMeta<boolean>('push:enabled', false)
  if (browserPerm === 'granted') {
    return pushEnabled ? 'on' : 'local-only'
  }
  return 'off'
}

export async function setLocalPushEnabledMeta(enabled: boolean): Promise<void> {
  await setMeta('push:enabled', enabled)
}

export async function readStoredPushIncludeContent(): Promise<boolean> {
  return getMeta<boolean>('push:includeContent', false)
}

// Personal Meteor scheduling and proactive tracking preferences, synced through
// additive user_prefs.meteor_prefs (encrypted for E2EE accounts, personal scope only).
import { useMemo } from 'react'
import { useUserPrefsRow } from './localData'
import { mutate } from './ops'
import type { UserPrefs } from './types'
import { USER_PREFS_ID } from './userPrefs'

export type WeekendPolicy = 'ask' | 'prev' | 'keep'

export interface TrackingMute {
  /** Hide until this local YYYY-MM-DD (inclusive), unless state signature changes. */
  until: string
  /** Deterministic state signature when muted so new changes resurface immediately. */
  sig: string
}

export type MeteorDevicePlatform = 'mac' | 'windows' | 'ios' | 'android' | 'web'

export interface MeteorDeviceRecord {
  id: string
  platform: MeteorDevicePlatform
  name: string
  customName?: boolean
  acceptUrgent: boolean
  appVersion: string
  lastSyncedAt: number
}

export type MeteorWaitColor = 'crimson' | 'orange' | 'purple' | 'green' | 'blue' | 'teal' | 'amber' | 'pink' | 'slate'

export interface MeteorWaitCategory {
  id: string
  name: string
  color: MeteorWaitColor
}

export interface MeteorSchedulePrefs {
  weekendDefault: WeekendPolicy
  deferThreshold: number
  deadlineLeadDays: number
  /** Keyword -> personal category label name, viewable/editable/deletable by user. */
  categoryRules: Record<string, string>
  /** Task ID -> mute record. */
  muted: Record<string, TrackingMute>
  /** Synced personal client directory for urgent alarm opt-in and naming. */
  devices: Record<string, MeteorDeviceRecord>
  /** Synced user-defined Waitlist categories (meteor-waitlist-trash-ux). */
  waitCategories: MeteorWaitCategory[]
  /** Automatically detect locations during smart capture (meteor-locations-scoped-ai-calendar-agent). */
  autoLocation: boolean
}

export const DEFAULT_METEOR_PREFS: MeteorSchedulePrefs = {
  weekendDefault: 'ask',
  deferThreshold: 3,
  deadlineLeadDays: 3,
  categoryRules: {},
  muted: {},
  devices: {},
  waitCategories: [],
  autoLocation: true,
}

const MAX_RULES = 50
const MAX_MUTES = 100
const MAX_DEVICES = 12
const MAX_WAIT_CATEGORIES = 12
const ISO_DAY = /^\d{4}-\d\d-\d\d$/
const PLATFORMS = new Set<MeteorDevicePlatform>(['mac', 'windows', 'ios', 'android', 'web'])
const WAIT_COLORS = new Set<MeteorWaitColor>(['crimson', 'orange', 'purple', 'green', 'blue', 'teal', 'amber', 'pink', 'slate'])
const BUILTIN_WAIT_IDS = new Set(['urgent_important', 'not_urgent_important', 'urgent_not_important', 'not_urgent_not_important'])

function cleanWaitCategories(raw: unknown): MeteorWaitCategory[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: MeteorWaitCategory[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const rec = item as Partial<MeteorWaitCategory>
    const id = typeof rec.id === 'string' ? rec.id.trim().slice(0, 48) : ''
    const name = typeof rec.name === 'string' ? rec.name.trim().slice(0, 24) : ''
    const color: MeteorWaitColor = typeof rec.color === 'string' && WAIT_COLORS.has(rec.color as MeteorWaitColor)
      ? (rec.color as MeteorWaitColor) : 'blue'
    if (!id || !name || BUILTIN_WAIT_IDS.has(id) || seen.has(id)) continue
    seen.add(id)
    out.push({ id, name, color })
    if (out.length >= MAX_WAIT_CATEGORIES) break
  }
  return out
}

function validPlatform(value: unknown): MeteorDevicePlatform {
  return typeof value === 'string' && PLATFORMS.has(value as MeteorDevicePlatform) ? (value as MeteorDevicePlatform) : 'web'
}

function cleanDevices(raw: unknown): Record<string, MeteorDeviceRecord> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const entries: MeteorDeviceRecord[] = []
  for (const [id, item] of Object.entries(raw as Record<string, unknown>)) {
    const cleanId = id.trim().slice(0, 80)
    if (!cleanId || !item || typeof item !== 'object' || Array.isArray(item)) continue
    const rec = item as Partial<MeteorDeviceRecord>
    const platform = validPlatform(rec.platform)
    const name = typeof rec.name === 'string' ? rec.name.trim().slice(0, 48) : ''
    const appVersion = typeof rec.appVersion === 'string' ? rec.appVersion.trim().slice(0, 32) : ''
    const lastSyncedAt = typeof rec.lastSyncedAt === 'number' && Number.isFinite(rec.lastSyncedAt) && rec.lastSyncedAt > 0
      ? Math.trunc(rec.lastSyncedAt) : 0
    if (!name) continue
    entries.push({
      id: cleanId,
      platform,
      name,
      ...(rec.customName === true ? { customName: true } : {}),
      acceptUrgent: platform !== 'web' && rec.acceptUrgent === true,
      appVersion,
      lastSyncedAt,
    })
  }
  entries.sort((a, b) => b.lastSyncedAt - a.lastSyncedAt || a.id.localeCompare(b.id))
  const out: Record<string, MeteorDeviceRecord> = {}
  for (const entry of entries.slice(0, MAX_DEVICES)) out[entry.id] = entry
  return out
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : fallback
}

function validWeekend(value: unknown): WeekendPolicy {
  return value === 'prev' || value === 'keep' || value === 'ask' ? value : 'ask'
}

export function readMeteorPrefs(row?: Pick<UserPrefs, 'meteor_prefs'> | null): MeteorSchedulePrefs {
  const raw = row?.meteor_prefs
  if (typeof raw !== 'string' || !raw.trim()) {
    return { ...DEFAULT_METEOR_PREFS, categoryRules: {}, muted: {}, devices: {}, waitCategories: [] }
  }
  try {
    const parsed = JSON.parse(raw) as Partial<MeteorSchedulePrefs> | null
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ...DEFAULT_METEOR_PREFS, categoryRules: {}, muted: {}, devices: {}, waitCategories: [] }
    }
    const categoryRules: Record<string, string> = {}
    if (parsed.categoryRules && typeof parsed.categoryRules === 'object' && !Array.isArray(parsed.categoryRules)) {
      for (const [k, v] of Object.entries(parsed.categoryRules)) {
        const key = k.trim().slice(0, 32)
        const val = typeof v === 'string' ? v.trim().slice(0, 48) : ''
        if (key && val && Object.keys(categoryRules).length < MAX_RULES) categoryRules[key] = val
      }
    }
    const muted: Record<string, TrackingMute> = {}
    if (parsed.muted && typeof parsed.muted === 'object' && !Array.isArray(parsed.muted)) {
      for (const [id, entry] of Object.entries(parsed.muted)) {
        if (!id || !entry || typeof entry !== 'object' || Array.isArray(entry)) continue
        const until = typeof entry.until === 'string' && ISO_DAY.test(entry.until) ? entry.until : ''
        const sig = typeof entry.sig === 'string' ? entry.sig.slice(0, 120) : ''
        if (until && sig && Object.keys(muted).length < MAX_MUTES) muted[id] = { until, sig }
      }
    }
    return {
      weekendDefault: validWeekend(parsed.weekendDefault),
      deferThreshold: clampInt(parsed.deferThreshold, DEFAULT_METEOR_PREFS.deferThreshold, 2, 10),
      deadlineLeadDays: clampInt(parsed.deadlineLeadDays, DEFAULT_METEOR_PREFS.deadlineLeadDays, 1, 14),
      categoryRules,
      muted,
      devices: cleanDevices(parsed.devices),
      waitCategories: cleanWaitCategories(parsed.waitCategories),
      autoLocation: parsed.autoLocation !== false,
    }
  } catch {
    return { ...DEFAULT_METEOR_PREFS, categoryRules: {}, muted: {}, devices: {}, waitCategories: [] }
  }
}

export type MeteorSchedulePrefsInput = Omit<MeteorSchedulePrefs, 'devices' | 'waitCategories' | 'autoLocation'> & {
  devices?: Record<string, MeteorDeviceRecord>
  waitCategories?: MeteorWaitCategory[]
  autoLocation?: boolean
}

export function serializeMeteorPrefs(prefs: MeteorSchedulePrefsInput): string {
  const clean: MeteorSchedulePrefs = {
    weekendDefault: validWeekend(prefs.weekendDefault),
    deferThreshold: clampInt(prefs.deferThreshold, DEFAULT_METEOR_PREFS.deferThreshold, 2, 10),
    deadlineLeadDays: clampInt(prefs.deadlineLeadDays, DEFAULT_METEOR_PREFS.deadlineLeadDays, 1, 14),
    categoryRules: {},
    muted: {},
    devices: cleanDevices(prefs.devices ?? {}),
    waitCategories: cleanWaitCategories(prefs.waitCategories ?? []),
    autoLocation: prefs.autoLocation !== false,
  }
  for (const [k, v] of Object.entries(prefs.categoryRules)) {
    const key = k.trim().slice(0, 32)
    const val = v.trim().slice(0, 48)
    if (key && val && Object.keys(clean.categoryRules).length < MAX_RULES) clean.categoryRules[key] = val
  }
  for (const [id, m] of Object.entries(prefs.muted)) {
    if (id && ISO_DAY.test(m.until) && m.sig && Object.keys(clean.muted).length < MAX_MUTES) {
      clean.muted[id] = { until: m.until, sig: m.sig.slice(0, 120) }
    }
  }
  if (
    clean.weekendDefault === DEFAULT_METEOR_PREFS.weekendDefault &&
    clean.deferThreshold === DEFAULT_METEOR_PREFS.deferThreshold &&
    clean.deadlineLeadDays === DEFAULT_METEOR_PREFS.deadlineLeadDays &&
    Object.keys(clean.categoryRules).length === 0 &&
    Object.keys(clean.muted).length === 0 &&
    Object.keys(clean.devices).length === 0 &&
    clean.waitCategories.length === 0 &&
    clean.autoLocation === DEFAULT_METEOR_PREFS.autoLocation
  ) {
    return ''
  }
  return JSON.stringify(clean)
}

export async function writeMeteorPrefs(next: MeteorSchedulePrefsInput): Promise<void> {
  await mutate('user_prefs', USER_PREFS_ID, { meteor_prefs: serializeMeteorPrefs(next) })
}

export function useMeteorPrefs(): MeteorSchedulePrefs {
  const row = useUserPrefsRow()
  return useMemo(() => readMeteorPrefs(row), [row])
}

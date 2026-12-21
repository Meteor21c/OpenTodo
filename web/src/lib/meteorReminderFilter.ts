// Minimal entry-safe device reminder filter (meteor-reminders-and-urgent-push).
// Kept separate from meteorReminders.ts so shellPublish and reminderWatcher
// stay lean within the first-load bundle budget.
import { getMeta } from './db'
import type { Reminder } from './types'

/** Local Dexie meta key recording whether this device opts in to synced urgent alarms. */
export const META_ACCEPT_URGENT = 'meteor:acceptUrgent'

export interface ReminderDeliveryPolicy {
  deviceId: string | null
  /** Explicit boolean when set on this device; null when never configured. */
  acceptUrgent: boolean | null
  /** True in Meteor stable builds or once this device wrote an explicit opt-in flag. */
  enforceUrgentOptIn: boolean
}

export function isMeteorStableBuild(): boolean {
  return import.meta.env.VITE_METEOR_STABLE === '1'
}

export async function readReminderDeliveryPolicy(): Promise<ReminderDeliveryPolicy> {
  const [deviceId, rawAccept] = await Promise.all([
    getMeta<string | null>('device', null),
    getMeta<boolean | null>(META_ACCEPT_URGENT, null),
  ])
  const acceptUrgent = typeof rawAccept === 'boolean' ? rawAccept : null
  return {
    deviceId: typeof deviceId === 'string' && deviceId ? deviceId : null,
    acceptUrgent,
    enforceUrgentOptIn: isMeteorStableBuild() || acceptUrgent !== null,
  }
}

/**
 * Whether `reminder` should be scheduled or shown on the current device:
 * 1) A reminder scoped to `only_device` fires only on that matching device.
 * 2) When per-device urgent opt-in is active, synced urgent reminders (`urgent: true`
 *    without a matching `only_device`) fire only when this device explicitly enabled
 *    urgent alarm reception (`acceptUrgent === true`).
 * 3) Ordinary reminders fire on all devices unless scoped to another device.
 */
export function shouldDeliverReminderOnDevice(
  reminder: Pick<Reminder, 'urgent' | 'only_device'>,
  policy?: ReminderDeliveryPolicy | null,
): boolean {
  if (!policy) return true
  const only = typeof reminder.only_device === 'string' ? reminder.only_device.trim() : ''
  if (only) {
    return !!policy.deviceId && only === policy.deviceId
  }
  if (reminder.urgent === true && policy.enforceUrgentOptIn) {
    return policy.acceptUrgent === true
  }
  return true
}

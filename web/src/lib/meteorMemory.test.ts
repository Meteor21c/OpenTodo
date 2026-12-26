// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db, useDatabase } from './db'
import { publishEncryption } from './e2ee'
import { resetDeviceId } from './ops'
import { setCurrentUserId } from './sharing'
import { deleteScheduleMemory, memoryMarkdown, planningHints, readScheduleMemories, saveScheduleMemory } from './meteorMemory'
import { matchingRules, memoryStatus, normalizeRule, selectHints, type ScheduleMemory } from './meteorMemoryRules'
import { saveShareCandidatesPref } from './meteorCapture'
import * as sync from './sync'

const day = '2027-01-04'
const one: ScheduleMemory = { id: 'a', createdAt: 1, kind: 'duration', activity: '备课', minutes: 45, paused: false, share: true, source: 'manual' }
const local = { ...one, id: 'b', share: false, from: day, until: day, minutes: 60 }
const hours: ScheduleMemory = { ...one, kind: 'hours', activity: '', start: '10:00', end: '18:00', minutes: undefined }
const pick = (rules: ScheduleMemory[], text = '帮我安排备课', to = day) => selectHints(rules, text, day, to)
describe('date-specific planning preferences', () => {
  it('checks the target day and every day of a range, never the day the request is made', () => {
    expect(pick([{ ...one, weekdays: [1], until: day }])).toHaveLength(1)
    expect(pick([{ ...one, weekdays: [2] }, { ...one, from: '2027-01-05' }, { ...one, until: '2026-12-31' }])).toEqual([])
    expect(pick([{ ...one, until: day }], '备课', '2027-01-06')).toEqual([])
    expect(pick([one], '备课', '2027-01-11')).toEqual([])
    expect(memoryStatus(local, '2027-01-05')).toBe('expired')
  })
  it('gives the current instruction and private exceptions priority without leaking custom activity text', () => {
    expect(pick([one], '只备课 30 分钟')).toEqual([])
    expect(pick([one, local])).toEqual([])
    expect(matchingRules([one, local], day, '准备教案', '')[0].minutes).toBe(60)
    expect(pick([{ ...one, activity: '内部资料' }], '内部资料')).toEqual([])
    expect(pick([hours, { ...one, kind: 'reminder' }], '上午备课，不用提醒')).toEqual([])
    expect(pick([{ ...one, paused: true }, { ...one, source: 'blocked' }])).toEqual([])
  })
  it('only sends bounded typed values for relevant activities and discloses zero-minute reminders', () => {
    const rules: ScheduleMemory[] = [one, { ...one, kind: 'reminder', minutes: 0 }, hours, { ...hours, kind: 'break' }, { ...one, kind: 'buffer', activity: '' }]
    expect(pick(rules)).toEqual([{ kind: 'duration', minutes: 45, activity: '备课' }, { kind: 'reminder', minutes: 0, activity: '备课' }, { kind: 'hours', start: '10:00', end: '18:00' }])
    expect(pick([rules[4]])).toEqual([])
    expect(pick([rules[4]], '明天通勤')).toEqual([{ kind: 'buffer', minutes: 45 }])
  })
  it('rejects malformed types, dates, durations and ranges', () => {
    for (const invalid of [{ ...one, minutes: -1 }, { ...one, from: '2027-02-29' }, { ...one, weekdays: [0] }, { ...hours, start: '20:00' }, { ...one, kind: 'new' as const }]) {
      expect(normalizeRule(invalid as ScheduleMemory)).toBeNull()
    }
    expect(normalizeRule({ ...one, source: 'blocked' })).toEqual({ kind: 'duration', activity: '备课', paused: true, source: 'blocked', share: false })
  })
})

let seq = 0
describe('personal schedule rule store', () => {
  beforeEach(async () => {
    useDatabase('mem-r38-' + seq++)
    resetDeviceId()
    await setCurrentUserId('owner')
    await db.workspaces.put({ id: 'mine', ownerId: 'owner', name: 'mine', default: true, role: 'owner', features: {}, icon: '', color: '' })
    saveShareCandidatesPref('owner', true)
  })
  afterEach(() => { publishEncryption({ enabled: false, unlocked: false }); vi.restoreAllMocks() })
  it('never reactivates deleted rows by editing or by stale undo', async () => {
    const key = await saveScheduleMemory(one)
    expect(await saveScheduleMemory(one)).toBe(key)
    const restore = await deleteScheduleMemory(key)
    await expect(saveScheduleMemory(local, key)).rejects.toThrow()
    expect(await readScheduleMemories()).toEqual([])
    await restore()
    const later = await deleteScheduleMemory(key)
    await expect(restore()).rejects.toThrow()
    await setCurrentUserId('another')
    await expect(later()).rejects.toThrow()
  })
  it('keeps evidence, non-values, suppression and deleted text out of markdown and of model context', async () => {
    const id = await saveScheduleMemory(one)
    await saveScheduleMemory({ ...one, activity: '阅读', source: 'blocked' })
    const rows = await readScheduleMemories()
    expect(memoryMarkdown(rows)).toContain('备课')
    expect(memoryMarkdown(rows)).not.toContain('阅读')
    await db.meteorMemories.update(id, { deleted_at: 0 })
    expect(memoryMarkdown(await readScheduleMemories())).not.toContain('备课')
    for (const value of ['not json', 'enc:xxxxxxxx', JSON.stringify({ v: 2, ...one })]) {
      await db.meteorMemories.update(id, { deleted_at: null, value })
      expect(await readScheduleMemories()).toHaveLength(1)
    }
  })
  it('rechecks device consent, fresh sync, account protection and actual workspace before sending', async () => {
    const ready = vi.spyOn(sync, 'memorySyncReady').mockReturnValue(true)
    await saveScheduleMemory(one)
    const hints = () => planningHints('备课', { from: day, to: day })
    expect(await hints()).toHaveLength(1)
    ready.mockReturnValue(false)
    expect(await hints()).toEqual([])
    ready.mockReturnValue(true)
    saveShareCandidatesPref('owner', false)
    expect(await hints()).toEqual([])
    saveShareCandidatesPref('owner', true)
    publishEncryption({ enabled: true, unlocked: true })
    expect(await hints()).toEqual([])
    publishEncryption({ enabled: false, unlocked: false })
    await db.workspaces.update('mine', { ownerId: 'somebody-else' })
    expect(await hints()).toEqual([])
  })
})

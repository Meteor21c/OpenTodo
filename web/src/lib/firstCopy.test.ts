import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// OpenSpec change notes-compaction-at-scale D3: the first copy of the account
// asks the server to leave out note history, until its last page.
const syncCalls = vi.fn()
vi.mock('./api', async (orig) => ({
  FIRST_COPY_FEATURE: (await orig<typeof import('./api')>()).FIRST_COPY_FEATURE,
  api: {
    sync: (...args: unknown[]) => syncCalls(...args),
    calendarEvents: async () => ({ events: [], subscriptions: [] }),
    listNotifications: async () => ({ notifications: [], unread: 0 }),
  },
  ApiError: class ApiError extends Error {
    constructor(public status: number, public code: string, message: string) {
      super(message)
    }
  },
}))

import { db, getMeta, setMeta, useDatabase } from './db'
import { mutate, resetDeviceId } from './ops'
import { heldCount, requeueHeld } from './limits'
import type { Op } from './types'
import { FIRST_COPY_META, syncNow } from './sync'

let n = 0
beforeEach(() => {
  useDatabase(`first-copy-${Date.now()}-${n++}`)
  resetDeviceId()
  syncCalls.mockReset()
  vi.stubGlobal('navigator', { onLine: true })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const page = (cursor: number, hasMore: boolean) => async () => ({ applied: 0, ops: [], cursor, hasMore, serverTime: Date.now(), rejected: [] })
const firstCopyFlags = () => syncCalls.mock.calls.map((c) => c[6])

describe('first copy of the account', () => {
  it('asks for the latest note documents from cursor 0 to the last page, then never again', async () => {
    syncCalls.mockImplementationOnce(page(1000, true)).mockImplementationOnce(page(2000, true)).mockImplementationOnce(page(2500, false))
    await syncNow()
    expect(firstCopyFlags()).toEqual([true, true, true])
    expect(await getMeta<boolean>(FIRST_COPY_META, true)).toBe(false)
    syncCalls.mockImplementationOnce(page(2600, false))
    await syncNow()
    expect(firstCopyFlags()[3]).toBe(false)
  })

  it('continues an interrupted first copy after a reload', async () => {
    syncCalls.mockImplementationOnce(page(1000, true)).mockImplementationOnce(async () => {
      throw new Error('offline')
    })
    await syncNow().catch(() => undefined)
    expect(await getMeta<boolean>(FIRST_COPY_META, false)).toBe(true)
    syncCalls.mockImplementationOnce(page(2000, false))
    await syncNow()
    expect(firstCopyFlags()).toEqual([true, true, true])
    expect(await getMeta<boolean>(FIRST_COPY_META, true)).toBe(false)
  })

  it('does not ask on a device that already holds the account', async () => {
    await setMeta('cursor', 500)
    syncCalls.mockImplementationOnce(page(600, false))
    await syncNow()
    expect(firstCopyFlags()).toEqual([false])
  })
})

describe('one-time personal schedule rule replay', () => {
  const rule = (id: string): Op => ({ id, entity: 'meteor_memory', entityId: id, field: 'value', value: '{"minutes":20}', ts: 1, device: 'desktop' })
  const replay = (id: string, next: string) => async () => ({
    ...(await page(500, !!next)()), ops: [rule(id)], meteorMemoryNext: next,
  })

  it('recovers only skipped rows with a pre-upgrade cursor, resumes an interrupted page and stops asking', async () => {
    await setMeta('cursor', 500)
    await mutate('meteor_memory', 'a', { value: '{"minutes":30}' })
    syncCalls.mockImplementationOnce(replay('a', 'a')).mockRejectedValueOnce(new Error('offline'))
    await syncNow().catch(() => undefined)
    expect(await db.meteorMemories.get('a')).toMatchObject({ value: '{"minutes":30}' })
    syncCalls.mockImplementationOnce(replay('b', '')).mockImplementationOnce(page(510, false))
    await syncNow()
    await syncNow()
    expect(syncCalls.mock.calls.map((c) => [c[1], c[7]])).toEqual([[500, ''], [500, 'a'], [500, 'a'], [500, undefined]])
    expect(await getMeta('cursor', 0)).toBe(510)
    expect(await db.meteorMemories.count()).toBe(2)
  })

  it('does not issue a replay alongside a new account copy or on its next incremental pull', async () => {
    syncCalls.mockImplementationOnce(page(100, true)).mockImplementationOnce(page(200, false)).mockImplementationOnce(page(220, false))
    await syncNow()
    await syncNow()
    expect(syncCalls.mock.calls.map((c) => c[7])).toEqual([undefined, undefined, undefined])
  })

  it('retries a deleted rule as a whole after a server upgrade without reviving it or keeping changes held forever', async () => {
    await setMeta('cursor', 500)
    await mutate('meteor_memory', 'a', { value: '{"minutes":40}', created_at: 1, deleted_at: null })
    await mutate('meteor_memory', 'a', { deleted_at: 2 })
    syncCalls.mockImplementationOnce(async (_d: string, _cursor: number, sent: Op[]) => ({
      ...(await page(500, false)()), rejected: sent.map(({ id }) => ({ id, reason: 'unknown_field' })),
    }))
    await syncNow()
    expect(await heldCount()).toBe(4)
    expect(await requeueHeld()).toBe(3) // The older deleted_at:null has already lost.
    syncCalls.mockImplementationOnce(async () => ({ ...(await page(503, false)()), meteorMemoryNext: '' }))
    await syncNow()
    const sent = syncCalls.mock.calls[1][2] as Op[]
    expect(sent.map(o => [o.field, o.value])).toEqual([['value', '{"minutes":40}'], ['created_at', 1], ['deleted_at', 2]])
    expect(await db.meteorMemories.get('a')).toMatchObject({ deleted_at: 2 })
    expect(await heldCount()).toBe(0)
    expect(await db.outbox.count()).toBe(0)
  })

  it('an older server holds only unknown rule writes, then retries them unchanged after upgrade', async () => {
    await setMeta('cursor', 500)
    await mutate('meteor_memory', 'a', { value: '{"minutes":40}' })
    await mutate('task', 't1', { title: 'ordinary task' })
    syncCalls.mockImplementationOnce(async (_d: string, _cursor: number, sent: Op[]) => ({
      ...(await page(550, false)()), rejected: sent.filter((o) => o.entity === 'meteor_memory').map(({ id }) => ({ id, reason: 'unknown_field' })),
    }))
    await syncNow()
    expect(await heldCount()).toBe(1)
    expect(await db.outbox.count()).toBe(0)
    expect(await requeueHeld()).toBe(1)
    syncCalls.mockImplementationOnce(replay('b', ''))
    await syncNow()
    expect(syncCalls.mock.calls[1][7]).toBe('')
    expect(syncCalls.mock.calls[1][2]).toEqual([expect.objectContaining({ entity: 'meteor_memory', value: '{"minutes":40}' })])
    expect(await heldCount()).toBe(0)
    expect(await db.meteorMemories.count()).toBe(2)
  })
})

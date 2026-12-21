// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const syncState = vi.hoisted(() => ({
  synced: {
    state: 'idle' as const,
    pending: 0,
    lastSyncedAt: 1 as number | null,
    error: null,
    live: false,
    rejected: null,
  },
  unsynced: {
    state: 'idle' as const,
    pending: 0,
    lastSyncedAt: null as number | null,
    error: null,
    live: false,
    rejected: null,
  },
  lastSyncedAt: 1 as number | null,
}))
vi.mock('../../lib/sync', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/sync')>()),
  useSyncStatus: () => (syncState.lastSyncedAt !== null ? syncState.synced : syncState.unsynced),
}))

import { db, useDatabase } from '../../lib/db'
import { setDemo } from '../../lib/demo'
import { meteorOnboardingOpen, meteorPrefill } from '../../lib/meteorRequest'
import { resetDeviceId } from '../../lib/ops'
import type { User } from '../../lib/types'
import { click, flush, minWidthPx, mockFetch, render, waitFor } from '../../ui/test-utils'
import { navigate } from '../router'
import { Shell } from '../Shell'
import {
  isMeteorOnboardingDone,
  METEOR_ONBOARDING_STORAGE_KEY,
  METEOR_ONBOARDING_VERSION,
  onboardingCopy,
} from './onboardingCopy'

const TEST_USER: User = {
  id: 'u-onboard',
  email: 'onboard@example.com',
  name: '流星用户',
  role: 'member',
  createdAt: 0,
}

let seq = 0
let width = 1280
const origMatchMedia = window.matchMedia
let providerCalls = 0

beforeEach(() => {
  useDatabase(`meteor-onboarding-${Date.now()}-${seq++}`)
  resetDeviceId()
  localStorage.clear()
  sessionStorage.clear()
  setDemo(null)
  syncState.lastSyncedAt = 1
  width = 1280
  providerCalls = 0
  meteorOnboardingOpen.set(false)
  meteorPrefill.set(null)
  vi.stubEnv('VITE_METEOR_STABLE', '1')
  vi.stubEnv('VITE_METEOR_DESKTOP', '1')
  vi.stubEnv('VITE_METEOR_PHONE', '1')
  window.matchMedia = ((q: string) => ({
    matches: minWidthPx(q) <= width,
    media: q,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia
  mockFetch((_method, path) => {
    if (path.startsWith('/api/meteor/status')) return { available: false }
    if (path.startsWith('/api/meteor/parse')) {
      providerCalls++
      return { tasks: [] }
    }
    return {}
  })
})

afterEach(() => {
  window.matchMedia = origMatchMedia
  meteorOnboardingOpen.set(false)
  meteorPrefill.set(null)
  setDemo(null)
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

const tour = () => document.querySelector<HTMLElement>('[data-testid="meteor-onboarding-tour"]')
// The tour decides from live reads (sync state, demo state, localStorage, blocking overlays)
// that emit no "decided not to open" event; wait past the 180 ms auto-open timer to assert absence.
// eslint-disable-next-line test-hygiene/no-fixed-wait -- negative assertion past the 180ms auto-open delay
const tourSettled = () => flush(260)

describe('Per-device 5-step Meteor spotlight onboarding tour (R26)', () => {
  it('auto-opens once on a fresh device, steps across Today -> Calendar -> Lists -> Collaboration, and prefills sample on Today without DB writes or AI calls', async () => {
    navigate({ view: 'today' })
    const r = await render(<Shell user={TEST_USER} onLogout={() => {}} />)
    try {
      await waitFor(() => tour()?.getAttribute('data-tour-step') === 'today-focus')
      expect(tour()?.textContent).toContain('每天从「今天」开始')
      expect(tour()?.textContent).toContain('第 1 步 / 共 5 步')

      // Step 2: Today smart capture
      await click(document.querySelector('[data-testid="meteor-onboarding-next"]')!)
      await waitFor(() => tour()?.getAttribute('data-tour-step') === 'today-capture')
      expect(location.pathname).toBe('/today')
      expect(tour()?.textContent).toContain('一句话安排时间、地点与提醒')

      // Step 3: Calendar (desktop adaptive copy mentions 拖拽拉框)
      await click(document.querySelector('[data-testid="meteor-onboarding-next"]')!)
      await waitFor(() => tour()?.getAttribute('data-tour-step') === 'calendar-agent')
      expect(location.pathname).toBe('/month')
      expect(tour()?.textContent).toContain('拖拽拉框')

      // Step 4: Lists & Waitlist 4-card hub (/lists)
      await click(document.querySelector('[data-testid="meteor-onboarding-next"]')!)
      await waitFor(() => tour()?.getAttribute('data-tour-step') === 'lists-waitlist')
      expect(location.pathname).toBe('/lists')
      expect(tour()?.textContent).toContain('没定时间放「待安排」')

      // Step 5: Collaboration & Try Sample finish
      await click(document.querySelector('[data-testid="meteor-onboarding-next"]')!)
      await waitFor(() => tour()?.getAttribute('data-tour-step') === 'collab-finish')
      expect(location.pathname).toBe('/collaboration')
      expect(tour()?.textContent).toContain('多人配合时再用「协作」')

      await click(document.querySelector('[data-testid="meteor-onboarding-sample"]')!)
      await waitFor(() => !tour() && location.pathname === '/today')
      expect(isMeteorOnboardingDone()).toBe(true)
      expect(localStorage.getItem(METEOR_ONBOARDING_STORAGE_KEY)).toBe(String(METEOR_ONBOARDING_VERSION))

      await waitFor(() => {
        const input = document.querySelector<HTMLTextAreaElement>('textarea[data-meteor-input]')
        return input?.value === onboardingCopy.samplePrompt
      })
      expect(providerCalls).toBe(0)
      expect(await db.tasks.count()).toBe(0)
    } finally {
      await r.unmount()
    }

    // Re-mounting on the same device does NOT auto-open again
    const r2 = await render(<Shell user={TEST_USER} onLogout={() => {}} />)
    try {
      await tourSettled()
      expect(tour()).toBeNull()
    } finally {
      await r2.unmount()
    }
  })

  it('shows phone-tailored Calendar guidance, supports instant skip without countdown, and replays from Help', async () => {
    width = 390
    navigate({ view: 'today' })
    const r = await render(<Shell user={TEST_USER} onLogout={() => {}} />)
    try {
      await waitFor(() => tour()?.getAttribute('data-tour-step') === 'today-focus')

      // Jump directly to Step 3 via step dot
      const dots = document.querySelectorAll<HTMLButtonElement>('.mt-tour-dot')
      expect(dots).toHaveLength(5)
      await click(dots[2]!)
      await waitFor(() => tour()?.getAttribute('data-tour-step') === 'calendar-agent')
      expect(tour()?.textContent).toContain('点「多选」勾选')
      expect(tour()?.textContent).not.toContain('拖拽拉框')

      // Instant skip returns to Today and marks done
      await click(document.querySelector('[data-testid="meteor-onboarding-skip"]')!)
      await waitFor(() => !tour() && location.pathname === '/today')
      expect(isMeteorOnboardingDone()).toBe(true)

      // Navigate to /help and click "重新查看新手引导"
      await act(async () => navigate({ view: 'help' }))
      await waitFor(() => !!document.querySelector('[data-testid="meteor-help-replay-btn"]'))
      await click(document.querySelector('[data-testid="meteor-help-replay-btn"]')!)
      await waitFor(() => tour()?.getAttribute('data-tour-step') === 'today-focus' && location.pathname === '/today')
    } finally {
      await r.unmount()
    }
  })

  it('waits while a blocking dialog is open and never auto-opens before first sync or on demo', async () => {
    syncState.lastSyncedAt = null
    navigate({ view: 'today' })
    const rUnsynced = await render(<Shell user={TEST_USER} onLogout={() => {}} />)
    try {
      await tourSettled()
      expect(tour()).toBeNull()
    } finally {
      await rUnsynced.unmount()
    }

    syncState.lastSyncedAt = 1
    setDemo({ token: 't', sandboxHours: { idle: 2, max: 24 }, resetsAt: 0 })
    const rDemo = await render(<Shell user={TEST_USER} onLogout={() => {}} />)
    try {
      await tourSettled()
      expect(tour()).toBeNull()
    } finally {
      await rDemo.unmount()
    }

    // Blocking dialog avoidance: mount a blocking dialog before Shell -> tour waits until blocking dialog is removed
    setDemo(null)
    const blocker = document.createElement('div')
    blocker.setAttribute('role', 'dialog')
    document.body.appendChild(blocker)
    const rBlocked = await render(<Shell user={TEST_USER} onLogout={() => {}} />)
    try {
      await tourSettled()
      expect(tour()).toBeNull()
      await act(async () => {
        blocker.remove()
      })
      await waitFor(() => tour()?.getAttribute('data-tour-step') === 'today-focus')
    } finally {
      blocker.remove()
      await rBlocked.unmount()
    }
  })
})

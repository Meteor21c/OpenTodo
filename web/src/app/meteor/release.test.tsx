// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { click, render, waitFor } from '../../ui/test-utils'
import type { TrustRecord } from '../../lib/appTrust'
import * as trust from '../../lib/appTrust'
import { writeString } from '../../lib/deviceStorage'
import { available, candidate, checkRelease, current, deferRelease, deferred, fromTrust, releaseText, updateProgress } from './release'
import ReleaseNotice, { ReleaseCard } from './ReleaseNotice'

const version = current.build.slice(1).replace(/\d+$/, n => String(Number(n) + 1))
const next = { ...current, build: 'v' + version, version: current.version.replace(/\d+$/, n => String(Number(n) + 1)), notes: ['新的安排方式'] }
const record = {
  mode: 'signed', keys: [], refuse: false, announced: [],
  current: { version, payloadHash: 'abc', cache: 'c', files: {}, at: 1, meteor: next },
  lastCheck: { at: 1, version, passed: true, refused: false },
  verified: { version, payloadHash: 'abc' },
} satisfies TrustRecord

afterEach(() => {
  delete window.meteorDesktop
  available.set(null)
  updateProgress.set(null)
  writeString('meteor.updateDeferred', null)
  writeString('meteor.releaseSeen', null)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('Meteor stable distribution', () => {
  it('only offers a signed, staged and strictly newer stable release', () => {
    expect(fromTrust(record)).toEqual(next)
    expect(fromTrust({ ...record, mode: 'preview' })).toBe('refused')
    expect(fromTrust({ ...record, lastCheck: { ...record.lastCheck, passed: false } })).toBe('refused')
    expect(fromTrust({ ...record, verified: { version, payloadHash: 'wrong' } })).toBe('refused')
    expect(candidate(current, current.build.slice(1))).toBe('current')
    expect(candidate(next, current.build.slice(1))).toBe('refused')
    expect(candidate({ ...next, channel: 'preview' }, version)).toBe('refused')
    expect(candidate({ ...next, version: current.version }, version)).toBe('refused')
    expect(candidate({ ...next, notes: [4] }, version)).toBe('refused')
    expect(candidate({ ...next, build: 'v1.21.1-meteor.9' }, '1.21.1-meteor.9')).toBe('refused')
    expect(fromTrust(null)).toBe('unknown')
  })
  it('defers only this build, for six hours', () => {
    deferRelease(next.build, 100)
    expect(deferred(next.build, 101)).toBe(true)
    expect(deferred(current.build, 101)).toBe(false)
    expect(deferred(next.build, 100 + 6 * 3600_000)).toBe(false)
  })
  it('resends an in-flight manual check when a new worker takes over', async () => {
    const old = { postMessage: vi.fn() }
    const workers = Object.assign(new EventTarget(), { controller: old })
    vi.spyOn(trust, 'loadTrust').mockResolvedValue(record)
    vi.stubGlobal('navigator', { onLine: true, serviceWorker: workers })
    const result = checkRelease()
    await waitFor(() => old.postMessage.mock.calls.length === 1)
    const updated = vi.fn((_: unknown, ports: MessagePort[]) => {
      ports[0].postMessage('installed')
      ports[0].close()
    })
    workers.controller = { postMessage: updated }
    workers.dispatchEvent(new Event('controllerchange'))
    expect(await result).toEqual(next)
    workers.dispatchEvent(new Event('controllerchange'))
    expect(updated).toHaveBeenCalledTimes(1)
  })
  it('does not make a network request while offline', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    vi.stubGlobal('navigator', { onLine: false })
    expect(await checkRelease()).toBe('offline')
    expect(fetch).not.toHaveBeenCalled()
  })
  it('rejects invalid network metadata in a web view without workers', async () => {
    vi.stubGlobal('navigator', { onLine: true })
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')))
    expect(await checkRelease()).toBe('refused')
  })
  it('presents native updates in the app, hands off only to preferences, and supports later', async () => {
    const publish = vi.fn(async (event: Record<string, unknown>) => event.kind === 'update-status' ? next.version : null)
    window.meteorDesktop = { protocol: 1, publish }
    const r = await render(<><ReleaseNotice ready={false} /><ReleaseCard /></>)
    try {
      const button = (label: string) => [...r.container.querySelectorAll('button')].find(b => b.textContent === label)!
      await waitFor(() => !!button(releaseText.review))
      await click(button(releaseText.review))
      expect(publish).toHaveBeenCalledWith({ kind: 'preferences' })
      expect(publish).not.toHaveBeenCalledWith(expect.objectContaining({ kind: 'install' }))
      window.dispatchEvent(new CustomEvent('meteor:upgrade', { detail: next.version }))
      await waitFor(() => !!button(releaseText.later))
      await click(button(releaseText.later))
      expect(deferred('desktop-' + next.version)).toBe(true)
      expect(button(releaseText.settings)).toBeTruthy()
    } finally { await r.unmount() }
  })
  it('keeps the profile action after dismissing the notice, without a reload', async () => {
    available.set(next)
    const r = await render(<><ReleaseNotice ready={false} /><ReleaseCard /></>)
    try {
      const button = (label: string) => [...r.container.querySelectorAll('button')].find(b => b.textContent === label)!
      await click(button(releaseText.updates))
      expect(r.container.textContent).toContain(next.notes[0])
      await click(button(releaseText.later))
      await waitFor(() => !r.container.querySelector('[data-update-banner]'))
      expect(r.container.querySelector('[data-release]')?.textContent).toContain(releaseText.now)
      expect(deferred(next.build)).toBe(true)
    } finally { await r.unmount() }
  })
  it('shows determinate download progress and clears it when the update is ready', async () => {
    const workers = Object.assign(new EventTarget(), { controller: { postMessage: vi.fn() } })
    vi.stubGlobal('navigator', { onLine: true, serviceWorker: workers })
    const loadSpy = vi.spyOn(trust, 'loadTrust').mockResolvedValue(null)
    const r = await render(<><ReleaseNotice ready={false} /><ReleaseCard /></>)
    try {
      workers.dispatchEvent(Object.assign(new Event('message'), {
        data: { type: 'opentodo-app', state: 'progress', progress: { phase: 'downloading', version, done: 120, total: 240 } },
      }))
      await waitFor(() => r.container.textContent?.includes(releaseText.downloading(120, 240)) ?? false)
      const bar = r.container.querySelector('[role="progressbar"]')
      expect(bar?.getAttribute('aria-valuenow')).toBe('50')
      loadSpy.mockResolvedValue(record)
      workers.dispatchEvent(Object.assign(new Event('message'), {
        data: { type: 'opentodo-app', state: 'ready', version },
      }))
      await waitFor(() => !r.container.querySelector('[role="progressbar"]') && (r.container.textContent?.includes(releaseText.now) ?? false))
    } finally { await r.unmount() }
  })
  it('keeps a manual check alive past the stall window while progress events arrive', async () => {
    vi.useFakeTimers()
    try {
      let port: MessagePort | null = null
      const controller = {
        postMessage: vi.fn((_: unknown, ports: MessagePort[]) => { port = ports[0] }),
      }
      const workers = Object.assign(new EventTarget(), { controller })
      vi.spyOn(trust, 'loadTrust').mockResolvedValue(record)
      vi.stubGlobal('navigator', { onLine: true, serviceWorker: workers })
      const promise = checkRelease()
      await vi.advanceTimersByTimeAsync(30_000)
      workers.dispatchEvent(Object.assign(new Event('message'), {
        data: { type: 'opentodo-app', state: 'progress', progress: { phase: 'downloading', version, done: 100, total: 291 } },
      }))
      await vi.advanceTimersByTimeAsync(30_000)
      port!.postMessage('installed')
      port!.close()
      expect(await promise).toEqual(next)
    } finally {
      vi.useRealTimers()
    }
  })
})

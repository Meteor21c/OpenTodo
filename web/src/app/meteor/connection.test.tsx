// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { User } from '../../lib/types'
import { click, render, waitFor } from '../../ui/test-utils'
import { searchSettingsRanked } from '../settingsIndex'
import { workspaceSettings } from './appearanceSettings'
import { authorizationURL, connectionPath, copy } from './connection'
import ConnectionCard from './ConnectionCard'

const site = 'https://todo.example.org'
const issuer = 'https://api.meteor21c.fun'
const initial = {
  client_id: 'meteor-todo', redirect_uri: site + connectionPath + '/callback', scope: 'todo.chat',
  response_type: 'code', state: 'x'.repeat(43), code_challenge: 'y'.repeat(43), code_challenge_method: 'S256',
}
const url = (base = issuer, q = initial) => base + '/oauth/todo/authorize?' + new URLSearchParams(q)
const linked = { connection: 'current-selection', enabled: true, linked: true, group: '个人分组', model: 'text-1', expiresAt: '2027-02-01T00:00:00Z' }
const action = (name: string) => [...document.querySelectorAll('button')].find(b => b.textContent === name)!
const reply = (data: unknown) => new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } })

beforeEach(() => { history.replaceState(null, '', '/settings/ai') })
afterEach(() => {
  delete window.meteorDesktop
  delete window.opentodoShell
  vi.unstubAllGlobals()
  history.replaceState(null, '', '/')
})

describe('personal Meteor login', () => {
  it('allows only the registered issuer and a matched pair of separate preview ports', () => {
    expect(authorizationURL(url(), site, false)).toBe(url())
    const local = 'http://127.0.0.1:45678'
    const localRequest = { ...initial, redirect_uri: local + connectionPath + '/callback' }
    const sample = url('http://127.0.0.1:12345', localRequest)
    expect(authorizationURL(sample, local, true)).toBe(sample)
    for (const invalid of [url('https://elsewhere.example'), url() + '&state=extra', url() + '#else', sample,
      url(issuer, { ...initial, scope: 'management' }), url(issuer, { ...initial, code_challenge_method: 'plain' })]) {
      expect(() => authorizationURL(invalid, site, false)).toThrow()
    }
    expect(() => authorizationURL(sample, site, true)).toThrow()
    expect(() => authorizationURL(url(local, localRequest), local, true)).toThrow()
  })
  it('also counts repeated fields on iOS 16 and Android WebView 111 without URLSearchParams.size', () => {
    const prototype = Object.getPrototypeOf(new URL(site).searchParams)
    const size = Object.getOwnPropertyDescriptor(prototype, 'size')
    Reflect.deleteProperty(prototype, 'size')
    try {
      expect(new URL(site).searchParams.size).toBeUndefined()
      expect(authorizationURL(url(), site, false)).toBe(url())
      expect(() => authorizationURL(url() + '&state=' + initial.state, site, false)).toThrow()
      expect(() => authorizationURL(url() + '&next=other', site, false)).toThrow()
    } finally {
      if (size) Object.defineProperty(prototype, 'size', size)
    }
  })
  it.each(['ios', 'android', 'browser'] as const)('uses the appropriate sign-in navigation on %s', async platform => {
    const assign = vi.fn()
    vi.stubGlobal('location', { origin: site, href: site + '/settings/ai', search: '', assign })
    if (platform !== 'browser') window.opentodoShell = { bridge: 1, platform, app: '1.21.1', capabilities: [] }
    vi.stubGlobal('fetch', vi.fn(async (u: string) => reply(u.endsWith('/start') ? { url: url() } : { enabled: true, linked: false })))
    const r = await render(<ConnectionCard compact />)
    await waitFor(() => !!action(copy.login))
    await click(action(copy.login))
    await waitFor(() => assign.mock.calls.length === 1)
    expect(assign).toHaveBeenCalledWith(platform === 'browser' ? url() : connectionPath + '/continue?state=' + initial.state)
    await r.unmount()
  })
  it.each(['cancelled', 'closed', 'invalid', 'connected'])('keeps the calendar in place after a desktop login ends with %s', async outcome => {
    const assign = vi.fn()
    vi.stubGlobal('location', { origin: site, href: site + '/settings/ai', search: '', pathname: '/settings/ai', hash: '', assign })
    const origin = location.origin
    const target = url(issuer, { ...initial, redirect_uri: origin + connectionPath + '/callback' })
    const startPage = location.href
    let finish!: (status: string) => void
    const authorize = vi.fn(() => new Promise<string>(resolve => { finish = resolve }))
    const publish = vi.fn(async () => null)
    window.meteorDesktop = { protocol: 1, publish, authorize }
    let reads = 0, starts = 0
    vi.stubGlobal('fetch', vi.fn(async (u: string) => {
      if (u === connectionPath + '/start') { starts++; return reply({ url: target }) }
      if (u === connectionPath) {
        reads++
        return reply(reads > 1 && outcome === 'connected' ? linked : { enabled: true, linked: false })
      }
      return reply({ available: false })
    }))
    const r = await render(<ConnectionCard />)
    await waitFor(() => !!action(copy.login))
    await click(action(copy.login))
    await waitFor(() => authorize.mock.calls.length === 1)
    expect(authorize).toHaveBeenCalledWith(target)
    expect(location.href).toBe(startPage)
    await click(action(copy.showLogin))
    expect(publish).toHaveBeenCalledWith({ kind: 'show-authorization' })
    expect(starts).toBe(1)
    expect(r.container.querySelector('a[target="_blank"]')?.getAttribute('href')).toBe('/settings/ai')
    finish(outcome)
    await waitFor(() => reads >= 2 && !!action(outcome === 'connected' ? copy.switch : copy.login))
    expect(location.href).toBe(startPage)
    expect(assign).not.toHaveBeenCalled()
    expect(r.container.textContent).not.toContain(initial.state)
    expect(r.container.textContent?.includes('text-1')).toBe(outcome === 'connected')
    await r.unmount()
  })
  it('never launches a provider in the main window of a legacy desktop client', async () => {
    const publish = vi.fn(async () => null)
    window.meteorDesktop = { protocol: 1, publish }
    const request = vi.fn(async () => reply({ enabled: true, linked: false }))
    vi.stubGlobal('fetch', request)
    const r = await render(<ConnectionCard compact />)
    await waitFor(() => !!action(copy.login))
    await click(action(copy.login))
    expect(r.container.textContent).toContain(copy.updateDesktop)
    expect(request).toHaveBeenCalledTimes(1)
    await click(action(copy.preferences))
    expect(publish).toHaveBeenCalledWith({ kind: 'preferences' })
    await r.unmount()
  })
  it('indexes the login for a member only in the customized settings', () => {
    const user: User = { id: '1', role: 'member', name: 'Ada', email: 'ada@example.org', createdAt: 1 }
    const workspace = workspaceSettings({ wide: false, pointer: false, sound: false, vibration: false, zoom: false })
    const found = searchSettingsRanked('流星 API', user, workspace)
    expect(found.some(f => f.entry.anchor === 'meteor-login' && f.entry.section === 'ai')).toBe(true)
    expect(searchSettingsRanked('流星 API', user).some(f => f.entry.anchor === 'meteor-login')).toBe(false)
  })
  it('shows the personal model without making any outbound checks and requires confirmation before unlinking', async () => {
    const calls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (u: string, init: RequestInit) => {
      calls.push(String(init.method) + ' ' + u)
      if (u.endsWith('/disconnect')) {
        expect(JSON.parse(String(init.body))).toEqual({ connection: linked.connection })
        return reply({ enabled: true, linked: false })
      }
      return reply(linked)
    }))
    const r = await render(<ConnectionCard />)
    try {
      await waitFor(() => !!action(copy.disconnect))
      expect(r.container.textContent).toContain('text-1')
      expect(calls).toEqual(['GET ' + connectionPath])
      await click(action(copy.disconnect))
      await click(action(copy.cancel))
      expect(calls).toHaveLength(1)
      await click(action(copy.disconnect))
      await click(action(copy.confirm))
      await waitFor(() => !!action(copy.login))
      expect(calls.filter(c => c.includes('/disconnect'))).toEqual(['POST ' + connectionPath + '/disconnect'])
      expect(r.container.textContent).not.toContain('text-1')
    } finally { await r.unmount() }
  })
  it('presents retry, disabled and encrypted states without fake login buttons', async () => {
    for (const [data, text] of [[{ enabled: false }, copy.disabled], [{ enabled: true, encrypted: true }, copy.encrypted],
      [{ enabled: true, linked: false, revocationPending: true }, copy.retryRevoke]] as const) {
      vi.stubGlobal('fetch', vi.fn(async () => reply(data)))
      const r = await render(<ConnectionCard />)
      try {
        await waitFor(() => r.container.textContent?.includes(text) === true)
        expect(action(copy.login)).toBeUndefined()
      } finally { await r.unmount() }
    }
  })
})

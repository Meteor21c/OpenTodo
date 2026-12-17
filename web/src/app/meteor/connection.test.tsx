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

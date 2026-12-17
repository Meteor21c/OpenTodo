// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db, setMeta, useDatabase } from '../../lib/db'
import { createProject, resetDeviceId } from '../../lib/ops'
import type { User } from '../../lib/types'
import { render, waitFor } from '../../ui/test-utils'
import DesktopSession from './DesktopSession'

const user: User = { id: 'owner', email: 'owner@example.com', name: 'Owner', role: 'owner', createdAt: 1 }
type Packet = Record<string, unknown>
let events: Packet[], requests: string[], instance = 0
const summary = () => events.filter(e => e.kind === 'state').at(-1)
beforeEach(async () => {
  useDatabase('meteor-desktop-' + Date.now() + '-' + instance++)
  resetDeviceId()
  localStorage.clear()
  sessionStorage.clear()
  events = []
  requests = []
  await setMeta('userId', user.id)
  window.meteorDesktop = { protocol: 1, publish: async e => { events.push(e) } }
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (String(url).includes('/api/meteor/status')) return Response.json({ available: true, connection: 'test-revision' })
    if (String(url).includes('/api/meteor/parse')) {
      requests.push(String(init?.body))
      return Response.json({ error: { code: 'assistant_disabled', message: 'offline' } }, { status: 409 })
    }
    return Response.json({}, { status: 404 })
  }))
})
afterEach(() => {
  delete window.meteorDesktop
  vi.unstubAllGlobals()
})
async function send(data: Packet) {
  const request = String(++instance)
  await act(async () => {
    window.dispatchEvent(new CustomEvent('meteor:desktop', { detail: { session: summary()?.session, request, ...data } }))
  })
  await waitFor(() => events.some(e => e.request === request), 'desktop response')
  return events.find(e => e.request === request)!
}

describe('desktop session integration', () => {
  it('uses the current account, falls back locally, and writes the reviewed content exactly once', async () => {
    const projectId = await createProject({ name: '课题组' })
    await db.memberships.put({ projectId, role: 'owner', ownerId: user.id, members: [
      { userId: 'partner', name: '小林', email: 'partner@example.com', role: 'editor' },
    ] })
    const r = await render(<DesktopSession user={user} />)
    try {
      await waitFor(() => !!summary()?.ai, 'personal AI status')
      const targets = summary()!.targets as Packet[]
      const target = targets.find(t => t.name === '小林')!.key
      expect(requests).toHaveLength(0)
      const preview = await send({ action: 'parse', ai: true, text: '明天下午三点开会，提前半小时响铃', target, label: '科研' })
      expect(requests).toHaveLength(1)
      expect(requests[0]).not.toMatch(/小林|课题组|partner@example/)
      expect(preview.source).toBe('local')
      expect(await db.tasks.count()).toBe(0)
      const tasks = (preview.tasks as Packet[]).map(t => ({ ...t, title: '核对进度', notes: '准备图表' }))
      const save = { action: 'save', ticket: preview.ticket, tasks }
      expect((await send({ ...save, ticket: 'wrong' })).error).toBeTruthy()
      expect((await send(save)).saved).toBe(1)
      expect((await send(save)).error).toBeTruthy()
      expect(await db.tasks.count()).toBe(1)
      expect((await db.tasks.toArray())[0]).toMatchObject({ title: '核对进度', description: '准备图表', assignee_id: 'partner', project_id: projectId })
    } finally { await r.unmount() }
    expect(events.some(e => e.kind === 'clear')).toBe(true)
  })
  it('keeps local input private and discards an old preview when identity changes', async () => {
    const r = await render(<DesktopSession user={user} />)
    try {
      await waitFor(() => !!summary()?.session)
      const preview = await send({ action: 'parse', ai: false, text: '明天买牛奶' })
      expect(preview.source).toBe('local')
      expect(requests).toHaveLength(0)
      await setMeta('userId', 'different')
      const save = await send({ action: 'save', ticket: preview.ticket, tasks: preview.tasks })
      expect(save.error).toBeTruthy()
      expect(await db.tasks.count()).toBe(0)
    } finally { await r.unmount() }
  })
})

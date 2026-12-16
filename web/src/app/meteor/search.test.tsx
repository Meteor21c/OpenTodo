// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '../../lib/db'
import { createLabel } from '../../lib/labels'
import { createProject, createTask, resetDeviceId } from '../../lib/ops'
import type { Project, Task, User } from '../../lib/types'
import { click, key, render, type, waitFor } from '../../ui/test-utils'
import type { Entry } from '../palette/entries'
import { buildEntries } from '../palette'
import CommandPalette from '../palette/CommandPalette'
import { navigate } from '../router'
import { searchContent, searchSuggestions } from './searchResults'

const user = { id: 'u', name: 'Test', role: 'owner' } as User
const input = () => document.querySelector<HTMLInputElement>('[data-meteor-search] [role="combobox"]')!
const narrow = (value: string) => click(document.querySelector(`[data-scope="${value}"]`)!)
const rows = () => Array.from(document.querySelectorAll('[data-palette] [role=option]'), row => row.textContent)
const current = () => document.querySelector('[data-scope][aria-pressed=true]')?.getAttribute('data-scope')
const open = async (onClose = vi.fn()) => {
  await render(<CommandPalette user={user} meteor onClose={onClose} showShortcuts={() => {}} />)
  await waitFor(() => !!input())
  return onClose
}

beforeEach(async () => {
  await db.delete()
  await db.open()
  resetDeviceId()
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })))
  navigate({ view: 'today' })
})
afterEach(() => { vi.unstubAllGlobals() })

describe('Meteor Search', () => {
  it('keeps unsolicited rows local, short, open and unique, without exposing descriptions', () => {
    const today = '2026-11-11'
    const tasks = Array.from({ length: 9 }, (_, i): Task => ({
      id: String(i), title: 'Task ' + i, description: 'private note', due: { date: today, time: '1' + (8 - i) + ':00', tz: 'Asia/Shanghai' },
      project_id: null, labels: [], completed_at: i === 1 ? 42 : null, assignee_id: i === 8 ? 'other' : null,
      parent_id: null, priority: 4, position: i, created_at: 0, deleted_at: null, estimate_minutes: null,
      recurrence: null, series_id: null, section_id: null, ical_extra: null, _clock: {},
    }))
    const projects = [{ id: 'away', name: 'Another workspace' }, { id: 'old', name: 'Old', archived: true }, { id: 'my', name: 'My project' }] as Project[]
    const source = searchContent(buildEntries({ tasks, projects, user: null, labels: [], views: [], today }), 'all')
    const picks = new Map(['cmd:new:task', 'task:0', 'project:away', 'project:old', 'task:1', 'task:2'].map(key => [key, 1]))
    const suggest = (items: Entry[]) => searchSuggestions(items, 'all', picks, tasks.slice(1), projects.slice(1), today, 'Asia/Shanghai', user.id)
    const results = suggest(source)
    expect(results.map(e => e.key)).toEqual(['task:2', 'task:7', 'task:6', 'task:5', 'project:my'])
    expect(results.map(e => e.secondary).join()).not.toContain('private note')
    expect(suggest([])).toEqual([])
  })

  it('searches content, retains the query across filters and opens only the chosen project', async () => {
    const id = await createProject({ name: 'Design project' })
    await createTask({ title: 'Design review' })
    await createLabel({ name: 'Design' })
    const close = await open()
    await waitFor(() => rows().includes('Design project'))
    expect(rows()).toEqual(['Design project'])
    await type(input(), 'Design')
    await waitFor(() => rows().length === 3)
    await narrow('label')
    expect(rows()).toEqual(['#Design'])
    await narrow('task')
    expect(rows()[0]).toContain('Design review')
    await narrow('project')
    expect(input().value).toBe('Design')
    expect(rows()).toEqual(['Design project'])
    await key(input(), 'Enter', { isComposing: true })
    expect(close).not.toHaveBeenCalled()
    await key(input(), 'Enter')
    await waitFor(() => close.mock.calls.length > 0)
    expect(location.pathname).toContain(id)
  })

  it('never sends or creates from search and keeps advanced commands behind an explicit action', async () => {
    const close = await open()
    expect(rows()).toEqual([])
    for (const term of ['+', '?', 'unmatched0123456789']) {
      await type(input(), '')
      await type(input(), term)
      expect(input().value).toBe(term)
      expect(current()).toBe('all')
    }
    await waitFor(() => !!document.querySelector('[data-meteor-search] [role=status]')?.textContent, 'no results announced')
    expect(rows()).toEqual([])
    await key(input(), 'Enter')
    await key(input(), 'Enter', { ctrlKey: true })
    await key(input(), 'Enter', { metaKey: true })
    expect(await db.tasks.count()).toBe(0)
    expect(close).not.toHaveBeenCalled()
    await click(document.querySelector('.mt-search-clear')!)
    await type(input(), '>')
    expect(current()).toBe('commands')
    expect(rows().some(text => text?.includes('New routine'))).toBe(true)
    expect(rows().filter(text => text?.includes('Go to Routines'))).toHaveLength(1)
    await key(input(), 'Escape')
    expect(current()).toBe('all')
    expect(close).not.toHaveBeenCalled()
    await key(input(), 'Escape')
    expect(close).toHaveBeenCalledOnce()
  })

  it('offers a way back to all results when a selected type has no match', async () => {
    await createTask({ title: 'Conference' })
    await open()
    await type(input(), 'Conference')
    await waitFor(() => rows()[0]?.includes('Conference') === true)
    await narrow('project')
    expect(rows()).toHaveLength(0)
    await click(document.querySelector('.mt-search-all')!)
    expect(input().value).toBe('Conference')
    expect(rows()[0]).toContain('Conference')
    const axe = (await import('axe-core')).default
    const result = await axe.run(document.querySelector('[data-meteor-search]')!, { rules: { 'color-contrast': { enabled: false } } })
    expect(result.violations.map(v => v.id)).toEqual([])
  })

  it('uses the capture category syntax and shows each tagged task once', async () => {
    const label = await createLabel({ name: 'Research' })
    await createTask({ title: 'Read papers', labels: [label] })
    await createTask({ title: 'Different topic' })
    await open()
    await type(input(), '#Research')
    await waitFor(() => rows().length === 2 && rows()[0] === '#Research', 'the category and the tagged task')
    expect(rows()[1]).toContain('Read papers')
    await narrow('task')
    expect(rows()).toHaveLength(1)
    await narrow('label')
    await type(input(), '＃Res')
    expect(rows()).toEqual(['#Research'])
  })
})

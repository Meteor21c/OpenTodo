import { assignedToSomeoneElse } from '../../lib/dayLists'
import { localDueOf } from '../../lib/dates'
import { visibleProjects } from '../../lib/projects'
import type { Label, Project, Task } from '../../lib/types'
import { secondaryOf, type Entry } from '../palette/entries'
import * as words from './messages'

export type ContentScope = 'all' | 'task' | 'project' | 'label'

export function searchContent(entities: Entry[], scope: ContentScope) {
  return entities.filter(e => e.kind !== 'settings' && (scope === 'all' || e.kind === scope))
    .map(e => e.kind === 'label' ? { ...e, label: e.label.replace(/^@/, '#'), keywords: e.label } : e)
}

export function searchDetail(e: Entry) {
  if (!e.marker) return secondaryOf(e, false)
  const marker = e.marker.split(' · ').map(m => m === 'completed' ? words.completed : m === 'archived' ? words.archived : m).join(' · ')
  return secondaryOf({ ...e, marker }, false)
}

// In Meteor the composer uses # for personal categories. The upstream filter
// grammar uses it for projects, so a simple category lookup takes precedence.
export function categoryResults(text: string, source: Entry[], labels: Label[], tasks: Task[]) {
  const tag = /^[#＃]([^&|()]+)$/u.exec(text.trim())?.[1].trim().toLowerCase()
  if (!tag) return null
  const matches = labels.filter(l => !l.deleted_at && l.name.toLowerCase().includes(tag))
  if (!matches.length) return null
  const ids = new Set(matches.map(l => l.id))
  const tagged = new Set(tasks.filter(t => t.labels.some(id => ids.has(id))).map(t => 'task:' + t.id))
  const categories = source.filter(e => e.kind === 'label' && ids.has(e.key.slice(6)))
  categories.sort((a, b) => Number(b.label.slice(1).toLowerCase() === tag) - Number(a.label.slice(1).toLowerCase() === tag))
  return [...categories, ...source.filter(e => tagged.has(e.key))]
}

// The typed index spans authorized workspaces. Suggestions must instead be
// joined against the current scope, even for a pick made in another workspace.
export function searchSuggestions(source: Entry[], scope: ContentScope, scores: ReadonlyMap<string, number>,
  tasks: Task[], projects: Project[], today: string, zone: string, me: string | null) {
  const active = new Map(visibleProjects(projects).map(p => [p.id, p]))
  const pending = new Map(tasks.filter(task => !task.completed_at && !task.skipped && !task.deleted_at &&
    (!task.project_id || active.has(task.project_id))).map(task => [task.id, task]))
  const candidates = new Map<string, Entry>()
  const agenda: { key: string; time: string }[] = []
  const projectIds: string[] = []
  for (const e of source) {
    if (e.kind === 'label') candidates.set(e.key, e)
    if (e.kind === 'project' && active.has(e.key.slice(8))) {
      projectIds.push(e.key)
      candidates.set(e.key, e)
    }
    if (e.kind !== 'task') continue
    const task = pending.get(e.key.slice(5))
    if (!task || task._e2ee?.raw?.title) continue
    const due = localDueOf(task.due, zone)
    const planned = due?.date === today
    if ((planned || task.deadline === today) && !assignedToSomeoneElse(task, me)) {
      agenda.push({ key: e.key, time: planned && due.time || '24:00' })
    }
    // Deliberately omit the indexed description and origin from unsolicited rows.
    const project = task.project_id && active.get(task.project_id)?.name
    const secondary = [project, planned && due.time].filter(Boolean).join(' · ')
    candidates.set(e.key, { ...e, secondary })
  }
  const out: Entry[] = []
  function take(keys: Iterable<string>, max: number, group?: string) {
    for (const key of keys) {
      if (out.length >= max) break
      const e = candidates.get(key)
      if (!e) continue
      out.push(group ? { ...e, group } : e)
      candidates.delete(key)
    }
  }
  take(scores.keys(), 3, words.recentSearch)
  if (scope === 'all' || scope === 'task') {
    agenda.sort((a, b) => a.time.localeCompare(b.time))
    take(agenda.map(a => a.key), scope === 'all' ? Math.min(out.length + 3, 5) : 5, words.todayAgenda)
  }
  if (scope === 'all') {
    take(projectIds, Math.min(out.length + 2, 5))
    if (!out.length) take(candidates.keys(), 3)
  } else take(candidates.keys(), 5)
  return out
}

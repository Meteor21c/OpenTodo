import type { Destination } from '../../lib/meteorReview'
import { isReusable } from '../../lib/reusable'
import { canEditTask } from '../../lib/sharing'
import type { Membership, Project } from '../../lib/types'

export type Target = { key: string; name: string; hint: string; patch: Destination }

// A query belongs to the end of the input, never the middle of a mail address.
// Matching is local. Free-form mentions and ordinary Chinese names never assign.
export function targetQuery(text: string) {
  const match = /(?:^|[^\w.@#＠＃])([@#＠＃])([^\s@#＠＃，。；,;]{0,48})$/u.exec(text)
  return match ? { tag: /[#＃]/.test(match[1]), query: match[2], rest: text.slice(0, -match[2].length - 1).trimEnd() } : null
}

export function targetChoices(projects: readonly Project[], memberships: Map<string, Membership> | undefined, labels: string[]) {
  const people: Target[] = [], places: Target[] = []
  for (const p of projects) {
    if (!memberships || p.archived || p.deleted_at || isReusable(p) || !canEditTask({ project_id: p.id }, memberships)) continue
    const membership = memberships.get(p.id)
    const patch = { projectId: p.id, shared: !!membership, assigneeId: undefined }
    places.push({ key: 'p:' + p.id, name: p.name, hint: membership ? '共享项目' : '个人项目', patch })
    for (const m of membership?.members ?? []) {
      people.push({ key: 'm:' + p.id + ':' + m.userId, name: m.name || m.email,
        hint: '分派 · ' + p.name, patch: { ...patch, assigneeId: m.userId } })
    }
  }
  return {
    projects: [...places, ...people],
    labels: labels.map((label): Target => ({ key: 'l:' + label, name: label, hint: '个人分类', patch: { label } })),
  }
}

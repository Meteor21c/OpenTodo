// Lazy-loaded Meteor Trash (回收站): personal vs shared-project separation,
// editor-only visibility for shared projects, clear source attribution
// ("来自：日程" / "来自：xx 项目"), 30-day retention grouped by deletion time,
// and left-side multi-select batch restore & permanent delete.
import { useMemo, useState } from 'react'
import { compactDate } from '../../lib/meteorAgenda'
import { useAllProjects, useDeletedTasks, useMembershipMap, useMeta } from '../../lib/localData'
import { useNoteRows } from '../../lib/noteRows'
import { mutate, restoreProject, restoreTask } from '../../lib/ops'
import { canDeleteProject, canEditTasks, roleOf } from '../../lib/sharing'
import {
  PENDING_PURGES_KEY,
  purgeItems,
  remainingDays,
  RETENTION_KEY,
  trashItems,
  type PurgeRequest,
  type TrashItem,
} from '../../lib/trash'
import type { Project, Task } from '../../lib/types'
import { Button, Dialog, DialogFooter, ErrorText, Icon, PageBody, PageHeader } from '../../ui'
import { showBulkToast } from '../bulk/toastStore'
import { useDateTimeFormat } from '../DateTimePrefsProvider'
import { messageOf } from '../../lib/errorText'
import { ProjectMark } from '../ProjectMark'
import { meteorStyle, useLook } from './Elements'
import { actionDialogCopy, trashCopy } from './waitlistCopy'

const NO_PURGES: PurgeRequest[] = []
const DAY_MS = 86_400_000

interface EnrichedTrashItem {
  item: TrashItem
  key: string
  shared: boolean
  projectId: string | null
  projectName: string | null
  project?: Project
  canRestore: boolean
  canPurge: boolean
  dueLabel: string | null
  pendingPurge: boolean
  daysLeft: number | null
}

function groupByDeletedAge(items: EnrichedTrashItem[], now: number): Array<{ title: string; rows: EnrichedTrashItem[] }> {
  const startOfToday = new Date(now)
  startOfToday.setHours(0, 0, 0, 0)
  const todayStartMs = startOfToday.getTime()
  const weekStartMs = todayStartMs - 6 * DAY_MS
  const today: EnrichedTrashItem[] = []
  const week: EnrichedTrashItem[] = []
  const earlier: EnrichedTrashItem[] = []
  for (const row of items) {
    if (row.item.deletedAt >= todayStartMs) today.push(row)
    else if (row.item.deletedAt >= weekStartMs) week.push(row)
    else earlier.push(row)
  }
  return [
    { title: trashCopy.groupToday, rows: today },
    { title: trashCopy.groupWeek, rows: week },
    { title: trashCopy.groupEarlier, rows: earlier },
  ].filter((g) => g.rows.length > 0)
}

function TrashRow({
  row, checked, busy, deletedAtText, onToggle, onRestore, onPurge,
}: {
  row: EnrichedTrashItem; checked: boolean; busy: boolean; deletedAtText: string
  onToggle: () => void; onRestore: () => void; onPurge: () => void
}) {
  const sourceText = row.item.entity === 'project'
    ? trashCopy.kindProject
    : row.projectName
      ? trashCopy.sourceProject(row.projectName)
      : trashCopy.sourceSchedule
  const metaParts = [
    row.item.entity === 'note' ? trashCopy.kindNote : null,
    row.dueLabel ? trashCopy.dueWas(row.dueLabel) : null,
    `${trashCopy.deletedAtPrefix}${deletedAtText}`,
    row.pendingPurge ? trashCopy.pendingPurge : row.daysLeft !== null ? trashCopy.daysLeft(row.daysLeft) : null,
  ].filter(Boolean)
  return (
    <li data-trash-id={row.item.id} className={'mt-wait-row' + (checked ? ' is-selected' : '')}>
      <label className="mt-wait-select">
        <input type="checkbox" checked={checked} disabled={!row.canRestore && !row.canPurge}
          aria-label={trashCopy.selectAria(row.item.title)} className="h-4 w-4 accent-(--ot-accent)" onChange={onToggle} />
      </label>
      <div className="mt-wait-main">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-body font-medium text-strong">{row.item.title}</span>
          <span className="mt-wait-tag">
            {row.project ? <ProjectMark project={row.project} size="xs" /> : <Icon name={row.shared ? 'users' : 'calendar-days'} size={12} />}
            <span>{sourceText}</span>
          </span>
        </div>
        <div className="text-meta text-muted">{metaParts.join(' · ')}</div>
      </div>
      <div className="mt-wait-end">
        {row.canRestore && (
          <Button size="sm" variant="secondary" icon="rotate-ccw" disabled={busy} onClick={onRestore}>{trashCopy.restoreBtn}</Button>
        )}
        {row.canPurge && (
          <Button size="sm" variant="ghost" icon="trash-2" disabled={busy || row.pendingPurge} onClick={onPurge}>{trashCopy.purgeBtn}</Button>
        )}
      </div>
    </li>
  )
}

function TrashPurgeDialog({
  rows, busy, onClose, onConfirm,
}: {
  rows: EnrichedTrashItem[]; busy: boolean; onClose: () => void; onConfirm: () => void
}) {
  const purgeable = rows.filter((r) => r.canPurge && !r.pendingPurge)
  const skippedOwnerOnly = rows.length > purgeable.length
  return (
    <Dialog title={trashCopy.confirmPurgeTitle} role="alertdialog" size="sm" testId="meteor-trash-purge-dialog"
      onClose={() => { if (!busy) onClose() }}>
      <div className="space-y-3">
        <p className="text-body text-default">
          {purgeable.length === 1 ? trashCopy.confirmPurgeSingle(purgeable[0].item.title) : trashCopy.confirmPurgeBatch(purgeable.length)}
        </p>
        {skippedOwnerOnly && (
          <p className="rounded-control border border-default bg-subtle px-3 py-2 text-meta text-muted">{trashCopy.confirmPurgeOwnerSkip}</p>
        )}
        <DialogFooter>
          <Button variant="secondary" disabled={busy} onClick={onClose}>{actionDialogCopy.cancel}</Button>
          <Button variant="danger" busy={busy} disabled={purgeable.length === 0} onClick={onConfirm}>{trashCopy.purgeBtn}</Button>
        </DialogFooter>
      </div>
    </Dialog>
  )
}

function buildEnrichedTrash(
  tasks: Task[],
  projects: Project[],
  notes: Array<{ id: string; title: string; project_id: string | null; deleted_at: number | null }>,
  pending: PurgeRequest[],
  memberMap: ReturnType<typeof useMembershipMap>,
  retention: number,
  now: number,
): EnrichedTrashItem[] {
  const raw = trashItems(tasks, projects, notes as Parameters<typeof trashItems>[2])
  const pendingKeys = new Set(pending.map((p) => `${p.entity}:${p.id}`))
  const taskById = new Map<string, Task>(tasks.map((t) => [t.id, t]))
  const projectById = new Map<string, Project>(projects.map((p) => [p.id, p]))
  const noteById = new Map(notes.map((n) => [n.id, n]))
  const out: EnrichedTrashItem[] = []
  for (const item of raw) {
    let projectId: string | null = null
    let dueLabel: string | null = null
    if (item.entity === 'project') {
      projectId = item.id
    } else if (item.entity === 'task') {
      const tk = taskById.get(item.id)
      projectId = tk?.project_id ?? null
      if (tk?.due?.date) dueLabel = compactDate(tk.due.date)
    } else {
      projectId = noteById.get(item.id)?.project_id ?? null
    }
    const shared = !!(projectId && memberMap.has(projectId))
    const role = roleOf(projectId, memberMap)
    if (shared && !canEditTasks(role)) continue
    const canRestore = item.entity === 'project' ? canDeleteProject(role) : canEditTasks(role)
    const canPurge = item.entity === 'project' ? canDeleteProject(role) : canEditTasks(role)
    const proj = projectId ? projectById.get(projectId) : undefined
    const key = `${item.entity}:${item.id}`
    out.push({
      item, key, shared, projectId, projectName: proj?.name ?? null, project: proj,
      canRestore, canPurge, dueLabel, pendingPurge: pendingKeys.has(key),
      daysLeft: remainingDays(item.deletedAt, retention, now),
    })
  }
  return out
}

export default function MeteorTrashView() {
  const theme = useLook()
  const dt = useDateTimeFormat()
  const tasks = useDeletedTasks()
  const projects = useAllProjects()
  const noteRows = useNoteRows()
  const notes = useMemo(() => noteRows.filter((n) => !!n.deleted_at), [noteRows])
  const retention = useMeta<number>(RETENTION_KEY, 30)
  const pending = useMeta<PurgeRequest[]>(PENDING_PURGES_KEY, NO_PURGES)
  const memberMap = useMembershipMap()

  const [tab, setTab] = useState<'all' | 'personal' | 'shared'>('all')
  const [sharedProjectId, setSharedProjectId] = useState<string>('')
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [confirmPurge, setConfirmPurge] = useState<EnrichedTrashItem[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const now = Date.now()

  const allEnriched = useMemo(
    () => buildEnrichedTrash(tasks, projects, notes, pending, memberMap, retention, now),
    [tasks, projects, notes, pending, memberMap, retention, now],
  )

  const personalCount = useMemo(() => allEnriched.filter((x) => !x.shared).length, [allEnriched])
  const sharedCount = useMemo(() => allEnriched.filter((x) => x.shared).length, [allEnriched])
  const sharedProjects = useMemo(() => {
    const map = new Map<string, string>()
    for (const row of allEnriched) {
      if (row.shared && row.projectId && row.projectName) map.set(row.projectId, row.projectName)
    }
    return [...map.entries()]
  }, [allEnriched])

  const visible = useMemo(() => {
    return allEnriched.filter((row) => {
      if (tab === 'personal' && row.shared) return false
      if (tab === 'shared' && !row.shared) return false
      if (tab === 'shared' && sharedProjectId && row.projectId !== sharedProjectId) return false
      return true
    })
  }, [allEnriched, tab, sharedProjectId])

  const groups = useMemo(() => groupByDeletedAge(visible, now), [visible, now])
  const selectable = useMemo(() => visible.filter((r) => r.canRestore || r.canPurge), [visible])
  const selectedRows = useMemo(() => selectable.filter((r) => selected.has(r.key)), [selectable, selected])
  const allSelected = selectable.length > 0 && selectedRows.length === selectable.length

  function toggleOne(key: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  function toggleAll() {
    if (allSelected) setSelected(new Set())
    else setSelected(new Set(selectable.map((r) => r.key)))
  }

  async function restoreRows(rows: EnrichedTrashItem[]) {
    const allowed = rows.filter((r) => r.canRestore)
    if (allowed.length === 0 || busy) return
    setBusy(true)
    setError(null)
    try {
      for (const row of allowed) {
        if (row.item.entity === 'task') await restoreTask(row.item.id)
        else if (row.item.entity === 'note') await mutate('note', row.item.id, { deleted_at: null })
        else await restoreProject(row.item.id)
      }
      setSelected((prev) => {
        const next = new Set(prev)
        for (const r of allowed) next.delete(r.key)
        return next
      })
      showBulkToast(trashCopy.restoredToast(allowed.length), null)
    } catch (err) {
      setError(messageOf(err))
    } finally {
      setBusy(false)
    }
  }

  async function executePurge(rows: EnrichedTrashItem[]) {
    const allowed = rows.filter((r) => r.canPurge && !r.pendingPurge)
    if (allowed.length === 0 || busy) {
      setConfirmPurge(null)
      return
    }
    setBusy(true)
    setError(null)
    try {
      await purgeItems(allowed.map((r) => ({ entity: r.item.entity, id: r.item.id })))
      setSelected((prev) => {
        const next = new Set(prev)
        for (const r of allowed) next.delete(r.key)
        return next
      })
      showBulkToast(trashCopy.purgedToast(allowed.length), null)
      setConfirmPurge(null)
    } catch (err) {
      setError(messageOf(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <PageBody
      width="list"
      className="meteor-ui mt-subpage"
      data-meteor-mode={theme.mode}
      style={meteorStyle(theme)}
      data-testid="meteor-trash-view"
    >
      <PageHeader title={trashCopy.title} meta={allEnriched.length} help="trash" />
      <p className="mt-subpage-desc">{trashCopy.subtitle}</p>
      {error && <ErrorText size="body" className="mb-3">{error}</ErrorText>}

      <div className="mb-3 flex flex-wrap items-center gap-1.5" role="tablist" aria-label={trashCopy.title}>
        {([
          ['all', trashCopy.tabAll, allEnriched.length],
          ['personal', trashCopy.tabPersonal, personalCount],
          ['shared', trashCopy.tabShared, sharedCount],
        ] as const).map(([id, label, count]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={'mt-wait-pill' + (tab === id ? ' is-active' : '')}
            onClick={() => { setTab(id); setSharedProjectId('') }}
          >
            <span>{label}</span>
            <b>{count}</b>
          </button>
        ))}
      </div>

      {tab === 'shared' && sharedProjects.length > 1 && (
        <div className="mb-3 flex flex-wrap gap-1.5">
          <button
            type="button"
            className={'mt-wait-filter-chip' + (!sharedProjectId ? ' is-active' : '')}
            onClick={() => setSharedProjectId('')}
          >
            {trashCopy.allSharedProjects}
          </button>
          {sharedProjects.map(([pid, pname]) => (
            <button
              key={pid}
              type="button"
              className={'mt-wait-filter-chip' + (sharedProjectId === pid ? ' is-active' : '')}
              onClick={() => setSharedProjectId(pid)}
            >
              {pname}
            </button>
          ))}
        </div>
      )}

      {selectable.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-control border border-soft bg-subtle px-3 py-2" data-testid="meteor-trash-batch">
          <div className="flex items-center gap-2">
            <Button size="sm" variant="ghost" onClick={toggleAll}>
              {allSelected ? trashCopy.clearSelect : trashCopy.selectAll}
            </Button>
            {selectedRows.length > 0 && (
              <span className="text-meta font-medium text-default">{trashCopy.selectedCount(selectedRows.length)}</span>
            )}
          </div>
          {selectedRows.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="secondary"
                icon="rotate-ccw"
                disabled={busy || !selectedRows.some((r) => r.canRestore)}
                onClick={() => void restoreRows(selectedRows)}
              >
                {trashCopy.restoreSelected(selectedRows.filter((r) => r.canRestore).length)}
              </Button>
              <Button
                size="sm"
                variant="danger"
                icon="trash-2"
                disabled={busy || !selectedRows.some((r) => r.canPurge && !r.pendingPurge)}
                onClick={() => setConfirmPurge(selectedRows)}
              >
                {trashCopy.purgeSelected(selectedRows.filter((r) => r.canPurge && !r.pendingPurge).length)}
              </Button>
            </div>
          )}
        </div>
      )}

      {groups.length === 0 ? (
        <div className="mt-subpage-empty" data-empty-state="trash">
          <span className="mt-subpage-empty-icon" aria-hidden="true">
            <Icon name="trash-2" size={26} />
          </span>
          <p className="text-body font-semibold text-strong">{trashCopy.emptyTitle}</p>
          <p className="text-meta text-muted">{trashCopy.emptyTabDesc}</p>
        </div>
      ) : (
        <div className="space-y-5 pb-12">
          {groups.map((grp) => (
            <section key={grp.title} className="space-y-2">
              <h2 className="text-meta font-semibold text-muted">{grp.title}</h2>
              <ul className="space-y-2">
                {grp.rows.map((row) => (
                  <TrashRow
                    key={row.key}
                    row={row}
                    checked={selected.has(row.key)}
                    busy={busy}
                    deletedAtText={dt.formatInstant(row.item.deletedAt, 'datetime')}
                    onToggle={() => toggleOne(row.key)}
                    onRestore={() => void restoreRows([row])}
                    onPurge={() => setConfirmPurge([row])}
                  />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      {confirmPurge && (
        <TrashPurgeDialog rows={confirmPurge} busy={busy} onClose={() => setConfirmPurge(null)} onConfirm={() => void executePurge(confirmPurge)} />
      )}
    </PageBody>
  )
}

// Lazy-loaded unified Meteor Waitlist (待安排) screen: four color-coded Eisenhower
// quadrants (defaulting undated tasks to green "不紧急且不重要"), synced custom
// categories, inline search & multi-filter, scheduling to Calendar/Today,
// confirmed delete, right-side completion, and left-side multi-select batch bar.
import { useMemo, useState } from 'react'
import { composing } from '../../lib/composeKey'
import { addDaysISO, logicalToday, viewerZone } from '../../lib/dates'
import { useLiveTasks } from '../../lib/liveTasks'
import { useLabels, useMembershipMap, useProjectsLoaded } from '../../lib/localData'
import { categoryColor, compactDate } from '../../lib/meteorAgenda'
import { useMeteorPrefs, type MeteorSchedulePrefs, type MeteorWaitColor } from '../../lib/meteorPrefs'
import { useAllReminders } from '../../lib/meteorReminders'
import { focusMeteorInput } from '../../lib/meteorRequest'
import { requestConfirmDelete } from '../../lib/meteorTaskActions'
import {
  addWaitCategory,
  allWaitCategories,
  CUSTOM_WAIT_COLOR_CHOICES,
  isWaitlistTask,
  removeWaitCategory,
  resolveWaitGroupId,
  scheduleWaitlistTask,
  setTaskWaitGroup,
  type WaitCategoryOption,
} from '../../lib/meteorWaitlist'
import { canEditTask } from '../../lib/sharing'
import type { Due, Label, Project, Task } from '../../lib/types'
import { Button, Dialog, DialogFooter, ErrorText, Icon, Input, PageBody, PageHeader, Select } from '../../ui'
import { act } from '../actionError'
import { showBulkToast } from '../bulk/toastStore'
import { openTaskPanel } from '../panel'
import { completeWithUndo, deleteWithUndo } from '../undoable'
import { actionDialogCopy, waitlistCopy } from './waitlistCopy'

function WaitCategoryDialog({
  prefs,
  categories,
  onClose,
}: {
  prefs: MeteorSchedulePrefs
  categories: WaitCategoryOption[]
  onClose: () => void
}) {
  const [name, setName] = useState('')
  const [color, setColor] = useState<MeteorWaitColor>('blue')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const customList = categories.filter((c) => !c.builtin)

  async function handleAdd() {
    if (busy) return
    setError('')
    setBusy(true)
    try {
      const created = await addWaitCategory(prefs, name, color)
      if (!created) {
        setError(waitlistCopy.categoryDuplicate)
        return
      }
      setName('')
      showBulkToast(waitlistCopy.categoryAddedToast, null)
    } finally {
      setBusy(false)
    }
  }

  async function handleRemove(id: string) {
    if (busy) return
    setBusy(true)
    try {
      await removeWaitCategory(prefs, id)
      showBulkToast(waitlistCopy.categoryRemovedToast, null)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog title={waitlistCopy.manageCategories} size="sm" testId="meteor-wait-category-dialog" onClose={onClose}>
      <div className="space-y-4">
        <div className="space-y-2">
          <label className="block text-meta font-medium text-default" htmlFor="mt-wait-cat-name">
            {waitlistCopy.categoryNameLabel}
          </label>
          <div className="flex items-center gap-2">
            <Input
              id="mt-wait-cat-name"
              value={name}
              maxLength={24}
              placeholder={waitlistCopy.categoryNamePlaceholder}
              onChange={(e) => { setName(e.target.value); setError('') }}
              onKeyDown={(e) => {
                if (composing(e)) return
                if (e.key === 'Enter') void handleAdd()
              }}
            />
            <Button variant="primary" size="sm" busy={busy} disabled={!name.trim()} onClick={() => void handleAdd()}>
              {waitlistCopy.addCategoryBtn}
            </Button>
          </div>
          {error && <ErrorText>{error}</ErrorText>}
          <div className="flex flex-wrap gap-1.5 pt-1" role="radiogroup" aria-label={waitlistCopy.categoryColorLabel}>
            {CUSTOM_WAIT_COLOR_CHOICES.map((choice) => (
              <button
                key={choice.id}
                type="button"
                role="radio"
                aria-checked={color === choice.id}
                data-wait-color={choice.id}
                className={'mt-wait-pill is-compact' + (color === choice.id ? ' is-active' : '')}
                onClick={() => setColor(choice.id)}
              >
                <i className="mt-wait-dot" aria-hidden="true" />
                <span>{choice.label}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-2 border-t border-soft pt-3">
          {customList.length === 0 ? (
            <p className="text-meta text-muted">{waitlistCopy.categoryEmptyCustom}</p>
          ) : (
            <ul className="space-y-1.5">
              {customList.map((cat) => (
                <li key={cat.id} className="flex items-center justify-between gap-2 rounded-control border border-default px-3 py-1.5">
                  <span className="mt-wait-pill is-compact" data-wait-color={cat.color}>
                    <i className="mt-wait-dot" aria-hidden="true" />
                    <span>{cat.name}</span>
                  </span>
                  <Button variant="ghost" size="sm" disabled={busy} onClick={() => void handleRemove(cat.id)}>
                    {waitlistCopy.deleteCategory}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>{actionDialogCopy.cancel}</Button>
        </DialogFooter>
      </div>
    </Dialog>
  )
}

function WaitScheduleDialog({
  taskIds,
  today,
  onClose,
  onScheduled,
}: {
  taskIds: string[]
  today: string
  onClose: () => void
  onScheduled: () => void
}) {
  const [date, setDate] = useState(today)
  const [time, setTime] = useState('')
  const [busy, setBusy] = useState(false)
  const tomorrow = addDaysISO(today, 1)

  async function confirm() {
    if (!date || busy) return
    setBusy(true)
    try {
      const due: Due = time ? { date, time, tz: viewerZone() } : { date }
      for (const id of taskIds) {
        await scheduleWaitlistTask(id, due)
      }
      showBulkToast(waitlistCopy.scheduledToast(taskIds.length), null)
      onScheduled()
      onClose()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      title={taskIds.length > 1 ? waitlistCopy.scheduleBatchTitle(taskIds.length) : waitlistCopy.scheduleTitle}
      size="sm"
      testId="meteor-wait-schedule-dialog"
      onClose={() => { if (!busy) onClose() }}
    >
      <div className="space-y-3">
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant={date === today ? 'primary' : 'secondary'} onClick={() => setDate(today)}>
            {waitlistCopy.scheduleToday}
          </Button>
          <Button size="sm" variant={date === tomorrow ? 'primary' : 'secondary'} onClick={() => setDate(tomorrow)}>
            {waitlistCopy.scheduleTomorrow}
          </Button>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <label className="space-y-1 text-meta text-muted">
            <span>{waitlistCopy.scheduleDateLabel}</span>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="ui-input w-full"
            />
          </label>
          <label className="space-y-1 text-meta text-muted">
            <span>{waitlistCopy.scheduleTimeLabel}</span>
            <input
              type="time"
              value={time}
              onChange={(e) => setTime(e.target.value)}
              className="ui-input w-full"
            />
          </label>
        </div>
        <DialogFooter>
          <Button variant="secondary" disabled={busy} onClick={onClose}>{actionDialogCopy.cancel}</Button>
          <Button variant="primary" busy={busy} disabled={!date} onClick={() => void confirm()}>
            {waitlistCopy.scheduleConfirm}
          </Button>
        </DialogFooter>
      </div>
    </Dialog>
  )
}

function WaitlistRow({
  task,
  category,
  categories,
  project,
  labels,
  hasReminder,
  editable,
  shared,
  checked,
  onToggleSelect,
  onChangeCategory,
  onSchedule,
}: {
  task: Task
  category: WaitCategoryOption
  categories: WaitCategoryOption[]
  project?: Project
  labels: Label[]
  hasReminder: boolean
  editable: boolean
  shared: boolean
  checked: boolean
  onToggleSelect: () => void
  onChangeCategory: (nextId: string) => void
  onSchedule: () => void
}) {
  return (
    <li
      data-waitlist-row={task.id}
      className={'mt-wait-row' + (checked ? ' is-selected' : '')}
    >
      <label className="mt-wait-select">
        <input
          type="checkbox"
          checked={checked}
          disabled={!editable}
          aria-label={waitlistCopy.selectAria(task.title)}
          className="h-4 w-4 accent-(--ot-accent)"
          onChange={onToggleSelect}
        />
      </label>

      <div className="mt-wait-main">
        <button type="button" className="mt-wait-open" onClick={() => openTaskPanel(task.id)}>
          <strong className="text-body font-medium text-strong">{task.title}</strong>
          {task.description && (
            <span className="mt-wait-note">{task.description.split('\n')[0]}</span>
          )}
        </button>

        <div className="mt-wait-meta">
          <select
            disabled={!editable}
            value={category.id}
            data-wait-color={category.color}
            aria-label={waitlistCopy.switchCategoryAria(task.title)}
            className="mt-wait-select-cat"
            onChange={(e) => onChangeCategory(e.target.value)}
          >
            {categories.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>

          {project && (
            <span className="mt-wait-tag">
              <Icon name={shared ? 'users' : 'folder'} size={12} />
              <span>{waitlistCopy.fromProject(project.name)}</span>
            </span>
          )}
          {labels.map((l) => (
            <span key={l.id} className="mt-wait-tag">
              <i className="mt-wait-label-dot" style={{ background: categoryColor(l.name) }} aria-hidden="true" />
              <span>{l.name}</span>
            </span>
          ))}
          {task.deadline && (
            <span className="mt-wait-tag is-warn">
              <Icon name="hourglass" size={12} />
              <span>{waitlistCopy.deadlinePrefix}{compactDate(task.deadline)}</span>
            </span>
          )}
          {hasReminder && (
            <span className="mt-wait-tag">
              <Icon name="bell" size={12} />
              <span>{waitlistCopy.reminderTag}</span>
            </span>
          )}
        </div>
      </div>

      <div className="mt-wait-end">
        {editable && (
          <Button size="sm" variant="secondary" icon="calendar-days" onClick={onSchedule}>
            {waitlistCopy.scheduleBtn}
          </Button>
        )}
        {editable && (
          <button
            type="button"
            className="mt-wait-icon-btn is-danger"
            aria-label={actionDialogCopy.deleteBtnAria(task.title)}
            onClick={() => requestConfirmDelete({ id: task.id, title: task.title, shared })}
          >
            <Icon name="trash-2" size={16} />
          </button>
        )}
        <button
          type="button"
          className="mt-wait-check"
          data-meteor-check-right=""
          disabled={!editable}
          aria-pressed={!!task.completed_at}
          aria-label={waitlistCopy.completeAria(task.title)}
          onClick={() => act(completeWithUndo(task.id, !task.completed_at))}
        >
          <span aria-hidden="true" className="mt-wait-check-ring" />
        </button>
      </div>
    </li>
  )
}

function WaitlistFilterBar({
  query, labelFilter, projectFilter, onlyDeadline, onlyReminder, hasFilters, labels, projects,
  onQuery, onLabel, onProject, onToggleDeadline, onToggleReminder, onClear,
}: {
  query: string; labelFilter: string; projectFilter: string; onlyDeadline: boolean; onlyReminder: boolean; hasFilters: boolean
  labels: Label[]; projects: Project[]
  onQuery: (v: string) => void; onLabel: (v: string) => void; onProject: (v: string) => void
  onToggleDeadline: () => void; onToggleReminder: () => void; onClear: () => void
}) {
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2 rounded-card border border-default bg-surface p-2.5" data-testid="meteor-waitlist-filters">
      <Input type="search" value={query} aria-label={waitlistCopy.searchAria} placeholder={waitlistCopy.searchPlaceholder}
        className="min-w-44 flex-1" onChange={(e) => onQuery(e.target.value)} />
      <Select aria-label={waitlistCopy.allLabels} value={labelFilter} onChange={(e) => onLabel(e.target.value)} className="w-36">
        <option value="">{waitlistCopy.allLabels}</option>
        {labels.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
      </Select>
      <Select aria-label={waitlistCopy.allProjects} value={projectFilter} onChange={(e) => onProject(e.target.value)} className="w-36">
        <option value="">{waitlistCopy.allProjects}</option>
        <option value="__none__">{waitlistCopy.noProjectOnly}</option>
        {projects.filter((p) => !p.archived && !p.deleted_at).map((p) => (
          <option key={p.id} value={p.id}>{p.name}</option>
        ))}
      </Select>
      <button type="button" aria-pressed={onlyDeadline} className={'mt-wait-filter-chip' + (onlyDeadline ? ' is-active' : '')} onClick={onToggleDeadline}>
        {waitlistCopy.filterDeadline}
      </button>
      <button type="button" aria-pressed={onlyReminder} className={'mt-wait-filter-chip' + (onlyReminder ? ' is-active' : '')} onClick={onToggleReminder}>
        {waitlistCopy.filterReminder}
      </button>
      {hasFilters && <Button size="sm" variant="ghost" onClick={onClear}>{waitlistCopy.clearFilters}</Button>}
    </div>
  )
}

function WaitlistBatchBar({
  allSelected, selectedCount, categories, busy, onToggleAll, onBatchCategory, onBatchSchedule, onBatchDelete,
}: {
  allSelected: boolean; selectedCount: number; categories: WaitCategoryOption[]; busy: boolean
  onToggleAll: () => void; onBatchCategory: (id: string) => void; onBatchSchedule: () => void; onBatchDelete: () => void
}) {
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-control border border-soft bg-subtle px-3 py-2" data-testid="meteor-waitlist-batch">
      <div className="flex items-center gap-2">
        <Button size="sm" variant="ghost" onClick={onToggleAll}>
          {allSelected ? waitlistCopy.clearSelect : waitlistCopy.selectAll}
        </Button>
        {selectedCount > 0 && <span className="text-meta font-medium text-default">{waitlistCopy.selectedCount(selectedCount)}</span>}
      </div>
      {selectedCount > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <Select aria-label={waitlistCopy.batchCategory} value="" disabled={busy} className="w-36"
            onChange={(e) => { if (e.target.value) onBatchCategory(e.target.value) }}>
            <option value="">{waitlistCopy.batchCategory}</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
          <Button size="sm" variant="secondary" icon="calendar-days" disabled={busy} onClick={onBatchSchedule}>{waitlistCopy.batchSchedule}</Button>
          <Button size="sm" variant="danger" icon="trash-2" disabled={busy} onClick={onBatchDelete}>{waitlistCopy.batchDelete}</Button>
        </div>
      )}
    </div>
  )
}

export default function WaitlistView() {
  const prefs = useMeteorPrefs()
  const allTasks = useLiveTasks()
  const projects = useProjectsLoaded()
  const labels = useLabels()
  const memberships = useMembershipMap()
  const reminders = useAllReminders()
  const today = logicalToday()

  const [activeGroup, setActiveGroup] = useState<string>('all')
  const [query, setQuery] = useState('')
  const [labelFilter, setLabelFilter] = useState('')
  const [projectFilter, setProjectFilter] = useState('')
  const [onlyDeadline, setOnlyDeadline] = useState(false)
  const [onlyReminder, setOnlyReminder] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [showManageCats, setShowManageCats] = useState(false)
  const [scheduleIds, setScheduleIds] = useState<string[] | null>(null)
  const [confirmBatchDelete, setConfirmBatchDelete] = useState(false)
  const [batchBusy, setBatchBusy] = useState(false)

  const categories = useMemo(() => allWaitCategories(prefs), [prefs])
  const projectMap = useMemo(() => new Map((projects ?? []).map((p) => [p.id, p])), [projects])
  const labelMap = useMemo(() => new Map(labels.map((l) => [l.id, l])), [labels])
  const reminderTaskIds = useMemo(() => {
    const ids = new Set<string>()
    for (const r of reminders ?? []) {
      if (!r.deleted_at && !r.dismissed_at) ids.add(r.task_id)
    }
    return ids
  }, [reminders])

  const waitlistTasks = useMemo(() => {
    return (allTasks ?? [])
      .filter((task) => isWaitlistTask(task))
      .sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0))
  }, [allTasks])

  const counts = useMemo(() => {
    const map = new Map<string, number>()
    for (const task of waitlistTasks) {
      const gid = resolveWaitGroupId(task.wait_group, prefs)
      map.set(gid, (map.get(gid) ?? 0) + 1)
    }
    return map
  }, [waitlistTasks, prefs])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return waitlistTasks.filter((task) => {
      const gid = resolveWaitGroupId(task.wait_group, prefs)
      if (activeGroup !== 'all' && gid !== activeGroup) return false
      if (q && !task.title.toLowerCase().includes(q) && !(task.description ?? '').toLowerCase().includes(q)) return false
      if (labelFilter && !task.labels.includes(labelFilter)) return false
      if (projectFilter === '__none__' && task.project_id !== null) return false
      if (projectFilter && projectFilter !== '__none__' && task.project_id !== projectFilter) return false
      if (onlyDeadline && !task.deadline) return false
      if (onlyReminder && !reminderTaskIds.has(task.id)) return false
      return true
    })
  }, [waitlistTasks, prefs, activeGroup, query, labelFilter, projectFilter, onlyDeadline, onlyReminder, reminderTaskIds])

  const hasFilters = !!(query.trim() || labelFilter || projectFilter || onlyDeadline || onlyReminder)
  const editableFiltered = useMemo(
    () => filtered.filter((t) => canEditTask(t, memberships)),
    [filtered, memberships],
  )
  const selectedIds = useMemo(
    () => editableFiltered.filter((t) => selected.has(t.id)).map((t) => t.id),
    [editableFiltered, selected],
  )
  const allSelected = editableFiltered.length > 0 && selectedIds.length === editableFiltered.length

  function toggleOne(id: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function toggleAll() {
    if (allSelected) setSelected(new Set())
    else setSelected(new Set(editableFiltered.map((t) => t.id)))
  }

  async function batchSetCategory(groupId: string) {
    if (!groupId || selectedIds.length === 0 || batchBusy) return
    setBatchBusy(true)
    try {
      for (const id of selectedIds) await setTaskWaitGroup(id, groupId)
      showBulkToast(waitlistCopy.categoryChangedToast, null)
      setSelected(new Set())
    } finally {
      setBatchBusy(false)
    }
  }

  async function executeBatchDelete() {
    if (selectedIds.length === 0 || batchBusy) return
    setBatchBusy(true)
    try {
      for (const id of selectedIds) await deleteWithUndo(id)
      setSelected(new Set())
      setConfirmBatchDelete(false)
    } finally {
      setBatchBusy(false)
    }
  }

  return (
    <PageBody width="list" data-testid="meteor-waitlist-view">
      <PageHeader
        title={waitlistCopy.title}
        meta={waitlistTasks.length}
        help="inbox"
        actions={(
          <Button size="sm" variant="secondary" icon="sliders-horizontal" onClick={() => setShowManageCats(true)}>
            {waitlistCopy.addCategory}
          </Button>
        )}
      />

      <p className="mb-4 rounded-card border border-soft bg-subtle px-3.5 py-2.5 text-meta text-muted" data-testid="meteor-waitlist-note">
        {waitlistCopy.description}
      </p>

      <div className="mb-3 flex flex-wrap items-center gap-1.5" role="tablist" aria-label={waitlistCopy.title}>
        <button
          type="button"
          role="tab"
          aria-selected={activeGroup === 'all'}
          className={'mt-wait-pill' + (activeGroup === 'all' ? ' is-active' : '')}
          onClick={() => setActiveGroup('all')}
        >
          <span>{waitlistCopy.allTab}</span>
          <b>{waitlistTasks.length}</b>
        </button>
        {categories.map((cat) => (
          <button
            key={cat.id}
            type="button"
            role="tab"
            aria-selected={activeGroup === cat.id}
            data-wait-color={cat.color}
            className={'mt-wait-pill' + (activeGroup === cat.id ? ' is-active' : '')}
            onClick={() => setActiveGroup(cat.id)}
          >
            <i className="mt-wait-dot" aria-hidden="true" />
            <span>{cat.name}</span>
            <b>{counts.get(cat.id) ?? 0}</b>
          </button>
        ))}
      </div>

      <WaitlistFilterBar
        query={query} labelFilter={labelFilter} projectFilter={projectFilter}
        onlyDeadline={onlyDeadline} onlyReminder={onlyReminder} hasFilters={hasFilters}
        labels={labels} projects={projects ?? []}
        onQuery={setQuery} onLabel={setLabelFilter} onProject={setProjectFilter}
        onToggleDeadline={() => setOnlyDeadline((v) => !v)}
        onToggleReminder={() => setOnlyReminder((v) => !v)}
        onClear={() => { setQuery(''); setLabelFilter(''); setProjectFilter(''); setOnlyDeadline(false); setOnlyReminder(false) }}
      />

      {editableFiltered.length > 0 && (
        <WaitlistBatchBar
          allSelected={allSelected} selectedCount={selectedIds.length} categories={categories} busy={batchBusy}
          onToggleAll={toggleAll} onBatchCategory={(id) => void batchSetCategory(id)}
          onBatchSchedule={() => setScheduleIds(selectedIds)} onBatchDelete={() => setConfirmBatchDelete(true)}
        />
      )}

      {filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-card border border-soft bg-surface px-6 py-12 text-center" data-empty-state="waitlist">
          <Icon name="inbox" size={32} className="text-faint" />
          <p className="text-body font-medium text-default">
            {hasFilters || activeGroup !== 'all' ? waitlistCopy.emptyFiltered : waitlistCopy.emptyTitle}
          </p>
          <Button variant="secondary" size="sm" icon="plus" onClick={focusMeteorInput}>
            {waitlistCopy.emptyAction}
          </Button>
        </div>
      ) : (
        <ul className="space-y-2 pb-44" aria-label={waitlistCopy.title}>
          {filtered.map((task) => {
            const catId = resolveWaitGroupId(task.wait_group, prefs)
            const cat = categories.find((c) => c.id === catId) ?? categories[3]
            const project = task.project_id ? projectMap.get(task.project_id) : undefined
            const taskLabels = task.labels.map((id) => labelMap.get(id)).filter((l): l is Label => !!l)
            const editable = canEditTask(task, memberships)
            const shared = !!(task.project_id && memberships.has(task.project_id))
            return (
              <WaitlistRow
                key={task.id}
                task={task}
                category={cat}
                categories={categories}
                project={project}
                labels={taskLabels}
                hasReminder={reminderTaskIds.has(task.id)}
                editable={editable}
                shared={shared}
                checked={selected.has(task.id)}
                onToggleSelect={() => toggleOne(task.id)}
                onChangeCategory={(nextId) => {
                  act(setTaskWaitGroup(task.id, nextId).then(() => showBulkToast(waitlistCopy.categoryChangedToast, null)))
                }}
                onSchedule={() => setScheduleIds([task.id])}
              />
            )
          })}
        </ul>
      )}

      {showManageCats && (
        <WaitCategoryDialog prefs={prefs} categories={categories} onClose={() => setShowManageCats(false)} />
      )}
      {scheduleIds && (
        <WaitScheduleDialog
          taskIds={scheduleIds}
          today={today}
          onClose={() => setScheduleIds(null)}
          onScheduled={() => setSelected(new Set())}
        />
      )}
      {confirmBatchDelete && (
        <Dialog
          title={waitlistCopy.batchDeleteTitle(selectedIds.length)}
          role="alertdialog"
          size="sm"
          onClose={() => { if (!batchBusy) setConfirmBatchDelete(false) }}
        >
          <div className="space-y-3">
            <p className="text-body text-default">{waitlistCopy.batchDeleteDesc}</p>
            <DialogFooter>
              <Button variant="secondary" disabled={batchBusy} onClick={() => setConfirmBatchDelete(false)}>
                {actionDialogCopy.cancel}
              </Button>
              <Button variant="danger" busy={batchBusy} onClick={() => void executeBatchDelete()}>
                {actionDialogCopy.deleteConfirm}
              </Button>
            </DialogFooter>
          </div>
        </Dialog>
      )}
    </PageBody>
  )
}

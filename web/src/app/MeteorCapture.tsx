// The composer never sends keystrokes. A submission may use AI only on an
// available, consented account. The separate review owns the one write action.
import * as words from './meteor/messages'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { instantToLocalDue, viewerZone } from '../lib/dates'
import { useLabels, useMembershipMapOrLoading, useProjectsLoaded, useWorkspaceState } from '../lib/localData'
import { DestinationChanged, captureDue, captureError, capturePrefs, saveCapture, saveCapturePrefs, type CapturePrefs } from '../lib/meteorCapture'
import { meteorRequest, meteorSelection } from '../lib/meteorRequest'
import { createReview, type Destination } from '../lib/meteorReview'
import { visibleProjects } from '../lib/projects'
import { isReusable } from '../lib/reusable'
import { canEditTask } from '../lib/sharing'
import type { Route } from './router'
import { relativeFireAt } from '../lib/reminderTime'
import type { User } from '../lib/types'
import { parseCapture, type CaptureTask } from '../meteor/parse'
import { Button, Dialog, DialogFooter, ErrorText, Field, Icon, IconButton, Input, Select, Switch, Textarea } from '../ui'
import CaptureCards from './meteor/CaptureCards'
import { refreshCaptureAccess, useCaptureAccess } from './meteor/useCaptureAccess'
import { targetChoices } from './meteor/targets'
import { showBulkToast } from './bulk/toastStore'
import { QUICK_ADD_DRAFT_KEYS, readQuickAddDraft, writeQuickAddDraft } from './quickadd/draft'

const categories = ['科研', '教学', '学习', '工作', '生活', '其他']
const example = '明天下午三点开组会，提前半小时用闹钟提醒我，备注带上实验数据。周五提交论文。'
const presets = [0, 5, 10, 15, 30, 60, 1440]

function Preferences({ value, change }: { value: CapturePrefs; change: (p: CapturePrefs) => void }) {
  return <details className="rounded-control border border-default px-3 py-2">
    <summary className="cursor-pointer text-body font-medium">{words.preferences}</summary>
    <div className="mt-3 space-y-3">
      <Switch label={words.autoLabel} checked={value.autoClassify}
        onChange={(autoClassify) => change({ ...value, autoClassify })} />
      <Field label={words.defaultReminder}>
        <Select value={value.defaultMinutes ?? ''} onChange={(e) => change({
          ...value, defaultMinutes: e.target.value === '' ? null : Number(e.target.value),
        })}>
          <option value="">{words.noReminder}</option>
          {presets.map((n) => <option key={n} value={n}>{n === 0 ? words.atTime : n === 1440 ? '提前 1 天' : '提前 ' + n + ' 分钟'}</option>)}
        </Select>
      </Field>
      <Switch label={words.defaultAlarm} checked={value.defaultUrgent} disabled={value.defaultMinutes === null}
        onChange={(defaultUrgent) => change({ ...value, defaultUrgent })} />
    </div>
  </details>
}

function ReminderPreview({ task }: { task: CaptureTask }) {
  if (task.reminderMinutes === null || captureError(task)) return null
  const due = captureDue(task.due, task.zone)
  const ms = relativeFireAt(due, -task.reminderMinutes)
  if (!due || ms === null) return null
  const when = instantToLocalDue(ms, due.tz)
  return <p className="text-meta text-muted">
    {task.urgent ? '闹钟' : '通知'} · {when.date} {when.time}{due.tz ? words.zoneName(due.tz) : words.allDayLocal}
    {ms <= Date.now() && <span className="text-danger">{' ' + words.pastReminder}</span>}
  </p>
}

function TaskEditor({ task, index, choices, change, remove }: {
  task: CaptureTask; index: number; choices: string; change: (patch: Partial<CaptureTask>) => void; remove: () => void
}) {
  const [date, time = ''] = task.due.split('T')
  const projects = useProjectsLoaded(), memberships = useMembershipMapOrLoading()
  const available = projects && memberships ? visibleProjects(projects).filter(p => !isReusable(p) && canEditTask({ project_id: p.id }, memberships)) : []
  const members = task.projectId && memberships?.get(task.projectId)?.members
  const missing = task.projectId && !available.some(p => p.id === task.projectId)
  const mode = task.reminderMinutes === null ? 'none' : task.urgent ? 'alarm' : 'notify'
  const error = captureError(task)
  return <fieldset className="min-w-0 space-y-3 border-t border-default py-4">
    <div className="flex items-center gap-2">
      <span className="text-meta tabular-nums text-muted">{index + 1}</span>
      <Field label={words.taskName} hideLabel className="min-w-0 flex-1">
        <Input value={task.title} required className="font-medium" onChange={(e) => change({ title: e.target.value })} />
      </Field>
      <IconButton icon="x" label={'移除第 ' + (index + 1) + ' 条事项'} onClick={remove} />
    </div>
    <div className="grid grid-cols-2 gap-3">
      <Field label={words.date} className="min-w-0"><Input type="date" className="min-w-0" value={date} onChange={(e) => {
        const next = e.target.value
        change(next ? { due: time ? next + 'T' + time : next } : { due: '', reminderMinutes: null, urgent: false })
      }} /></Field>
      <Field label={words.time + words.zoneName(task.zone)} className="min-w-0">
        <Input type="time" className="min-w-0" disabled={!date} value={time}
          onChange={(e) => change({ due: e.target.value ? date + 'T' + e.target.value : date })} />
      </Field>
      <Field label={words.reminder}>
        <Select disabled={!date} value={mode} onChange={(e) => change({
          reminderMinutes: e.target.value === 'none' ? null : task.reminderMinutes ?? 0,
          urgent: e.target.value === 'alarm',
        })}>
          <option value="none">{words.noReminder}</option>
          <option value="notify">{words.notify}</option>
          <option value="alarm">{words.alarm}</option>
        </Select>
      </Field>
      <Field label={words.minutes}>
        <Input type="number" min={0} max={525600} step={1} inputMode="numeric" disabled={mode === 'none'} required={mode !== 'none'}
          value={Number.isNaN(task.reminderMinutes) ? '' : task.reminderMinutes ?? ''}
          placeholder={mode === 'none' ? '无' : words.zeroHint} onChange={(e) => change({ reminderMinutes: e.target.valueAsNumber })} />
      </Field>
    </div>
    <ReminderPreview task={task} />
    <Field label={words.deadline}><Input type="date" value={task.deadline ?? ''} onChange={e => change({ deadline: e.target.value })} /></Field>
    {task.deadline && date > task.deadline && <p className="mt-late">{words.lateSchedule}</p>}
    {(!!available.length || !!task.projectId) && <div className="grid grid-cols-2 gap-3">
      <Field label={words.project} className="min-w-0">
        <Select value={task.projectId ?? ''} onChange={e => {
          const id = e.target.value
          change({ projectId: id || undefined, shared: !!id && memberships?.has(id), assigneeId: undefined })
        }}>
          <option value="">{words.personalProject}</option>
          {missing && <option value={task.projectId} disabled>{words.chooseAgain}</option>}
          {available.map(p => <option key={p.id} value={p.id}>{memberships?.has(p.id) ? '共享 · ' : ''}{p.name}</option>)}
        </Select>
      </Field>
      <Field label={words.assignee} className="min-w-0">
        <Select disabled={!members} value={task.assigneeId ?? ''} onChange={e => change({ assigneeId: e.target.value || undefined })}>
          <option value="">{members ? words.unclaimed : '自己'}</option>
          {members && members.map(m => <option key={m.userId} value={m.userId}>{m.name || m.email}</option>)}
        </Select>
      </Field>
    </div>}
    {task.shared && <p className="mt-note">{words.shareHint}</p>}
    <div className="grid gap-3 sm:grid-cols-3">
      <Field label={words.category}><Input list={choices} maxLength={48} placeholder={words.uncategorized} value={task.project}
        onChange={(e) => change({ project: e.target.value })} /></Field>
      <Field label={words.note} className="sm:col-span-2">
        <Textarea rows={1} className="min-h-0 resize-y" placeholder={words.optional} value={task.notes} onChange={(e) => change({ notes: e.target.value })} />
      </Field>
    </div>
    {error && <ErrorText>{error}</ErrorText>}
  </fieldset>
}

export default function MeteorCapture({ user, fromSheet, inline = false, scopeKey, route, manual, active = true }: {
  active?: boolean
  user: Pick<User, 'id' | 'role'>; fromSheet: boolean; inline?: boolean; scopeKey?: string; route?: Route; manual?: () => void
}) {
  const [sheet] = useState(() => fromSheet ? readQuickAddDraft(QUICK_ADD_DRAFT_KEYS.sheet) : null)
  const [capture] = useState(() => createReview(sheet?.value, user.id, scopeKey))
  const { text, preview, editing, error, saving, destination, minimised } = useSyncExternalStore(capture.subscribe, capture.read)
  const setError = (error: string) => capture.change({ error })
  const [prefs, setPrefs] = useState(() => capturePrefs(user.id))
  const [parsing, setParsing] = useState(false)
  const busy = saving ? 'save' : parsing ? 'parse' : null
  // Publish a boolean only. The desktop must not restart over an editable
  // preview or a restored draft even when the form is not currently visible.
  const hasDraft = !!text.trim() || !!preview || !!busy
  useEffect(() => {
    if (inline && window.meteorDesktop?.protocol === 1) {
      void window.meteorDesktop.publish({ kind: 'draft', dirty: hasDraft }).catch(() => undefined)
    }
  }, [hasDraft, inline])
  const request = useRef<AbortController | null>(null)
  const choices = useId()
  const labels = useLabels()
  const access = useCaptureAccess(user)
  const { available: canAI, privacy, connection } = access
  const selected = meteorSelection.use(), state = useWorkspaceState()
  const defaultScope = inline && !state.all && state.current === state.defaultId ? state.defaultId : ''
  useLayoutEffect(() => {
    if (defaultScope) capture.resolveDefault(defaultScope)
  }, [capture, defaultScope])
  const projects = useProjectsLoaded(), memberships = useMembershipMapOrLoading()
  const project = route?.view === 'project' && memberships && canEditTask({ project_id: route.id }, memberships)
    ? projects?.find(p => p.id === route.id && !p.archived && !p.deleted_at) : undefined
  const context: Destination = {
    day: route?.view === 'today' ? selected.day ?? undefined : route?.view === 'day' ? route.date : undefined,
    label: route?.view === 'label' ? labels.find(l => l.id === route.id)?.name : undefined,
    projectId: project?.id, shared: project ? memberships?.has(project.id) : undefined,
  }
  const contextKey = JSON.stringify(context)
  const [pending, setPending] = useState<{ key: string; value: Destination } | null>(null)
  const target = text ? destination : pending?.key === contextKey ? pending.value : context
  const targetName = target.projectId && projects?.find(p => p.id === target.projectId)?.name
  const person = target.projectId && memberships?.get(target.projectId)?.members.find(m => m.userId === target.assigneeId)
  const contextText = [target.projectId ? (target.shared ? '共享 · ' : '') + (targetName || '项目不可用') : '',
    target.assigneeId && (person ? person.name || person.email : '成员已变更'), target.day, target.label && '#' + target.label,
    state.all && !target.projectId ? '默认工作区' : ''].filter(Boolean).join(' · ')
  function setText(value: string, selected?: Destination) {
    const next = selected ?? (value ? target : {})
    setPending(!value && selected ? { key: contextKey, value: selected } : null)
    capture.change({ text: value, destination: next, error: '' })
  }
  const options = useMemo(() => [...new Set([...categories, ...labels.map(l => l.name).filter(s => s.length <= 48)])], [labels])
  const targets = useMemo(() => targetChoices(projects ?? [], memberships, options), [projects, memberships, options])
  const ready = !!text.trim() && text.length <= 2000 && !busy
  useEffect(() => () => request.current?.abort(), [])

  function close() {
    if (busy === 'save') return
    request.current?.abort()
    setParsing(false)
    if (!inline) meteorRequest.set(null)
  }
  async function parse(useAI: boolean) {
    if (!ready || (useAI && !canAI) || request.current) return
    const controller = new AbortController()
    request.current = controller
    setParsing(true)
    setError('')
    try {
      // Never send names collected from several workspaces. An explicit label
      // is also applied locally and needs no classification by a provider.
      const projects = prefs.autoClassify && !target.label ? state.all && useAI ? categories : options : []
      const result = await parseCapture({ text: text.trim(), projects, ...prefs, zone: viewerZone(), selectedDay: target.day, useAI, connection, signal: controller.signal })
      if (controller.signal.aborted) return
      if (useAI && result.source === 'local') refreshCaptureAccess()
      if (result.tasks.length) capture.change({ minimised: false, preview: { ...result, tasks: result.tasks.map(task => ({
        ...task,
        project: target.label || task.project, projectId: target.projectId, shared: target.shared, assigneeId: target.assigneeId,
      })) } })
      else setError('还没找到事项，请补充要做的事。')
    } catch {
      if (!controller.signal.aborted) setError('整理失败，原文已保留。请重试或选择本地整理。')
    } finally {
      if (request.current === controller) request.current = null
      if (!controller.signal.aborted) setParsing(false)
    }
  }
  async function save() {
    if (busy || capture.read().saving || !preview || preview.tasks.some(captureError)) return
    capture.change({ saving: true, error: '' })
    try {
      const added = await saveCapture(preview.tasks, scopeKey)
      if (sheet?.value && !sheet.notes && readQuickAddDraft(QUICK_ADD_DRAFT_KEYS.sheet)?.value === sheet.value) {
        writeQuickAddDraft(QUICK_ADD_DRAFT_KEYS.sheet, { value: '' })
      }
      showBulkToast(added.label, added.undoId)
      capture.change({ preview: null, text: '', saving: false, editing: null, destination: {}, error: '' })
      if (!inline) meteorRequest.set(null)
    } catch (err) {
      capture.change({ saving: false, error: err instanceof DestinationChanged ?
        '工作区、项目权限或成员有变化，请重新选择项目和负责人。' : '保存失败，预览已保留。请检查设备存储后再试。' })
    }
  }
  function revise(tasks: CaptureTask[]) {
    if (!preview || busy) return
    capture.change({ preview: tasks.length ? { ...preview, tasks } : null, error: '' })
  }
  const preferences = <Preferences value={prefs} change={(value) => { setPrefs(value); saveCapturePrefs(user.id, value) }} />
  const suggestions = <datalist id={choices}>{options.map((item) => <option key={item} value={item} />)}</datalist>
  if (inline) return <CaptureCards active={active} text={text} changeText={setText} contextText={contextText}
    clearContext={() => setText(text, {})} manual={manual} access={access} targets={targets}
    canClear={!!(target.day || target.projectId || target.label)} pick={(rest, patch) => setText(rest, { ...target, ...patch })}
    minimised={minimised} setMinimised={minimised => capture.change({ minimised })}
    discard={() => capture.change({ text: '', destination: {}, preview: null, editing: null, error: '' })}
    editing={editing} setEditing={value => capture.change({ editing: value })}
    ready={ready} busy={busy} error={error} preview={preview} preferences={preferences}
    parse={parse} save={save} close={close} revise={revise} editor={(task, index, change, remove) =>
      <>{suggestions}<TaskEditor task={task} index={index} choices={choices} change={change} remove={remove} /></>} />
  return <Dialog title={preview ? '确认 ' + preview.tasks.length + ' 条事项' : words.capture} testId="meteor-capture"
    size="lg" onClose={close} dismissable={!text && !busy} onEscape={preview ? () => revise([]) : close}>
    {!preview ? <div className="space-y-4">
      <Field label={words.prompt}>
        <Textarea data-autofocus rows={5} value={text} placeholder={example} disabled={!!busy}
          onChange={(e) => { setText(e.target.value); setError('') }} />
      </Field>
      <div className="flex items-center justify-between gap-2">
        <Button variant="ghost" size="sm" icon="sparkles" disabled={!!text || !!busy} onClick={() => setText(example)}>{words.example}</Button>
        <span className={'text-meta tabular-nums ' + (text.length > 2000 ? 'text-danger' : 'text-muted')}>{text.length} / 2000</span>
      </div>
      {preferences}
      <p className="text-meta text-muted">{privacy}</p>
      <DialogFooter>
        <Button variant={canAI ? 'secondary' : 'primary'} disabled={!ready} onClick={() => parse(false)}>{words.local}</Button>
        {canAI && <Button variant="primary" icon="sparkles" disabled={!ready} onClick={() => parse(true)}>{busy === 'parse' ? words.parsing : words.ai}</Button>}
      </DialogFooter>
    </div> : <div>
      {suggestions}
      <p role="status" className="mb-3 text-meta text-muted">
        {preview.source === 'ai' ? words.aiComplete : words.localComplete} · {words.reviewHint}{preview.warning}
      </p>
      {preview.tasks.map((task, index) => <TaskEditor key={index} task={task} index={index} choices={choices}
        remove={() => revise(preview.tasks.filter((_, i) => i !== index))}
        change={(patch) => revise(preview.tasks.map((t, i) => i === index ? { ...t, ...patch } : t))} />)}
      {preview.tasks.some((t) => t.urgent && t.reminderMinutes !== null) && <p className="mb-3 flex items-start gap-2 text-meta text-muted">
        <Icon name="bell" size="sm" />{words.alarmHint}
      </p>}
      <DialogFooter className="sticky bottom-0 z-raised -mx-4 border-t border-soft bg-surface px-4 pt-3 pb-[max(0.75rem,var(--safe-bottom))]">
        <Button variant="ghost" onClick={() => revise([])} disabled={!!busy}>{words.backToInput}</Button>
        <Button variant="primary" disabled={!!busy || preview.tasks.some(captureError)} onClick={save}>{busy === 'save' ? words.adding : words.confirm}</Button>
      </DialogFooter>
    </div>}
    {error && <ErrorText className="mt-3" size="body">{error}</ErrorText>}
  </Dialog>
}

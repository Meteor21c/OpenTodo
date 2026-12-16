// A Chinese capture starts with plain text. Only the AI button may send it;
// neither path writes anything until all drafts have been reviewed.
import { useEffect, useId, useRef, useState } from 'react'
import { instantToLocalDue, localDueOf, logicalToday } from '../lib/dates'
import { useEncryption } from '../lib/e2ee'
import { useLabels } from '../lib/localData'
import { captureDue, captureError, capturePrefs, saveCapture, saveCapturePrefs, type CapturePrefs } from '../lib/meteorCapture'
import { classicPhone, meteorPhoneBuild, meteorRequest, meteorSelection } from '../lib/meteorRequest'
import { useOnline } from '../lib/online'
import { relativeFireAt } from '../lib/reminderTime'
import type { User } from '../lib/types'
import { parseCapture, type CaptureTask } from '../meteor/parse'
import { Button, DESKTOP_HEADER_QUERY, useMediaQuery, Dialog, DialogFooter, ErrorText, Field, Icon, IconButton, Input, Select, Switch, Textarea } from '../ui'
import PhoneCapture from './meteor/PhoneCapture'
import { showBulkToast } from './bulk/toastStore'
import { QUICK_ADD_DRAFT_KEYS, readQuickAddDraft, writeQuickAddDraft } from './quickadd/draft'

const categories = ['科研', '教学', '学习', '工作', '生活', '其他']
const example = '明天下午三点开组会，提前半小时用闹钟提醒我，备注带上实验数据。周五提交论文。'
const presets = [0, 5, 10, 15, 30, 60, 1440]
type Preview = { tasks: CaptureTask[]; source: 'ai' | 'local'; warning?: string }

function Preferences({ value, change }: { value: CapturePrefs; change: (p: CapturePrefs) => void }) {
  return <details className="rounded-control border border-default px-3 py-2">
    <summary className="cursor-pointer text-body font-medium">本机录入偏好</summary>
    <div className="mt-3 space-y-3">
      <Switch label="自动分类为标签" checked={value.autoClassify}
        onChange={(autoClassify) => change({ ...value, autoClassify })} />
      <Field label="有具体时间时，默认提醒">
        <Select value={value.defaultMinutes ?? ''} onChange={(e) => change({
          ...value, defaultMinutes: e.target.value === '' ? null : Number(e.target.value),
        })}>
          <option value="">不提醒</option>
          {presets.map((n) => <option key={n} value={n}>{n === 0 ? '到点提醒' : n === 1440 ? '提前 1 天' : '提前 ' + n + ' 分钟'}</option>)}
        </Select>
      </Field>
      <Switch label="将默认提醒设为闹钟" checked={value.defaultUrgent} disabled={value.defaultMinutes === null}
        onChange={(defaultUrgent) => change({ ...value, defaultUrgent })} />
    </div>
  </details>
}

function ReminderPreview({ task }: { task: CaptureTask }) {
  if (task.reminderMinutes === null || captureError(task)) return null
  const due = captureDue(task.due)
  const ms = relativeFireAt(due, -task.reminderMinutes)
  if (!due || ms === null) return null
  const when = instantToLocalDue(ms, due.tz)
  return <p className="text-meta text-muted">
    {task.urgent ? '闹钟' : '通知'} · {when.date} {when.time}{due.tz ? '（北京时间）' : '（本地时间，按 09:00 计算）'}
    {ms <= Date.now() && <span className="text-danger"> 提醒时间已过，请核对。</span>}
  </p>
}

function TaskEditor({ task, index, choices, change, remove }: {
  task: CaptureTask; index: number; choices: string; change: (patch: Partial<CaptureTask>) => void; remove: () => void
}) {
  const [date, time = ''] = task.due.split('T')
  const mode = task.reminderMinutes === null ? 'none' : task.urgent ? 'alarm' : 'notify'
  const error = captureError(task)
  return <fieldset className="min-w-0 space-y-3 border-t border-default py-4">
    <div className="flex items-center gap-2">
      <span className="text-meta tabular-nums text-muted">{index + 1}</span>
      <Field label="事项名称" hideLabel className="min-w-0 flex-1">
        <Input value={task.title} required className="font-medium" onChange={(e) => change({ title: e.target.value })} />
      </Field>
      <IconButton icon="x" label={'移除第 ' + (index + 1) + ' 条事项'} onClick={remove} />
    </div>
    <div className="grid grid-cols-2 gap-3">
      <Field label="日期" className="min-w-0"><Input type="date" className="min-w-0" value={date} onChange={(e) => {
        const next = e.target.value
        change(next ? { due: time ? next + 'T' + time : next } : { due: '', reminderMinutes: null, urgent: false })
      }} /></Field>
      <Field label="时间（北京）" className="min-w-0">
        <Input type="time" className="min-w-0" disabled={!date} value={time}
          onChange={(e) => change({ due: e.target.value ? date + 'T' + e.target.value : date })} />
      </Field>
      <Field label="提醒">
        <Select disabled={!date} value={mode} onChange={(e) => change({
          reminderMinutes: e.target.value === 'none' ? null : task.reminderMinutes ?? 0,
          urgent: e.target.value === 'alarm',
        })}>
          <option value="none">不提醒</option>
          <option value="notify">普通通知</option>
          <option value="alarm">紧急闹钟</option>
        </Select>
      </Field>
      <Field label="提前分钟数">
        <Input type="number" min={0} max={525600} step={1} inputMode="numeric" disabled={mode === 'none'} required={mode !== 'none'}
          value={Number.isNaN(task.reminderMinutes) ? '' : task.reminderMinutes ?? ''}
          placeholder={mode === 'none' ? '无' : '0 表示到点'} onChange={(e) => change({ reminderMinutes: e.target.valueAsNumber })} />
      </Field>
    </div>
    <ReminderPreview task={task} />
    <div className="grid gap-3 sm:grid-cols-3">
      <Field label="分类标签"><Input list={choices} maxLength={48} placeholder="无分类" value={task.project}
        onChange={(e) => change({ project: e.target.value })} /></Field>
      <Field label="备注" className="sm:col-span-2">
        <Textarea rows={1} className="min-h-0 resize-y" placeholder="选填" value={task.notes} onChange={(e) => change({ notes: e.target.value })} />
      </Field>
    </div>
    {error && <ErrorText>{error}</ErrorText>}
  </fieldset>
}

export default function MeteorCapture({ user, fromSheet }: { user: Pick<User, 'id' | 'role'>; fromSheet: boolean }) {
  const classic = classicPhone.use()
  const phone = !useMediaQuery(DESKTOP_HEADER_QUERY) && meteorPhoneBuild() && !classic && user.role === 'owner'
  const [sheet] = useState(() => fromSheet ? readQuickAddDraft(QUICK_ADD_DRAFT_KEYS.sheet) : null)
  const [text, setText] = useState(sheet?.value ?? '')
  const [prefs, setPrefs] = useState(() => capturePrefs(user.id))
  const [preview, setPreview] = useState<Preview | null>(null)
  const [busy, setBusy] = useState<'parse' | 'save' | null>(null)
  const [error, setError] = useState('')
  const request = useRef<AbortController | null>(null)
  const choices = useId()
  const labels = useLabels()
  const online = useOnline()
  const enc = useEncryption()
  const protectedAccount = enc.enabled || !!enc.migration || enc.recordMissing
  const canAI = user.role === 'owner' && !protectedAccount && online
  const options = [...new Set([...categories, ...labels.map((l) => l.name).filter((s) => s.length <= 48)])].slice(0, 32)
  const ready = !!text.trim() && text.length <= 2000 && !busy
  useEffect(() => () => request.current?.abort(), [])

  function close() {
    if (busy === 'save') return
    request.current?.abort()
    meteorRequest.set(null)
  }
  async function parse(useAI: boolean) {
    if (!ready || (useAI && !canAI)) return
    const controller = new AbortController()
    request.current = controller
    setBusy('parse')
    setError('')
    try {
      const result = await parseCapture({ text: text.trim(), projects: prefs.autoClassify ? options : [], ...prefs, useAI, signal: controller.signal })
      if (controller.signal.aborted) return
      if (result.tasks.length) setPreview(result)
      else setError('还没找到事项，请补充要做的事。')
    } catch {
      if (!controller.signal.aborted) setError('整理失败，原文已保留。请重试或选择本地整理。')
    } finally {
      if (!controller.signal.aborted) setBusy(null)
    }
  }
  async function save() {
    if (busy || !preview || preview.tasks.some(captureError)) return
    setBusy('save')
    setError('')
    try {
      const added = await saveCapture(preview.tasks)
      if (sheet?.value && !sheet.notes && readQuickAddDraft(QUICK_ADD_DRAFT_KEYS.sheet)?.value === sheet.value) {
        writeQuickAddDraft(QUICK_ADD_DRAFT_KEYS.sheet, { value: '' })
      }
      if (meteorRequest.get() === 'phone') {
        const date = localDueOf(captureDue(preview.tasks[0].due))?.date
        meteorSelection.set({ mode: date ? 'day' : 'list', day: date && date !== logicalToday() ? date : null })
      }
      showBulkToast(added.label, added.undoId)
      meteorRequest.set(null)
    } catch {
      setError('保存失败，预览已保留。请检查设备存储后再试。')
      setBusy(null)
    }
  }
  function revise(tasks: CaptureTask[]) {
    if (!preview || busy) return
    setPreview(tasks.length ? { ...preview, tasks } : null)
    setError('')
  }
  const privacy = canAI ? '选择 AI 整理后，本段文字、启用的分类名称和提醒偏好会发送给已配置的模型。本地整理无需联网。' :
    protectedAccount ? '加密账号仅在本机整理。' : !online ? '设备已离线，仍可在本机整理。' : '当前账号使用本地整理。'
  const preferences = <Preferences value={prefs} change={(value) => { setPrefs(value); saveCapturePrefs(user.id, value) }} />
  const suggestions = <datalist id={choices}>{options.map((item) => <option key={item} value={item} />)}</datalist>
  if (phone) return <PhoneCapture text={text} changeText={v => { setText(v); setError('') }}
    canAI={canAI} ready={ready} busy={busy} error={error} preview={preview} privacy={privacy} preferences={preferences}
    parse={parse} save={save} close={close} revise={revise} editor={(task, index, change, remove) =>
      <>{suggestions}<TaskEditor task={task} index={index} choices={choices} change={change} remove={remove} /></>} />
  return <Dialog title={preview ? '确认 ' + preview.tasks.length + ' 条事项' : '智能录入'} testId="meteor-capture"
    size="lg" onClose={close} dismissable={!text && !busy} onEscape={preview ? () => revise([]) : close}>
    {!preview ? <div className="space-y-4">
      <Field label="想记录什么？">
        <Textarea data-autofocus rows={5} value={text} placeholder={example} disabled={!!busy}
          onChange={(e) => { setText(e.target.value); setError('') }} />
      </Field>
      <div className="flex items-center justify-between gap-2">
        <Button variant="ghost" size="sm" icon="sparkles" disabled={!!text || !!busy} onClick={() => setText(example)}>试用示例</Button>
        <span className={'text-meta tabular-nums ' + (text.length > 2000 ? 'text-danger' : 'text-muted')}>{text.length} / 2000</span>
      </div>
      {preferences}
      <p className="text-meta text-muted">{privacy}</p>
      <DialogFooter>
        <Button variant={canAI ? 'secondary' : 'primary'} disabled={!ready} onClick={() => parse(false)}>本地整理</Button>
        {canAI && <Button variant="primary" icon="sparkles" disabled={!ready} onClick={() => parse(true)}>{busy === 'parse' ? '正在整理…' : 'AI 整理'}</Button>}
      </DialogFooter>
    </div> : <div>
      {suggestions}
      <p role="status" className="mb-3 text-meta text-muted">
        {preview.source === 'ai' ? 'AI 已整理' : '已在本机整理'} · 请核对时间与分类。{preview.warning}
      </p>
      {preview.tasks.map((task, index) => <TaskEditor key={index} task={task} index={index} choices={choices}
        remove={() => revise(preview.tasks.filter((_, i) => i !== index))}
        change={(patch) => revise(preview.tasks.map((t, i) => i === index ? { ...t, ...patch } : t))} />)}
      {preview.tasks.some((t) => t.urgent && t.reminderMinutes !== null) && <p className="mb-3 flex items-start gap-2 text-meta text-muted">
        <Icon name="bell" size="sm" />iPhone 闹钟需 iOS 26 及以上、授权并提前打开 App 同步。网页仅发普通通知。
      </p>}
      <DialogFooter className="sticky bottom-0 z-raised -mx-4 border-t border-soft bg-surface px-4 pt-3 pb-[max(0.75rem,var(--safe-bottom))]">
        <Button variant="ghost" onClick={() => revise([])} disabled={!!busy}>返回原文</Button>
        <Button variant="primary" disabled={!!busy || preview.tasks.some(captureError)} onClick={save}>{busy === 'save' ? '正在添加…' : '确认添加'}</Button>
      </DialogFooter>
    </div>}
    {error && <ErrorText className="mt-3" size="body">{error}</ErrorText>}
  </Dialog>
}

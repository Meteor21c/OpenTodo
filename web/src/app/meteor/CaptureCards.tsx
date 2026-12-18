import * as words from './messages'
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { composing } from '../../lib/composeKey'
import { useMembershipMapOrLoading, useProjectsLoaded } from '../../lib/localData'
import { instantToLocalDue } from '../../lib/dates'
import { categoryColor, compactDate, dayIndex, relativeDay, weekNames } from '../../lib/meteorAgenda'
import { captureDue, captureError } from '../../lib/meteorCapture'
import type { Destination, Editing } from '../../lib/meteorReview'
import { relativeFireAt } from '../../lib/reminderTime'
import { useMinuteNow } from '../../lib/timeEntries'
import type { CaptureTask } from '../../meteor/parse'
import { Icon, Tooltip, TruncatedText } from '../../ui'
import { navigate } from '../router'
import { connectionRoute } from './connection'
import { refreshCaptureAccess, type useCaptureAccess } from './useCaptureAccess'
import { Orb, PhoneSheet } from './Elements'
import { TargetList, useTargetMenu } from './TargetMenu'
import type { Target } from './targets'

const example = '明天下午三点开题汇报，提前半小时用闹钟提醒我带上电脑。\n明晚七点半去游泳。'
const timing = /(提前\s*[零〇一二两三四五六七八九十百半个\d]+\s*(?:分钟|小时|钟头|天|刻钟|分)|大后天|今天|明天|后天|明晚|今晚|明早|今早|(?:下下|下|本|这)?(?:周|星期)[一二三四五六日天]|(?:凌晨|早上|上午|中午|下午|傍晚|晚上)?[零〇一二两三四五六七八九十\d]{1,3}(?:点(?:半|一刻|三刻|[零一二三四五六七八九十\d]+分?)?|[:：]\d{2}))/g

type Props = {
  active: boolean
  minimised: boolean; setMinimised: (value: boolean) => void
  canClear: boolean; targets: { projects: Target[]; labels: Target[] }; pick: (rest: string, patch: Destination) => void
  contextText: string; clearContext: () => void; discard: () => void
  manual?: () => void
  access: ReturnType<typeof useCaptureAccess>
  editing: Editing; setEditing: (value: Editing) => void
  text: string; changeText: (v: string) => void; preferences: ReactNode
  ready: boolean; busy: 'parse' | 'save' | null; error: string
  parse: (ai: boolean) => void; save: () => void; close: () => void
  preview: { tasks: CaptureTask[]; source: 'ai' | 'local'; warning?: string } | null
  revise: (tasks: CaptureTask[]) => void
  editor: (task: CaptureTask, i: number, change: (p: Partial<CaptureTask>) => void, remove: () => void) => ReactNode
}

function Draft({ task, edit, now, busy }: { task: CaptureTask; edit: () => void; now: number; busy: boolean }) {
  const projects = useProjectsLoaded(), memberships = useMembershipMapOrLoading()
  const project = task.projectId && projects?.find(p => p.id === task.projectId)
  const person = task.projectId && memberships?.get(task.projectId)?.members.find(m => m.userId === task.assigneeId)
  const due = captureDue(task.due, task.zone), error = captureError(task)
  const today = instantToLocalDue(now, due?.tz).date
  const name = due ? relativeDay(due.date, today) + '（周' + weekNames[dayIndex(due.date)] + '）' : words.noTime
  const lead = task.reminderMinutes
  const ms = lead === null || error ? null : relativeFireAt(due, -lead)
  const fire = ms !== null ? instantToLocalDue(ms, due?.tz) : null
  return <button className="mt-draft" onClick={edit} style={{ '--category': categoryColor(task.project) } as CSSProperties} disabled={busy}>
    <span className="mt-draft-body">
      <span className="mt-draft-title"><strong>{task.title || words.untitled}</strong>
        {!!task.project && <span className="mt-tag">{task.project}</span>}</span>
      <span className="mt-draft-info"><Icon name="calendar-days" size={15} />{name}{due?.time ?? ''}</span>
      {task.deadline && <span className={'mt-draft-info' + (due && due.date > task.deadline ? ' mt-late' : '')}>
        <Icon name="flag" size={15} />{task.deadline} 截止{due && due.date > task.deadline && ' · ' + words.lateDate}</span>}
      {task.projectId && <span className="mt-draft-info"><Icon name={task.shared ? 'users' : 'folder'} size={15} />
        {task.shared && '共享 · '}{project ? project.name : words.chooseAgain}
        {task.assigneeId ? ' · ' + (person ? person.name || person.email : '成员已变更') : task.shared ? ' · ' + words.unclaimed : ''}
      </span>}
      {fire && <span className={'mt-draft-info' + (task.urgent ? ' mt-urgent' : '')}>
        <Icon name={task.urgent ? 'alarm-clock' : 'bell'} size={15} />
        {fire.date !== due?.date ? compactDate(fire.date) + ' ' : ''}{fire.time} {task.urgent ? '闹钟' : '通知'}
        {' · ' + words.leadTime(lead ?? 0)}</span>}
      {lead === null && <span className="mt-draft-note"><Icon name="bell" size={14} />{words.noReminder}</span>}
      {task.notes && <span className="mt-draft-note"><Icon name="pencil" size={14} />{task.notes}</span>}
      {ms !== null && ms <= now && <span className="mt-late">{words.pastReminder}</span>}
      {error && <span className="mt-late">{error}</span>}
    </span><span className="mt-draft-arrow"><Icon name="chevron-right" size={16} /></span>
  </button>
}

// WebKit needs explicit sizing. Recalculate wrapping on width changes too,
// without moving the reader back to the top of a long draft.
function fitInput(field: HTMLTextAreaElement) {
  const top = field.scrollTop
  field.style.height = 'auto'
  field.style.height = Math.min(field.scrollHeight, 120) + 'px'
  field.scrollTop = field.selectionEnd === field.value.length ? field.scrollHeight : top
}

export default function CaptureCards({ active, text, changeText, preferences, access, ready, busy, error, parse, save, minimised, setMinimised,
  close, preview, revise, editor, editing, setEditing, manual, discard, contextText, clearContext, canClear, targets, pick }: Props) {
  const { available: canAI, access: state, choice, choose, privacy, label } = access
  const reviewing = !!preview
  const now = useMinuteNow(reviewing)
  const input = useRef<HTMLTextAreaElement>(null)
  const [options, setOptions] = useState<'options' | 'consent' | 'enable' | 'discard' | 'targets' | null>(null)
  const menu = useTargetMenu(text, targets, pick)
  const tasks = preview?.tasks ?? []
  const useAI = canAI && choice === 'ai'
  const consenting = options === 'consent' || options === 'enable'
  const needsConnection = state === 'connect' || state === 'check'
  const checking = state === 'loading'
  const hasAlarm = tasks.some(t => t.urgent && t.reminderMinutes !== null)
  function toggleAI() {
    if (!canAI || busy) return
    if (choice === 'ask') setOptions('enable')
    else choose(useAI ? 'local' : 'ai')
  }
  function submit() {
    if (!ready || checking) return
    setMinimised(false)
    if (canAI && choice === 'ask') setOptions('consent')
    else parse(useAI)
  }
  function enter() {
    requestAnimationFrame(() => input.current?.focus())
  }
  function back() {
    if (busy) return
    if (editing) setEditing(null)
    else setMinimised(true)
  }
  function confirm() {
    if (!editing) return
    revise(tasks.map((t, i) => i === editing.index ? editing.task : t))
    setEditing(null)
  }
  useLayoutEffect(() => {
    if (input.current) fitInput(input.current)
  }, [text, preview, active])
  useLayoutEffect(() => {
    const field = input.current
    if (!field || typeof ResizeObserver === 'undefined') return
    let width = field.clientWidth
    let frame = 0
    const observer = new ResizeObserver(() => {
      if (field.clientWidth === width) return
      width = field.clientWidth
      // Changing the observed height during delivery triggers a WebKit
      // resize loop. Fit once after the last width change in this frame.
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => fitInput(field))
    })
    observer.observe(field)
    return () => { observer.disconnect(); cancelAnimationFrame(frame) }
  }, [reviewing, active])
  // A hidden footer cannot hide a portalled dialog. Keep the draft mounted,
  // but never cover a settings, read-only or task page with its review.
  if (!active) return null
  const actions = editing ? <>
    <button className="mt-secondary" onClick={back}>{words.cancel}</button>
    <button className="mt-primary" onClick={confirm} disabled={!!captureError(editing.task)}>{words.applyEdits}</button>
  </> : <>
    <button className="mt-secondary" onClick={() => { revise([]); enter() }} disabled={!!busy}>{words.editInput}</button>
    <button className="mt-primary" disabled={!!busy || tasks.some(captureError)} onClick={save}>
      {busy === 'save' ? words.adding : words.addCount(tasks.length)}
    </button>
  </>
  return <>
    {preview ? <button className="mt-compose mt-resume" data-meteor-input="" onClick={() => setMinimised(false)}>
      <Icon name="layers" size={19} /><strong>{words.pendingCount(tasks.length)}</strong><span>{text}</span><Icon name="chevron-right" size={18} />
    </button> : <>
      {contextText && <div className="mt-context"><TruncatedText text={contextText} />{canClear && !busy && <button onClick={clearContext}
        aria-label={words.clearContext}><Icon name="x" size={14} /></button>}</div>}
      {!busy && menu.menu}
      <div className="mt-compose" data-busy={!!busy || undefined}>
        <Tooltip label={words.captureOptions} side="top">
          <button className="mt-entry-plus" aria-label={words.captureOptions} onClick={() => setOptions('options')} disabled={!!busy}>
            <Icon name="plus" size={20} /></button>
        </Tooltip>
        <textarea ref={input} data-meteor-input="" aria-label={words.newEntry} rows={1} enterKeyHint="send" {...menu.field}
          placeholder={busy ? words.parsing : words.newEntry} value={text} readOnly={!!busy}
          onKeyDown={e => {
            if (composing(e) || menu.handle(e)) return
            if (e.key !== 'Enter' || e.shiftKey) return
            e.preventDefault()
            submit()
          }} onChange={e => changeText(e.target.value)} />
        {busy === 'parse' ? <button className="mt-cta" aria-label={words.stopParse} onClick={close}><Icon name="x" size={19} /></button> :
          <Tooltip label={words.preview} side="top">
            <button className="mt-cta" disabled={!ready || checking} aria-label={words.preview} onClick={submit}>
              <Icon name={text ? 'arrow-up' : 'sparkles'} size={20} /></button>
          </Tooltip>}
      </div>
      <div className="mt-entry-info">
        <div className="mt-entry-mode">
          <button className="mt-ai-toggle" role="switch" aria-checked={useAI} aria-label={words.ai}
            disabled={!canAI || !!busy} onClick={toggleAI}>
            <Icon name="sparkles" size={15} />{words.ai}<span className="mt-switch" />
          </button>
          {busy ? <span role="status">{words.parsing}</span> :
            needsConnection ? <button className="mt-connect" onClick={() => navigate(connectionRoute)}>
              {label}<Icon name="chevron-right" size={13} /></button> :
            state === 'error' ? <button className="mt-connect" onClick={refreshCaptureAccess}>{words.retryAccess}</button> :
            !canAI ? <span role="status">{label}</span> :
            !useAI && <span>{choice === 'ask' ? words.chooseMethod : words.local}</span>}
        </div>
        {error ? <span className="mt-late" role="alert">{error}</span> : text.length > 1800 ?
          <span className={text.length > 2000 ? 'mt-late' : ''}>{text.length} / 2000</span> :
          <span className="mt-entry-hint">{words.saveAfter}<span className="mt-hint-key">　↵ 整理　⇧ ↵ 换行</span></span>}
      </div>
    </>}
    {options && <PhoneSheet title={consenting ? words.askAI : options === 'discard' ? words.askDiscard : options === 'targets' ? words.placeEntry : words.captureOptions}
      onClose={() => setOptions(null)} footer={consenting ? <>
        <button className="mt-secondary" onClick={() => {
          if (options === 'consent') { choose('local'); parse(false) }
          setOptions(null)
        }}>{options === 'consent' ? words.useLocal : words.cancel}</button>
        <button className="mt-primary" disabled={!canAI} onClick={() => {
          choose('ai')
          if (options === 'consent') parse(true)
          setOptions(null)
        }}>{options === 'consent' ? words.connectAI : words.enableAI}</button>
      </> : options === 'discard' ? <>
        <button className="mt-secondary" onClick={() => setOptions(null)}>保留</button>
        <button className="mt-primary" onClick={() => { discard(); setOptions(null); enter() }}>{words.discard}</button>
      </> : null}>
      {options === 'targets' ? <TargetList targets={targets} select={item => {
        pick(text, item.patch); setOptions(null); enter()
      }} /> : options === 'discard' ? <p className="mt-note">{words.discardHint}</p> : <>
        <p className="mt-note">{privacy}</p>
        {consenting ? <p className="mt-note">{words.consentHint}</p> : <>
          <div className="mt-options">
            <button className="mt-option" onClick={() => setOptions('targets')}>
              <Icon name="users" size={17} />{words.placeEntry}<Icon name="chevron-right" size={16} /></button>
            {(useAI || checking) && ready && <button className="mt-option" onClick={() => { setOptions(null); setMinimised(false); parse(false) }}>
              <Icon name="lock" size={17} />{words.onceLocal}</button>}
            {manual && <button className="mt-option" onClick={() => { setOptions(null); manual() }}>
              <Icon name="pencil" size={17} />{words.manualAdd}</button>}
            {!text && <button className="mt-option" onClick={() => { setOptions(null); changeText(example); enter() }}>
              <Icon name="sparkles" size={17} />{words.fillExample}</button>}
            {!!text && <button className="mt-option" onClick={() => setOptions('discard')}><Icon name="trash-2" size={17} />{words.discard}</button>}
          </div>
          <div className="mt-pref">{preferences}</div>
        </>}
      </>}
    </PhoneSheet>}
    {preview && !minimised && <PhoneSheet key={editing?.index ?? 'review'}
      title={<><Orb />{editing ? words.editTask : words.confirmPlan}</>} label={editing ? words.editTask : words.confirmPlan}
      testId="meteor-capture" onClose={back} onEscape={back} dismissable={!busy} footer={actions}>
      {editing ? <div className="mt-edit">{editor(editing.task, editing.index,
        patch => setEditing({ ...editing, task: { ...editing.task, ...patch } }),
        () => { revise(tasks.filter((_, i) => i !== editing.index)); setEditing(null); if (tasks.length === 1) enter() })}</div> :
        <>
          <div className="mt-inputzone">
            <div className="mt-annotated" tabIndex={-1} data-autofocus="">{text.split(timing).map((s, i) => i % 2 ?
              <mark key={i} className={s.startsWith('提前') ? 'mt-urgent' : ''}>{s}</mark> : s)}</div>
            <div className="mt-inputbase">
              <span role="status">{preview.source === 'ai' ? words.aiComplete : words.localComplete}</span>
              <button className="mt-use-example" disabled={!!busy} onClick={() => { setMinimised(true); setOptions('discard') }}>{words.discard}</button>
            </div>
          </div>
          <div className="mt-draftlabel"><strong>{words.reviewCount(tasks.length)}</strong><small>{words.tapToEdit}{' · ' + words.assign}</small></div>
          {preview.warning && <p role="status" className="mt-note">{preview.warning}</p>}
          {preview.warning && needsConnection && <button className="mt-connect" onClick={() => {
            setMinimised(true)
            navigate(connectionRoute)
          }}>{label}<Icon name="chevron-right" size={14} /></button>}
          <div className="mt-sets">{tasks.map((task, index) =>
            <Draft key={index} task={task} now={now} busy={!!busy} edit={() => setEditing({ index, task })} />)}</div>
          {tasks.some(t => t.shared) && <p className="mt-note">{words.visibleHint}</p>}
          <p className="mt-note">{words.timezoneHint(tasks[0]?.zone)}{hasAlarm && words.alarmHint}</p>
        </>}
      {error && <p className="mt-late" role="alert">{error}</p>}
    </PhoneSheet>}
  </>
}

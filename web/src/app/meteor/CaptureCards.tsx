import * as words from './messages'
import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react'
import { instantToLocalDue } from '../../lib/dates'
import { categoryColor, compactDate, dayIndex, relativeDay, weekNames } from '../../lib/meteorAgenda'
import { captureDue, captureError } from '../../lib/meteorCapture'
import type { Editing } from '../../lib/meteorRequest'
import { relativeFireAt } from '../../lib/reminderTime'
import { useMinuteNow } from '../../lib/timeEntries'
import type { CaptureTask } from '../../meteor/parse'
import { Icon } from '../../ui'
import { Orb, PhoneSheet } from './Elements'

const example = '明天下午三点开题汇报，提前半小时用闹钟提醒我带上电脑。\n明晚七点半去游泳。'
const timing = /(提前\s*[零〇一二两三四五六七八九十百半个\d]+\s*(?:分钟|小时|钟头|天|刻钟|分)|大后天|今天|明天|后天|明晚|今晚|明早|今早|(?:下下|下|本|这)?(?:周|星期)[一二三四五六日天]|(?:凌晨|早上|上午|中午|下午|傍晚|晚上)?[零〇一二两三四五六七八九十\d]{1,3}(?:点(?:半|一刻|三刻|[零一二三四五六七八九十\d]+分?)?|[:：]\d{2}))/g

type Props = {
  docked: boolean
  editing: Editing; setEditing: (value: Editing) => void
  text: string; changeText: (v: string) => void; preferences: ReactNode; privacy: string
  canAI: boolean; ready: boolean; busy: 'parse' | 'save' | null; error: string
  parse: (ai: boolean) => void; save: () => void; close: () => void
  preview: { tasks: CaptureTask[]; source: 'ai' | 'local'; warning?: string } | null
  revise: (tasks: CaptureTask[]) => void
  editor: (task: CaptureTask, i: number, change: (p: Partial<CaptureTask>) => void, remove: () => void) => ReactNode
}

function Draft({ task, edit, now, busy }: { task: CaptureTask; edit: () => void; now: number; busy: boolean }) {
  const due = captureDue(task.due), error = captureError(task)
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

export default function CaptureCards({ docked, text, changeText, preferences, privacy, canAI, ready, busy, error, parse, save,
  close, preview, revise, editor, editing, setEditing }: Props) {
  const now = useMinuteNow(!!preview)
  const rail = useRef<HTMLElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const reviewing = !!preview
  const editIndex = editing?.index
  useEffect(() => {
    const scroller = rail.current?.querySelector('.mt-rail-body')
    if (scroller) scroller.scrollTop = 0
  }, [reviewing, editIndex])
  const tasks = preview?.tasks ?? []
  const back = () => { if (editing) setEditing(null); else if (preview) revise([]); else close() }
  const hasAlarm = tasks.some(t => t.urgent && t.reminderMinutes !== null)
  const confirm = () => {
    if (!editing) return
    revise(tasks.map((t, i) => i === editing.index ? editing.task : t))
    setEditing(null)
  }
  const footer = editing ? <>
    <button className="mt-secondary" onClick={back}>{words.cancel}</button>
    <button className="mt-primary" onClick={confirm} disabled={!!captureError(editing.task)}>{words.applyEdits}</button>
  </> : preview ? <button className="mt-primary" disabled={!!busy || tasks.some(captureError)} onClick={save}>
    {busy === 'save' ? words.adding : words.addCount(tasks.length)}
  </button> : <>
    <button className={canAI ? 'mt-secondary' : 'mt-primary'} title={docked ? words.localKeys : undefined} disabled={!ready} onClick={() => parse(false)}>
      {busy && !canAI ? words.parsing : words.local}</button>
    {canAI && <button className="mt-primary" disabled={!ready} onClick={() => parse(true)}><Icon name="sparkles" size={18} />
      {busy ? words.parsing : words.ai}</button>}
  </>
  const body = <>
    {editing ? <div className="mt-edit">{editor(editing.task, editing.index,
      patch => setEditing({ ...editing, task: { ...editing.task, ...patch } }),
      () => { revise(tasks.filter((_, i) => i !== editing.index)); setEditing(null) })}</div> : <>
      <div className="mt-inputzone">
        {!preview ? <>
          <textarea ref={input} aria-keyshortcuts={docked ? 'Meta+Enter Control+Enter' : undefined}
            data-autofocus={docked ? undefined : true} aria-label={words.prompt} rows={4}
            onKeyDown={e => {
              if (!docked || e.nativeEvent.isComposing || e.key !== 'Enter' || !(e.metaKey || e.ctrlKey)) return
              e.preventDefault()
              parse(false)
            }} value={text} placeholder={words.placeholder}
            disabled={!!busy} onChange={e => changeText(e.target.value)} />
          <div className="mt-inputbase"><button className="mt-use-example" disabled={!!busy || !!text} onClick={() => changeText(example)}>
            <Icon name="sparkles" size={15} />{words.example}</button>
            <span className={text.length > 2000 ? 'mt-late' : ''}>{text.length} / 2000</span></div>
        </> : <>
          <div className="mt-annotated">{text.split(timing).map((s, i) => i % 2 ?
            <mark key={i} className={s.startsWith('提前') ? 'mt-urgent' : ''}>{s}</mark> : s)}</div>
          <div className="mt-inputbase"><button className="mt-use-example" onClick={back} disabled={!!busy}>
            <Icon name="pencil" size={14} />{words.editInput}</button>
            <span role="status">{preview.source === 'ai' ? words.aiComplete : words.localComplete}</span></div>
        </>}
      </div>
      {!preview ? <>
        {docked && !text && <div className="mt-ideas">
          <strong>{words.ideas}</strong>
          {([
            ['alarm-clock', '明天下午三点开组会，提前半小时用闹钟提醒我带上电脑'],
            ['calendar-days', '周五交论文，周六上午九点去游泳'],
            ['bell', '半小时后提醒我取快递'],
          ] as const).map(([icon, words]) => <button key={icon} onClick={() => { changeText(words); input.current?.focus() }}>
            <Icon name={icon} size={16} /><span>{words}</span><Icon name="arrow-up" size={14} /></button>)}
        </div>}
        <div className="mt-pref">{preferences}</div>
        {!docked && <p className="mt-note">{privacy}</p>}
      </> : <>
        <div className="mt-draftlabel"><strong>{words.reviewCount(tasks.length)}</strong><small>{words.tapToEdit}</small></div>
        {preview.warning && <p role="status" className="mt-note">{preview.warning}</p>}
        <div className="mt-sets">{tasks.map((task, index) =>
          <Draft key={index} task={task} now={now} busy={!!busy} edit={() => setEditing({ index, task })} />)}</div>
        <p className="mt-note">{words.timezoneHint}
          {hasAlarm && words.alarmHint}</p>
      </>}
    </>}
    {error && <p className="mt-late" role="alert">{error}</p>}
  </>
  const title = <><Orb />{editing ? words.editTask : words.aiBrand}</>
  if (docked) return <aside className="mt-rail" aria-label={words.capture} data-meteor-rail="" ref={rail}>
    <header className="mt-aihead"><h2>{title}</h2>
      <button className="mt-glass" disabled={!!busy} aria-label={editing ? words.cancelEdit : preview ? words.editInput : words.focusInput}
        onClick={() => { if (editing || preview) back(); else input.current?.focus() }}>
        <Icon name={editing ? 'x' : 'pencil'} size={16} /></button>
    </header>
    <div className="mt-rail-body">{body}</div>
    <div className="mt-rail-foot">
      {!preview && <p className="mt-note">{privacy}</p>}
      <div className="mt-rail-actions">{footer}</div>
    </div>
  </aside>
  return <PhoneSheet title={title} label={editing ? words.editTask : words.capture}
    testId="meteor-capture" onClose={editing ? back : close} onEscape={back} dismissable={!busy && !text} footer={footer}>
    {body}
  </PhoneSheet>
}

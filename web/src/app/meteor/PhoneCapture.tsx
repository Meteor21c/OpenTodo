import { useState, type CSSProperties, type ReactNode } from 'react'
import { instantToLocalDue } from '../../lib/dates'
import { categoryColor, compactDate, dayIndex, relativeDay, weekNames } from '../../lib/meteorAgenda'
import { captureDue, captureError } from '../../lib/meteorCapture'
import { relativeFireAt } from '../../lib/reminderTime'
import { useMinuteNow } from '../../lib/timeEntries'
import type { CaptureTask } from '../../meteor/parse'
import { Icon } from '../../ui'
import { Orb, PhoneSheet } from './Elements'

const example = '明天下午三点开题汇报，提前半小时用闹钟提醒我带上电脑。\n明晚七点半去游泳。'
const timing = /(提前\s*[零〇一二两三四五六七八九十百半个\d]+\s*(?:分钟|小时|钟头|天|刻钟|分)|大后天|今天|明天|后天|明晚|今晚|明早|今早|(?:下下|下|本|这)?(?:周|星期)[一二三四五六日天]|(?:凌晨|早上|上午|中午|下午|傍晚|晚上)?[零〇一二两三四五六七八九十\d]{1,3}(?:点(?:半|一刻|三刻|[零一二三四五六七八九十\d]+分?)?|[:：]\d{2}))/g

type Props = {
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
  const name = due ? relativeDay(due.date, today) + '（周' + weekNames[dayIndex(due.date)] + '）' : '未安排日期'
  const lead = task.reminderMinutes
  const ms = lead === null || error ? null : relativeFireAt(due, -lead)
  const fire = ms !== null ? instantToLocalDue(ms, due?.tz) : null
  return <button className="mt-draft" onClick={edit} style={{ '--category': categoryColor(task.project) } as CSSProperties} disabled={busy}>
    <span className="mt-draft-body">
      <span className="mt-draft-title"><strong>{task.title || '未命名事项'}</strong>
        {!!task.project && <span className="mt-tag">{task.project}</span>}</span>
      <span className="mt-draft-info"><Icon name="calendar-days" size={15} />{name}{due?.time ?? ''}</span>
      {fire && <span className={'mt-draft-info' + (task.urgent ? ' mt-urgent' : '')}>
        <Icon name={task.urgent ? 'alarm-clock' : 'bell'} size={15} />
        {fire.date !== due?.date ? compactDate(fire.date) + ' ' : ''}{fire.time} {task.urgent ? '闹钟' : '通知'}
        {lead ? ' · 提前 ' + lead + ' 分钟' : ' · 到点提醒'}</span>}
      {lead === null && <span className="mt-draft-note"><Icon name="bell" size={14} />不提醒</span>}
      {task.notes && <span className="mt-draft-note"><Icon name="pencil" size={14} />{task.notes}</span>}
      {ms !== null && ms <= now && <span className="mt-late">提醒时间已过，请核对。</span>}
      {error && <span className="mt-late">{error}</span>}
    </span><span className="mt-draft-arrow"><Icon name="chevron-right" size={16} /></span>
  </button>
}

export default function PhoneCapture({ text, changeText, preferences, privacy, canAI, ready, busy, error, parse, save,
  close, preview, revise, editor }: Props) {
  const [editing, setEditing] = useState<{ index: number; task: CaptureTask } | null>(null)
  const now = useMinuteNow(!!preview)
  const tasks = preview?.tasks ?? []
  const back = () => { if (editing) setEditing(null); else if (preview) revise([]); else close() }
  const hasAlarm = tasks.some(t => t.urgent && t.reminderMinutes !== null)
  const confirm = () => {
    if (!editing) return
    revise(tasks.map((t, i) => i === editing.index ? editing.task : t))
    setEditing(null)
  }
  const footer = editing ? <>
    <button className="mt-secondary" onClick={back}>取消</button>
    <button className="mt-primary" onClick={confirm} disabled={!!captureError(editing.task)}>完成修改</button>
  </> : preview ? <button className="mt-primary" disabled={!!busy || tasks.some(captureError)} onClick={save}>
    {busy === 'save' ? '正在添加…' : '确认添加 ' + tasks.length + ' 项'}
  </button> : <>
    <button className={canAI ? 'mt-secondary' : 'mt-primary'} disabled={!ready} onClick={() => parse(false)}>
      {busy && !canAI ? '正在整理…' : '本地整理'}</button>
    {canAI && <button className="mt-primary" disabled={!ready} onClick={() => parse(true)}><Icon name="sparkles" size={18} />
      {busy ? '正在整理…' : 'AI 整理'}</button>}
  </>
  return <PhoneSheet title={<><Orb />{editing ? '编辑事项' : '流星 AI'}</>} label={editing ? '编辑事项' : '智能录入'}
    testId="meteor-capture" onClose={editing ? back : close} onEscape={back} dismissable={!busy && !text} footer={footer}>
    {editing ? <div className="mt-edit">{editor(editing.task, editing.index,
      patch => setEditing({ ...editing, task: { ...editing.task, ...patch } }),
      () => { revise(tasks.filter((_, i) => i !== editing.index)); setEditing(null) })}</div> : <>
      <div className="mt-inputzone">
        {!preview ? <>
          <textarea data-autofocus aria-label="想记录什么？" rows={4} value={text} placeholder="明天下午三点开组会，提前半小时用闹钟提醒我…"
            disabled={!!busy} onChange={e => changeText(e.target.value)} />
          <div className="mt-inputbase"><button className="mt-use-example" disabled={!!busy || !!text} onClick={() => changeText(example)}>
            <Icon name="sparkles" size={15} />试用示例</button>
            <span className={text.length > 2000 ? 'mt-late' : ''}>{text.length} / 2000</span></div>
        </> : <>
          <div className="mt-annotated">{text.split(timing).map((s, i) => i % 2 ?
            <mark key={i} className={s.startsWith('提前') ? 'mt-urgent' : ''}>{s}</mark> : s)}</div>
          <div className="mt-inputbase"><button className="mt-use-example" onClick={back} disabled={!!busy}>
            <Icon name="pencil" size={14} />编辑原文</button>
            <span role="status">{preview.source === 'ai' ? 'AI 已整理' : '已在本机整理'}</span></div>
        </>}
      </div>
      {!preview ? <>
        <div className="mt-pref">{preferences}</div>
        <p className="mt-note">{privacy}</p>
      </> : <>
        <div className="mt-draftlabel"><strong>识别到 {tasks.length} 项安排</strong><small>点按可修改</small></div>
        {preview.warning && <p role="status" className="mt-note">{preview.warning}</p>}
        <div className="mt-sets">{tasks.map((task, index) =>
          <Draft key={index} task={task} now={now} busy={!!busy} edit={() => setEditing({ index, task })} />)}</div>
        <p className="mt-note">具体时间按北京时间解析，全天事项按本地 09:00 计算提醒。
          {hasAlarm && 'iPhone 闹钟需 iOS 26 及以上、授权并提前打开 App 同步。网页仅发普通通知。'}</p>
      </>}
    </>}
    {error && <p className="mt-late" role="alert">{error}</p>}
  </PhoneSheet>
}

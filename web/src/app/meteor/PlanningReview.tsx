import { useMemo, useState } from 'react'
import { formatTime, instantToLocalDue } from '../../lib/dates'
import { compactDate } from '../../lib/meteorAgenda'
import { reviewTimeConflicts, type PlanInterval, type TimeConflict } from '../../lib/meteorIntervals'
import { planLocalDay, planningRange } from '../../lib/meteorPlanning'
import { parseRule } from '../../lib/recurrence'
import { useMinuteNow } from '../../lib/timeEntries'
import type { Task } from '../../lib/types'
import type { CaptureTask } from '../../meteor/parse'
import { Icon } from '../../ui'
import './planningReview.css'

interface Props {
  mode: 'check' | 'plan'
  drafts: readonly CaptureTask[]
  existing: readonly Task[]
  day: string
  zone: string
  text: string
  targetIds?: readonly (string | undefined)[]
  refToTaskId?: ReadonlyMap<string, string>
  onChange?: (index: number, next: CaptureTask) => void
  onPreviewExisting?: (taskId: string, due: string) => void
  canEditExisting?: (task: Task) => boolean
}

type Undo = { index: number; title: string; before: string; after: string; zone?: string }

const copy = {
  title: '时间核对', plan: '建议安排', earliest: '尽早完成', relaxed: '留出缓冲',
  add: '填入草稿', preview: '预览改期', undo: '撤销', previewed: '已填入草稿',
  split: '分段建议，需手动安排', assumed: '未填时长的事项暂按 30 分钟预留',
  clear: '未发现重叠或时间接近的安排', free: '可用空档', empty: '所选时段没有可用空档',
  locked: '保留原有时间', series: '周期草稿从首日起核对 8 周', pending: '暂未排入',
  near: '时间接近，缺少结束时间', estimate: '按预计时长可能重叠', overlap: '时间重叠',
  more: (count: number) => `再看 ${count} 组`, conflict: (count: number) => `${count} 组需留意`,
  rest: (count: number) => `展开其余 ${count} 项`, collapse: '收起',
}

function blockTime(block: { start: number; end?: number }, zone: string) {
  const a = instantToLocalDue(block.start, zone)
  const b = block.end ? instantToLocalDue(block.end, zone) : undefined
  const first = `${compactDate(a.date)} ${formatTime(a.time)}`
  return b ? `${first}–${a.date !== b.date ? compactDate(b.date) + ' ' : ''}${formatTime(b.time)}` : first
}

function eventTitle(slot: PlanInterval) {
  return slot.index === undefined ? slot.title : `第 ${slot.index + 1} 条 · ${slot.title}`
}

function Conflict({ pair, zone }: { pair: TimeConflict; zone: string }) {
  return <div className="mt-local-pair">
    <strong><Icon name="circle-alert" size={14} />{copy[pair.kind]}{pair.count > 1 && ` · 共 ${pair.count} 次`}</strong>
    {[pair.first, pair.second].map((slot, i) => <div key={i}>
      <span>{eventTitle(slot)}</span>
      <small>{blockTime(slot, zone)}{slot.task && slot.end && '（预计）'}</small>
    </div>)}
  </div>
}

function conflictId({ first: a, second: b }: TimeConflict) {
  return `${a.task?.id ?? a.index}/${b.task?.id ?? b.index}`
}

function LocalSchedule(props: Props) {
  const { text, day, drafts, existing, zone, targetIds, refToTaskId, canEditExisting, onChange, onPreviewExisting } = props
  const [relaxed, choose] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [edits, setEdits] = useState<Undo[]>([])
  const now = useMinuteNow(true)
  const plan = useMemo(() => planLocalDay({ text, day, drafts, existing, zone, targetIds, refToTaskId, canEditExisting, now }, relaxed),
    [text, day, drafts, existing, zone, targetIds, refToTaskId, canEditExisting, now, relaxed])
  const activeEdits = edits.filter(row => {
    const draft = drafts[row.index]
    return draft && draft.title === row.title && draft.due === row.after && draft.zone === row.zone && !draft.fixedDate && !draft.recurrence
  })
  function previewTime(index: number, start: number) {
    const draft = drafts[index]
    const due = instantToLocalDue(start, draft.zone || zone)
    const after = [due.date, due.time].join('T')
    setEdits([...activeEdits.filter(e => e.index !== index), { index, title: draft.title, before: draft.due, after, zone: draft.zone }])
    onChange?.(index, { ...draft, due: after })
  }
  function undo(row: Undo) {
    setEdits(activeEdits.filter(e => e !== row))
    onChange?.(row.index, { ...drafts[row.index], due: row.before })
  }
  return <div className="mt-local-schedule">
    <div className="mt-local-head"><Icon name="calendar-clock" /><strong>{copy.plan}</strong>
      <small>{compactDate(plan.from)}{plan.from !== plan.to && `–${compactDate(plan.to)}`}</small>
    </div>
    <div className="mt-local-switch" role="group" aria-label={copy.plan}>
      {[false, true].map(value => <button key={String(value)} type="button" aria-pressed={relaxed === value} onClick={() => choose(value)}>{value ? copy.relaxed : copy.earliest}</button>)}
    </div>
    <div className="mt-local-summary">{formatTime(plan.hours[0])}–{formatTime(plan.hours[1])}{plan.locked > 0 && ` · ${plan.locked} 项${copy.locked}`}
      {plan.assumed && <div>{copy.assumed}</div>}
    </div>
    {activeEdits.map(row => <div key={row.index} className="mt-local-row is-preview">
      <div><strong>{row.title}</strong><small>{copy.previewed} · {compactDate(row.after.slice(0, 10))} {formatTime(row.after.slice(11))}</small></div>
      {onChange && <button type="button" onClick={() => undo(row)}><Icon name="undo-2" size={14} />{copy.undo}</button>}
    </div>)}
    {plan.scheduled.slice(0, expanded ? undefined : 5).map(({ item, blocks, reason }) => {
      const single = blocks.length === 1
      const due = instantToLocalDue(blocks[0].start, zone)
      const task = item.task, index = item.index
      return <div key={item.id} className="mt-local-row">
        <div><strong>{item.title}</strong>
          {blocks.map(block => <span key={block.start} className="mt-local-time">{blockTime(block, zone)}</span>)}
          <small>{reason}{!single && ` · ${copy.split}`}</small>
        </div>
        {single && index !== undefined && onChange && <button type="button" onClick={() => previewTime(index, blocks[0].start)}>{copy.add}</button>}
        {single && task && canEditExisting?.(task) && onPreviewExisting && <button type="button" onClick={() => onPreviewExisting(task.id, [due.date, due.time].join('T'))}>{copy.preview}</button>}
      </div>
    })}
    {plan.held.length > 0 && <div className="mt-local-held">
      <strong>{copy.pending}</strong>
      {plan.held.slice(0, expanded ? undefined : 5).map((item, i) => <div key={i}>{item.title}<small>{item.reason}</small></div>)}
    </div>}
    {(plan.scheduled.length > 5 || plan.held.length > 5) && <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {expanded ? copy.collapse : copy.rest(Math.max(0, plan.scheduled.length - 5) + Math.max(0, plan.held.length - 5))}
    </button>}
    {!plan.scheduled.length && !plan.held.length && <div className="mt-local-free">
      <Icon name="clock" size={14} />{plan.gap ? `${copy.free} · ${blockTime(plan.gap, zone)}` : copy.empty}
    </div>}
  </div>
}

/** A local check remains separate from the semantic decision on each card. */
export function PlanningReview(props: Props) {
  const { drafts, existing, day, zone, text, targetIds, mode } = props
  const { pairs, checked } = useMemo(() => reviewTimeConflicts(drafts, existing, zone, planningRange(day, text), targetIds),
    [drafts, existing, zone, day, text, targetIds])
  const series = drafts.some(d => {
    if (!d.recurrence || d.needsAnswer || !d.due.includes('T')) return false
    const parsed = parseRule(d.recurrence)
    return parsed.ok && !parsed.rule.afterCompletion
  })
  if (mode === 'check' && checked === 0) return null
  return <section className="mt-local-review" aria-label={mode === 'check' ? copy.title : copy.plan}>
    {checked > 0 && <div className="mt-local-check">
      <div className="mt-local-head"><Icon name="clock" /><strong>{copy.title}</strong><small>{pairs.length ? copy.conflict(pairs.length) : copy.clear}</small></div>
      {series && <small>{copy.series}</small>}
      {pairs.slice(0, 2).map(pair => <Conflict key={conflictId(pair)} pair={pair} zone={zone} />)}
      {pairs.length > 2 && <details><summary>{copy.more(pairs.length - 2)}</summary>
        {pairs.slice(2).map(pair => <Conflict key={conflictId(pair)} pair={pair} zone={zone} />)}
      </details>}
    </div>}
    {mode === 'plan' && <LocalSchedule {...props} />}
  </section>
}

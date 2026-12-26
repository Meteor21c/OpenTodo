import type { ScheduleMemory } from '../../lib/meteorMemoryRules'
import { useRef, useState, type ReactNode } from 'react'
import { ExistingMovePreview } from './ExistingMovePreview'
import { visibleForPlanning } from '../../lib/meteorIntervals'
import { planningRange, selectPlanningTasks } from '../../lib/meteorPlanning'
import type { Place, Task } from '../../lib/types'
import { modeNames, questionTitle, sourceSummary, targetDay, type ClarifyAction, type IntakeChoice, type IntakeMode } from '../../meteor/intake'
import type { CaptureTask } from '../../meteor/parse'
import { Icon } from '../../ui'
import { MeteorPhotoStrip, type useMeteorPhotos } from './MeteorPhotoStrip'
import { PlanningReview } from './PlanningReview'
import { PlanningTravel } from './PlanningTravel'
import './intakeReview.css'

export const intakeCopy = {
  pasteText: '粘贴原文', pickExisting: '选择已有日程', continuePlan: '继续规划',
  plan: '综合规划', choose: '整理方式', noSource: '当前范围内没有可选日程。',
  attach: '补图片', paste: '粘贴课表', choose_source: '选择已有课表', text_only: '只按文字录入', reply: '补充说明',
  send: '继续整理', placeholder: '补充课程、时间或其他说明…', input: '补充内容', close: '返回',
  missingImage: '刷新后图片已清除。如需重新识别，请补回原图。', source: '选择要调整的日程',
  lostSource: '原来选择的日程已不可用。请重新选择，或直接补充内容。',
  retry: '重试', manual: '手动录入', local: '用本机试算', near: '时间接近', estimated: '预计重叠',
  required: '等待补充，其他安排可以先保存', check: '核对已有日程', unavailable: '请先连接流星 API 并开启 AI 整理。',
  long: '合并后的输入超过 2000 字，请缩短补充内容。', noShare: '已关闭候选共享。请粘贴你愿意提供的内容。',
  reading: '正在识别表头、节次和课程', checked: '已校验课程与周期', model: '模型默认', cancel: '停止等待',
  restoring: '返回上一版', onlySelected: '仅限所选', scope: '共享范围',
}
export function ModeSelector({ value, onChange, busy }: { value: IntakeChoice; onChange: (v: IntakeChoice) => void; busy: boolean }) {
  return <label className="mt-intake-mode"><span>{modeNames[value]}</span><Icon name="chevron-down" size={13} />
    <select aria-label={intakeCopy.choose} value={value} disabled={busy} onChange={e => onChange(e.target.value as IntakeChoice)}>
      {(Object.keys(modeNames) as IntakeChoice[]).map(k => <option key={k} value={k}>{modeNames[k]}</option>)}
    </select></label>
}

export type Supplement = { text: string; sourceProvided: boolean; sourceTask?: Task; textOnly?: boolean }
export function MaterialQuestion({ text, question, actions, replies, photos, busy, existing, zone, submit, close, enabled, lost, share = true, showPhotos = true,
  source, mode, disclosure, lockedQuick }: {
  source?: 'local' | 'ai'; mode?: IntakeMode; disclosure?: string; lockedQuick?: boolean
  text: string; question: string; actions: ClarifyAction[]; replies?: string[]; photos: ReturnType<typeof useMeteorPhotos>
  busy: boolean; existing: readonly Task[]; zone: string; submit: (v: Supplement) => void; close?: () => void
  enabled: boolean; lost?: boolean; share?: boolean; showPhotos?: boolean
}) {
  const available = actions.filter(a => a !== 'choose_source' || !lockedQuick)
  if (!available.length) available.push('reply')
  const material = available.some(a => a !== 'reply')
  const [entry, setEntry] = useState<ClarifyAction | null>(material ? null : 'reply')
  const [choice, setChoice] = useState('')
  const [extra, setExtra] = useState('')
  const [selected, setSelected] = useState('')
  const [search, setSearch] = useState('')
  const upload = useRef<HTMLInputElement>(null)
  const disabled = busy || photos.preparing || !enabled
  const timetable = /课程|课表|节次/.test(question + text)
  const list = entry === 'choose_source' && share ? existing.filter(t => visibleForPlanning(t) && (!search || t.title.includes(search))) : []
  const sourceTask = list.find(t => t.id === selected)
  const combined = (sentence: string) => [text.trim(), entry === 'choose_source' ? '' : extra.trim(), choice, sentence].filter(Boolean).join('\n')
  const tooLong = combined('').length > 2000
  function respond(sentence: string, textOnly = false) {
    const next = combined(sentence)
    if (!disabled && next.length <= 2000) submit({ text: next, sourceProvided: true, textOnly, sourceTask: textOnly ? undefined : sourceTask })
  }
  return <section className="mt-intake-question" data-testid="meteor-material-question">
    {close && <div className="mt-agent-card-head"><strong>{questionTitle(source ?? 'local')}</strong><button type="button" aria-label={intakeCopy.close} onClick={close}><Icon name="x" size={16} /></button></div>}
    {mode && disclosure && <div className="mt-intake-meta"><b>{modeNames[mode]}</b><span>{disclosure}</span></div>}
    <p role="status">{question}</p>
    {text && <blockquote>{text}</blockquote>}
    {lost && !photos.photos.length && <small>{intakeCopy.missingImage}</small>}
    <input type="file" hidden multiple ref={upload} accept="image/*" aria-label={intakeCopy.attach} onChange={e => {
      const files = [...(e.target.files ?? [])]; e.target.value = ''; void photos.addFiles(files)
    }} />
    {!!replies?.length && <div className="mt-intake-actions mt-intake-replies">{replies.map(reply => <button type="button" key={reply}
      aria-pressed={material ? choice === reply : undefined} disabled={disabled || (!material && combined(reply).length > 2000)}
      onClick={() => material ? setChoice(choice === reply ? '' : reply) : respond(reply)}>{reply}</button>)}</div>}
    {(material || !mode) && <div className="mt-intake-actions mt-intake-materials">{available.map(a => <button type="button" key={a} aria-pressed={a === entry}
      disabled={disabled || (a === 'text_only' && combined(intakeCopy.text_only).length > 2000)}
      onClick={() => {
        if (a === 'text_only') { respond(intakeCopy.text_only, true); return }
        if (a === 'attach') { upload.current?.click(); return }
        setEntry(a)
      }}><Icon name={a === 'attach' ? 'image' : a === 'choose_source' ? 'calendar-days' : a === 'text_only' ? 'arrow-right' : 'pencil'} size={14} />
      {a === 'paste' && !timetable ? intakeCopy.pasteText : a === 'choose_source' && !timetable ? intakeCopy.pickExisting : intakeCopy[a]}</button>)}
    </div>}
    {showPhotos && <MeteorPhotoStrip photos={photos.photos} busy={busy} preparing={photos.preparing} photoError={photos.photoError}
      imagesUnsupported={photos.imagesUnsupported} onRemove={photos.remove} onClearAll={photos.clear} />}
    {entry === 'choose_source' ? share ? <><input type="search" aria-label={intakeCopy.source} placeholder={intakeCopy.source} value={search} onChange={e => setSearch(e.target.value)} />
      <div className="mt-intake-sources">{list.length ? list.map(t => <button type="button" key={t.id} aria-pressed={selected === t.id} onClick={() => setSelected(t.id)}>{sourceSummary(t, zone)}</button>) : <small>{intakeCopy.noSource}</small>}</div></> : <small>{intakeCopy.noShare}</small>
      : entry && <textarea rows={3} aria-label={intakeCopy.input} placeholder={intakeCopy.placeholder} value={extra} onChange={e => setExtra(e.target.value)} />}
    {!enabled && <small>{intakeCopy.unavailable}</small>}
    {tooLong && <small role="alert">{intakeCopy.long}</small>}
    {(!!entry || !!photos.photos.length || !!choice) && <div className="mt-intake-actions"><button type="button" className="is-primary" disabled={disabled || tooLong || (entry === 'choose_source' ? !sourceTask : !extra.trim() && !photos.photos.length && !choice)}
      onClick={() => respond('')}>{intakeCopy.send}<Icon name="arrow-right" size={15} /></button></div>}
  </section>
}

export function ReviewInsights({ isShared, rules, mode, drafts, existing, zone, text, selectedDay, disclosure, effort, places, travel, onChange,
  onPreviewExisting, canEditExisting, targetIds, refToTaskId, children }: {
  isShared?: (task: Task) => boolean; rules?: ScheduleMemory[]; mode?: IntakeMode; drafts: readonly CaptureTask[]; existing: readonly Task[]; zone: string; text: string; selectedDay?: string
  disclosure?: string; effort?: string; places: readonly Place[]; travel: boolean; onChange?: (index: number, next: CaptureTask) => void
  onPreviewExisting?: (id: string, due: string) => void; canEditExisting?: (t: Task) => boolean; targetIds?: readonly (string | undefined)[]
  refToTaskId?: ReadonlyMap<string, string>; children?: ReactNode
}) {
  const day = targetDay(text, selectedDay || drafts[0]?.due.slice(0, 10), zone)
  const { to } = planningRange(day, text)
  const [move, setMove] = useState<{ task: Task; due: string } | null>(null)
  if (!onPreviewExisting && canEditExisting) onPreviewExisting = (id, due) => {
    const task = existing.find(t => t.id === id)
    if (task && canEditExisting(task)) setMove({ task, due })
  }
  return <div className="mt-intake-insights">
    {mode && <div className="mt-intake-meta"><b>{modeNames[mode]}</b>{disclosure && <span>{disclosure}</span>}
      {disclosure && <span>{({ low: '低推理', medium: '中推理', high: '高推理' } as Record<string, string>)[effort || ''] || intakeCopy.model}</span>}</div>}
    {children}
    {(mode === 'check' || mode === 'plan') && <PlanningReview {...{ isShared, rules, mode, drafts, existing, zone, day, text, onChange, canEditExisting, onPreviewExisting, targetIds, refToTaskId }} />}
    {mode === 'plan' && move && existing.some(t => t.id === move.task.id && canEditExisting?.(t)) && <ExistingMovePreview task={move.task} due={move.due} zone={zone} onClose={() => setMove(null)} />}
    {mode === 'plan' && travel && <PlanningTravel rules={rules} drafts={drafts} existing={selectPlanningTasks(existing, day, zone, text)} places={places}
      onChange={onChange} zone={zone} text={text} range={{ from: day, to }} />}
  </div>
}

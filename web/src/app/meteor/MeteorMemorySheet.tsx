import { useId, useLayoutEffect, useRef, useState } from 'react'
import { useEncryption } from '../../lib/e2ee'
import { learningActivity } from '../../lib/meteorActivity'
import { shareCandidatesPref } from '../../lib/meteorCapture'
import { setLearningEnabled, useLearningEnabled } from '../../lib/meteorLearning'
import {
  deleteScheduleMemory, memoryLabel, memoryMarkdown, memoryStatus, saveScheduleMemory,
  useScheduleMemories, type MemoryRule, type ScheduleMemory,
} from '../../lib/meteorMemory'
import { useOnline } from '../../lib/online'
import { Checkbox, Field, Icon, Input, Select, Switch, type IconName } from '../../ui'
import { Orb, PhoneSheet } from './Elements'
import { MeteorMemorySuggestion } from './MeteorMemorySuggestion'
import * as copy from './memoryCopy'
import './meteorMemory.css'

type Kind = MemoryRule['kind']
type Editor = { row?: ScheduleMemory; draft: MemoryRule }
type Undo = { text: string; restore: () => Promise<void> }
const icons: Record<Kind, IconName> = {
  duration: 'timer', hours: 'briefcase', reminder: 'bell', break: 'coffee', buffer: 'map-pin', prefer: 'calendar-clock',
}
const limits = { duration: [5, 720], reminder: [0, 1440], buffer: [0, 180] } as const

function newRule(kind: Kind): MemoryRule {
  const defaults = {
    hours: { start: '09:00', end: '18:00' }, break: { start: '12:00', end: '13:00' },
    duration: { minutes: 30 }, reminder: { minutes: 10 }, buffer: { minutes: 15 }, prefer: { period: 'morning' },
  } as const
  return { kind, activity: '', paused: false, share: false, source: 'manual', ...defaults[kind] }
}

function customKeyword(activity: string) {
  const name = activity.trim()
  return !!name && learningActivity(name) !== name
}

function invalid(rule: MemoryRule) {
  if (/[<>]/.test(rule.activity)) return copy.invalidKeyword
  const { kind, minutes, start, end, from, until } = rule
  if (kind === 'duration' || kind === 'reminder' || kind === 'buffer') {
    const [min, max] = limits[kind]
    if (minutes == null || !Number.isInteger(minutes) || minutes < min || minutes > max) return copy.invalidMinutes(min, max)
  }
  if ((kind === 'hours' || kind === 'break') && (!start || !end || start >= end)) return copy.invalidTimes
  return from && until && from > until ? copy.invalidDates : ''
}

function RuleFields({ draft, onChange, sharing }: {
  draft: MemoryRule; onChange: (next: MemoryRule) => void; sharing: boolean
}) {
  const { kind, weekdays = [] } = draft
  const privateOnly = customKeyword(draft.activity)
  function patch(change: Partial<MemoryRule>) {
    const next = { ...draft, ...change }
    if (customKeyword(next.activity)) next.share = false
    if (next.activity !== draft.activity) next.source = 'manual'
    onChange(next)
  }

  function changeKind(next: Kind) {
    const { from, until, share, paused } = draft
    onChange({
      ...newRule(next), from, until, share, paused, weekdays,
      activity: next === 'duration' || next === 'reminder' || next === 'prefer' ? draft.activity : '',
    })
  }

  function changeDay(day: number) {
    const days = weekdays.includes(day) ? weekdays.filter(d => d !== day) : [...weekdays, day].sort()
    patch({ weekdays: days.length === 7 ? [] : days })
  }

  return <>
    <div className="mt-prefs-card">
      <Field label={copy.kind}>
        <Select value={kind} onChange={e => changeKind(e.target.value as Kind)} data-testid="meteor-memory-kind">
          {Object.entries(copy.kinds).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </Select>
      </Field>
      {(kind === 'duration' || kind === 'reminder' || kind === 'prefer') &&
        <Field label={copy.keyword}>
          <Input value={draft.activity} placeholder={copy.example} maxLength={16} autoComplete="off"
            onChange={e => patch({ activity: e.target.value })} data-testid="meteor-memory-activity" />
        </Field>}
      {(kind === 'duration' || kind === 'reminder' || kind === 'buffer') &&
        <Field label={copy.minutes[kind]}>
          <Input type="number" inputMode="numeric" min={limits[kind][0]} max={limits[kind][1]} step={1}
            value={draft.minutes ?? ''} data-testid="meteor-memory-minutes"
            onChange={e => patch({ minutes: e.target.value === '' ? undefined : Number(e.target.value) })} />
        </Field>}
      {(kind === 'hours' || kind === 'break') && <div className="mt-memory-pair">
        <Field label={copy.start}><Input type="time" value={draft.start ?? ''} onChange={e => patch({ start: e.target.value })} /></Field>
        <Field label={copy.end}><Input type="time" value={draft.end ?? ''} onChange={e => patch({ end: e.target.value })} /></Field>
      </div>}
      {kind === 'prefer' && <Field label={copy.period}>
        <Select value={draft.period} onChange={e => patch({ period: e.target.value as MemoryRule['period'] })}>
          {Object.entries(copy.periods).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </Select>
      </Field>}
    </div>

    <div className="mt-prefs-card">
      <div className="mt-memory-line">
        <strong className="mt-prefs-label">{copy.applies}</strong>
        <div className="mt-memory-shortcuts">
          <button type="button" className="mt-memory-link" aria-pressed={weekdays.join('') === '12345'}
            onClick={() => patch({ weekdays: [1, 2, 3, 4, 5] })}>{copy.workdays}</button>
          <button type="button" className="mt-memory-link" aria-pressed={!weekdays.length}
            onClick={() => patch({ weekdays: [] })}>{copy.daily}</button>
        </div>
      </div>
      <div className="mt-memory-week" role="group" aria-label={copy.applies}>
        {copy.weekdays.map((day, i) => <button type="button" key={day} className="mt-chip"
          aria-pressed={weekdays.includes(i + 1)} aria-label={copy.week(day)} onClick={() => changeDay(i + 1)}>{day}</button>)}
      </div>
      <div className="mt-memory-pair">
        <Field label={copy.from}><Input type="date" value={draft.from ?? ''} onChange={e => patch({ from: e.target.value || undefined })} /></Field>
        <Field label={copy.until}><Input type="date" value={draft.until ?? ''} onChange={e => patch({ until: e.target.value || undefined })} /></Field>
      </div>
    </div>
    <div className="mt-prefs-card">
      <Checkbox label={copy.share} description={privateOnly ? copy.privateKeyword : copy.shareHint}
        disabled={privateOnly || (!sharing && !draft.share)}
        checked={!privateOnly && draft.share} onChange={e => patch({ share: e.target.checked })} />
    </div>
  </>
}

export default function MeteorMemorySheet({ userId, onClose }: { userId: string; onClose: () => void }) {
  const rows = useScheduleMemories()
  const confirmed = rows.filter(row => row.source !== 'blocked')
  const blocked = rows.filter(row => row.source === 'blocked')
  const learning = useLearningEnabled()
  const enc = useEncryption()
  const encrypted = enc.enabled || enc.recordMissing || !!enc.migration || enc.updateRequired
  const lockReason = enc.updateRequired ? copy.upgrade : enc.migration || enc.recordMissing ? copy.unavailable :
    enc.enabled && !enc.unlocked ? copy.locked : ''
  const sharing = !encrypted && shareCandidatesPref(userId)
  const online = useOnline()
  const [editor, setEditor] = useState<Editor>()
  const [undo, setUndo] = useState<Undo>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const formId = useId()
  const root = useRef<HTMLDivElement>(null)
  const title = editor ? editor.row ? copy.edit : copy.add : copy.memoryTitle
  const editingRow = editor?.row
  const problem = editor ? invalid(editor.draft) : ''
  const back = () => { setEditor(undefined); setError('') }

  // Keep the sheet and focus trap mounted; start the editor at its first field even on long lists.
  useLayoutEffect(() => {
    const body = root.current?.closest('[data-overlay-body]')
    if (body) body.scrollTop = 0
    if (title !== copy.memoryTitle) root.current?.querySelector('select')?.focus({ preventScroll: true })
  }, [title])

  async function run(action: () => Promise<void>, message = copy.failed) {
    if (busy || lockReason) return
    setBusy(true)
    setError('')
    try {
      await action()
    } catch {
      setError(message)
    } finally {
      setBusy(false)
    }
  }

  function save(rule: MemoryRule) {
    if (invalid(rule)) return
    void run(async () => {
      await saveScheduleMemory({ ...rule, activity: rule.activity.trim(), share: rule.share && !customKeyword(rule.activity) }, editor?.row?.id)
      setUndo(undefined)
      back()
    })
  }

  function forget(row: ScheduleMemory) {
    void run(async () => {
      const restore = await deleteScheduleMemory(row.id)
      setUndo({ text: row.source === 'blocked' ? copy.restored : copy.deleted, restore })
      back()
    })
  }

  function download() {
    void run(async () => {
      const { saveFile } = await import('../../lib/saveFile')
      const file = new Blob([memoryMarkdown(confirmed)], { type: 'text/markdown;charset=utf-8' })
      if (await saveFile(file, 'agent.md') === 'failed') setError(copy.failedExport)
    }, copy.failedExport)
  }

  const privacy = encrypted ? copy.encrypted : !sharing ? copy.shareDisabled : copy.privacy
  const close = () => { if (!busy) onClose() }
  return <PhoneSheet title={<><Orb />{title}</>} label={title} testId="meteor-memory-sheet"
    onClose={close} dismissable={!busy && !editor} onEscape={editor ? () => { if (!busy) back() } : close}
    footer={!lockReason && <div className="mt-memory-footer">
      {(error || problem) && <p role="alert">{error || problem}</p>}
      {!editor && undo && <div role="status" className="mt-memory-line">
        <span>{undo.text}</span>
        <button type="button" className="mt-memory-link" disabled={busy}
          onClick={() => void run(async () => { await undo.restore(); setUndo(undefined) })}>
          <Icon name="undo-2" size={15} />{copy.undo}
        </button>
      </div>}
      <div className="mt-memory-line">
        <button type="button" className="mt-secondary" disabled={busy} onClick={editor ? back : close}>
          {editor ? copy.cancel : copy.done}
        </button>
        {editor
          ? <button key="save" type="submit" form={formId} className="mt-primary" disabled={busy || !!problem} data-testid="meteor-memory-save">{copy.save}</button>
          : <button key="add" type="button" className="mt-primary" disabled={busy} data-testid="meteor-memory-add"
              onClick={event => { event.preventDefault(); setError(''); setEditor({ draft: newRule('duration') }) }}><Icon name="plus" size={18} />{copy.add}</button>}
      </div>
    </div>}>
    <div ref={root} className="mt-memory mt-prefs-stack">
      {lockReason ? <p className="mt-note" role="status">{lockReason}</p> : editor ?
        <form className="mt-prefs-stack" id={formId} noValidate onSubmit={e => { e.preventDefault(); save(editor.draft) }}>
          <RuleFields draft={editor.draft} sharing={sharing} onChange={draft => setEditor({ ...editor, draft })} />
          {!sharing && <p className="mt-note">{privacy}</p>}
          {editingRow && <div className="mt-memory-line mt-memory-controls">
            <button type="button" className="mt-memory-link" disabled={busy} onClick={() => save({ ...editingRow, paused: !editingRow.paused })}>
              <Icon name={editingRow.paused ? 'play' : 'pause'} size={16} />{editingRow.paused ? copy.resume : copy.pause}
            </button>
            <button type="button" className="mt-memory-link mt-memory-remove" disabled={busy} onClick={() => forget(editingRow)}>
              <Icon name="trash-2" size={16} />{copy.remove}
            </button>
          </div>}
        </form> :
        <>
          <div className="mt-memory-privacy">
            <Icon name="shield-check" size={17} />
            <div><strong>{online ? copy.sync : copy.offline}</strong><p>{privacy}</p></div>
          </div>
          <div className="mt-prefs-card">
            <Switch disabled={encrypted} checked={learning} onChange={setLearningEnabled} label={copy.learn}
              description={encrypted ? copy.learnUnavailable : learning ? copy.learnHint : copy.learnOff} />
          </div>
          <MeteorMemorySuggestion />
          <section className="mt-prefs-card" aria-label={copy.confirmed}>
            <h3 className="mt-prefs-label">{copy.confirmed}</h3>
            {confirmed.length === 0 && <p className="mt-note">{copy.empty}</p>}
            <div>{confirmed.map(row => {
              const state = memoryStatus(row)
              return <button type="button" className="mt-memory-item" key={row.id} disabled={busy}
                onClick={() => { setError(''); setEditor({ row, draft: row }) }}>
                <span className="mt-memory-icon"><Icon name={icons[row.kind]} size={18} /></span>
                <span className="mt-memory-summary">
                  <strong>{memoryLabel(row)}</strong>
                  <span>{copy.rangeLabel(row)}</span>
                  <span>{copy.source[row.source]} · {row.share && sharing && !customKeyword(row.activity) ? copy.allowed : copy.local}</span>
                </span>
                {state !== 'active' && <span className="mt-memory-state">{copy.status[state]}</span>}
                <Icon name="chevron-right" size={16} />
              </button>
            })}</div>
          </section>
          {blocked.length > 0 && <section className="mt-prefs-card" aria-label={copy.block}>
            <h3 className="mt-prefs-label">{copy.block}</h3>
            {blocked.map(row => <div key={row.id} className="mt-memory-line">
              <span>{row.activity} · {copy.kinds[row.kind]}</span>
              <button className="mt-memory-link" type="button" disabled={busy} onClick={() => forget(row)}>{copy.restore}</button>
            </div>)}
          </section>}
          {confirmed.length > 0 && <div className="mt-memory-export">
            <button type="button" className="mt-memory-link" disabled={busy} onClick={download}>
              <Icon name="download" size={16} />{copy.exportFile}
            </button>
            <p className="mt-note">{copy.exportNote}</p>
          </div>}
        </>}
    </div>
  </PhoneSheet>
}

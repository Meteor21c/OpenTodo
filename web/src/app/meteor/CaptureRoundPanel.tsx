// Multi-round AI refinement panel, round comparison bar, and duplicate batch
// controls inside Meteor Capture review (meteor-capture-multiround-and-polish).
import { useEffect, useState } from 'react'
import type { PreparedPhoto } from '../../lib/assistantImages'
import { composing } from '../../lib/composeKey'
import type { ReviewedDraft } from '../../lib/meteorMatch'
import type { CaptureResult, CaptureTask } from '../../meteor/parse'
import { questionTitle } from '../../meteor/intake'
import { Icon } from '../../ui'
import * as words from './messages'
import * as smart from './smartMessages'

export const MAX_CAPTURE_ROUNDS = 8

export interface CaptureRound extends CaptureResult {
  round: number
  instruction?: string
  summary?: string
  followUp?: string
  quickReplies?: string[]
  source: 'ai' | 'local'
  warning?: string
  tasks: CaptureTask[]
  reviewed: ReviewedDraft[]
}

const timing = /(提前\s*[零〇一二两三四五六七八九十百半个\d]+\s*(?:分钟|小时|钟头|天|刻钟|分)|大后天|今天|明天|后天|明晚|今晚|明早|今早|(?:下下|下|本|这)?(?:周|星期)[一二三四五六日天]|(?:凌晨|早上|上午|中午|下午|傍晚|晚上)?[零〇一二两三四五六七八九十\d]{1,3}(?:点(?:半|一刻|三刻|[零一二两三四五六七八九十\d]+分?)?|[:：]\d{2}))/g

export function summarizeRoundDiff(prev: readonly CaptureTask[] | undefined, cur: readonly CaptureTask[]): string {
  if (!prev) return ''
  const prevKeys = new Map<string, string>()
  for (const t of prev) {
    const key = `${t.title}|${t.due}`
    prevKeys.set(key, `${t.recurrence ?? ''}|${t.reminderMinutes ?? ''}|${t.notes}|${t.project}`)
  }
  const curKeys = new Map<string, string>()
  for (const t of cur) {
    const key = `${t.title}|${t.due}`
    curKeys.set(key, `${t.recurrence ?? ''}|${t.reminderMinutes ?? ''}|${t.notes}|${t.project}`)
  }
  let added = 0
  let modified = 0
  for (const [k, sig] of curKeys) {
    if (!prevKeys.has(k)) added++
    else if (prevKeys.get(k) !== sig) modified++
  }
  let removed = 0
  for (const k of prevKeys.keys()) {
    if (!curKeys.has(k)) removed++
  }
  const parts: string[] = []
  if (modified > 0) parts.push(`改 ${modified} 项`)
  if (added > 0) parts.push(`增 ${added} 项`)
  if (removed > 0) parts.push(`删 ${removed} 项`)
  return parts.length ? parts.join(' · ') : '与上一轮内容一致'
}

export function CaptureRefineTop({
  text,
  photos,
  source,
  activeRound,
  roundsCount,
  canRefine,
  refining,
  busy,
  refineError,
  onRefine,
  onStopRefine,
  onDiscard,
}: {
  text: string
  photos: readonly PreparedPhoto[]
  source: 'ai' | 'local'
  activeRound: CaptureRound
  roundsCount: number
  canRefine: boolean
  refining: boolean
  busy: boolean
  refineError: string
  onRefine: (instruction: string) => void
  onStopRefine: () => void
  onDiscard: () => void
}) {
  const [draft, setDraft] = useState('')
  useEffect(() => { setDraft('') }, [activeRound.round])
  const status = <span role="status">{source === 'ai' ? words.aiComplete : words.localComplete}</span>
  const photoBadge = photos.length > 0 ? smart.attachedPhotosCount(photos.length) : ''
  const atLimit = roundsCount >= MAX_CAPTURE_ROUNDS

  function submit(value = draft) {
    const clean = value.trim()
    if (!clean || busy || refining || atLimit) return
    setDraft(clean)
    onRefine(clean)
  }

  return (
    <div className="mt-refine-shell" data-testid="meteor-refine-panel">
      <details className="mt-review-disclosure mt-review-source">
        <summary tabIndex={0} data-autofocus="">
          <Icon name="chevron-right" size={15} className="mt-review-chevron" />
          <span>{smart.reviewSourceLabel}{photoBadge ? ' · ' + photoBadge : ''}</span>
          {status}
        </summary>
        {text.trim() && (
          <div className="mt-annotated">{text.split(timing).map((s, i) => i % 2 ?
            <mark key={i} className={s.startsWith('提前') ? 'mt-urgent' : ''}>{s}</mark> : s)}</div>
        )}
        {photos.length > 0 && (
          <div className="mt-refine-photos" role="list" aria-label={photoBadge}>
            {photos.map((p, idx) => (
              <div key={p.id} className="mt-refine-photo-chip" role="listitem">
                {p.preview
                  ? <img src={p.preview} alt={smart.attachedPhotoAlt(idx + 1)} />
                  : <Icon name="image" size={14} />}
              </div>
            ))}
          </div>
        )}
        <button type="button" className="mt-use-example" disabled={busy || refining} onClick={onDiscard}>{words.discard}</button>
      </details>

      {activeRound.followUp && (
        <div className="mt-refine-followup" role="status" data-testid="meteor-refine-followup">
          <div className="mt-refine-followup-head">
            <Icon name="sparkles" size={14} />
            <span><strong>{questionTitle(activeRound.source)}</strong> · {activeRound.followUp}</span>
          </div>
          {!!activeRound.quickReplies?.length && canRefine && !atLimit && (
            <div className="mt-refine-quick-list">
              {activeRound.quickReplies.map((reply) => (
                <button
                  key={reply}
                  type="button"
                  className="mt-refine-quick-item"
                  disabled={busy || refining}
                  onClick={() => submit(reply)}
                >
                  <span>{reply}</span>
                  <Icon name="chevron-right" size={14} />
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {canRefine && (
        <div className="mt-refine-compose" data-busy={refining || undefined}>
          <input
            type="text"
            className="mt-refine-input"
            data-testid="meteor-refine-input"
            value={draft}
            disabled={busy || refining || atLimit}
            maxLength={1000}
            aria-label={smart.refineInputAria}
            placeholder={atLimit ? smart.refineLimitHint(MAX_CAPTURE_ROUNDS) : activeRound.followUp ? smart.refineReplyPlaceholder : smart.refinePlaceholder}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (composing(e)) return
              if (e.key === 'Enter') {
                e.preventDefault()
                submit()
              }
            }}
          />
          {refining ? (
            <button
              type="button"
              className="mt-refine-send is-stop"
              aria-label={smart.refineStopAria}
              onClick={onStopRefine}
            >
              <Icon name="x" size={15} />
            </button>
          ) : (
            <button
              type="button"
              className="mt-refine-send"
              data-testid="meteor-refine-send"
              aria-label={smart.refineSendAria}
              disabled={!draft.trim() || busy || atLimit}
              onClick={() => submit()}
            >
              <Icon name="arrow-up" size={15} />
            </button>
          )}
        </div>
      )}

      {refining && (
        <p className="mt-refine-status" role="status">
          <Icon name="sparkles" size={13} />
          <span>{smart.refiningStatus(roundsCount + 1)}</span>
        </p>
      )}
      {refineError && (
        <p className="mt-late mt-refine-err" role="alert">{refineError}</p>
      )}
    </div>
  )
}

export function RoundSelectorBar({
  rounds,
  activeIndex,
  busy,
  onSelect,
}: {
  rounds: readonly CaptureRound[]
  activeIndex: number
  busy: boolean
  onSelect: (index: number) => void
}) {
  if (rounds.length < 2) return null
  const active = rounds[activeIndex] ?? rounds[0]
  const prev = activeIndex > 0 ? rounds[activeIndex - 1] : undefined
  const detail = active.summary || (prev ? `较第 ${prev.round} 轮：${summarizeRoundDiff(prev.tasks, active.tasks)}` : '首轮识别结果')

  return (
    <div className="mt-rounds-bar" data-testid="meteor-rounds-bar">
      <div className="mt-rounds-tabs" role="tablist" aria-label={smart.roundsTablistAria}>
        {rounds.map((r, idx) => {
          const selected = idx === activeIndex
          return (
            <button
              key={r.round}
              type="button"
              role="tab"
              aria-selected={selected}
              disabled={busy}
              data-testid={`meteor-round-tab-${r.round}`}
              className={'mt-round-tab' + (selected ? ' is-active' : '')}
              onClick={() => onSelect(idx)}
            >
              <strong>{smart.roundLabel(r.round)}</strong>
              <span>{r.tasks.length} 项</span>
              {selected && <em>{smart.roundAdoptedBadge}</em>}
            </button>
          )
        })}
      </div>
      <div className="mt-rounds-meta">
        {active.instruction && <span className="mt-rounds-inst">“{active.instruction}”</span>}
        <span>{detail}</span>
      </div>
    </div>
  )
}

export function DuplicateBatchBar({
  reviewed,
  busy,
  onBatchAction,
}: {
  reviewed: readonly ReviewedDraft[]
  busy: boolean
  onBatchAction: (action: 'create' | 'skip' | 'update') => void
}) {
  const duplicates = reviewed.filter(r => r.relation === 'duplicate')
  if (duplicates.length === 0) return null
  const allCreate = duplicates.every(r => r.action === 'create')
  const allSkip = duplicates.every(r => r.action === 'skip')
  const hasUpdatable = duplicates.some(r => r.matchedSnapshot && !r.matchedSnapshot.readOnly)
  const allUpdate = hasUpdatable && duplicates.filter(r => r.matchedSnapshot && !r.matchedSnapshot.readOnly).every(r => r.action === 'update')

  return (
    <div className="mt-dup-batch" role="region" aria-label={smart.dupBatchAria} data-testid="meteor-dup-batch-bar">
      <div className="mt-dup-batch-head">
        <Icon name="circle-alert" size={14} />
        <span>{smart.dupBatchSummary(duplicates.length)}</span>
      </div>
      <div className="mt-chip-row">
        <button type="button" className="mt-chip" aria-pressed={allCreate} disabled={busy}
          onClick={() => onBatchAction('create')}>
          {smart.dupBatchAllCreate}
        </button>
        <button type="button" className="mt-chip" aria-pressed={allSkip} disabled={busy}
          onClick={() => onBatchAction('skip')}>
          {smart.dupBatchAllSkip}
        </button>
        {hasUpdatable && (
          <button type="button" className="mt-chip" aria-pressed={allUpdate} disabled={busy}
            onClick={() => onBatchAction('update')}>
            {smart.dupBatchAllUpdate}
          </button>
        )}
      </div>
    </div>
  )
}

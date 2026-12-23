import * as words from './messages'
import * as smart from './smartMessages'
import { Suspense, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { PreparedPhoto } from '../../lib/assistantImages'
import { composing } from '../../lib/composeKey'
import { lazy } from '../../lib/lazy'
import { useMembershipMapOrLoading, useProjectsLoaded } from '../../lib/localData'
import { instantToLocalDue } from '../../lib/dates'
import { categoryColor, compactDate, dayIndex, relativeDay, weekNames } from '../../lib/meteorAgenda'
import { captureDue, captureError, resolveCaptureReminder, type CaptureWriteScope } from '../../lib/meteorCapture'
import type { InferredLocationContext } from '../../lib/meteorLocations'
import type { MatchSnapshot, ReviewedDraft } from '../../lib/meteorMatch'
import { formatRecurrenceChinese } from '../../lib/meteorRecurrence'
import { dismissReminderGuide, needsReminderGuide, reminderScopePref, type ReminderMode } from '../../lib/meteorReminders'
import type { Destination, Editing } from '../../lib/meteorReview'
import { useMinuteNow } from '../../lib/timeEntries'
import type { CaptureTask } from '../../meteor/parse'
import { Icon, Tooltip, TruncatedText } from '../../ui'
import { navigate } from '../router'
import BatchRecurrenceBar from './BatchRecurrenceBar'
import { CaptureConnectionAction } from './CaptureConnectionAction'
import { connectionRoute } from './connection'
import { refreshCaptureAccess, type useCaptureAccess } from './useCaptureAccess'
import DraftLocationBar from './DraftLocationBar'
import DraftReminderBar from './DraftReminderBar'
import { Orb, PhoneSheet } from './Elements'
import { MeteorPhotoStrip } from './MeteorPhotoStrip'
import { r31Copy } from './r31Copy'
import { collabLabels, scopeLabels } from './reminderCopy'
import { ReschedulePreviewList } from './ReschedulePreview'
import { TargetList, useTargetMenu } from './TargetMenu'
import type { Target } from './targets'
import { captureExtraCopy } from './waitlistCopy'
import './meteorReviewPolish.css'

const ReminderGuideModal = lazy(() => import('./ReminderGuideModal'))

const example = '明天下午三点开题汇报，提前半小时用闹钟提醒我带上电脑。\n明晚七点半去游泳。'
const timing = /(提前\s*[零〇一二两三四五六七八九十百半个\d]+\s*(?:分钟|小时|钟头|天|刻钟|分)|大后天|今天|明天|后天|明晚|今晚|明早|今早|(?:下下|下|本|这)?(?:周|星期)[一二三四五六日天]|(?:凌晨|早上|上午|中午|下午|傍晚|晚上)?[零〇一二两三四五六七八九十\d]{1,3}(?:点(?:半|一刻|三刻|[零一二三四五六七八九十\d]+分?)?|[:：]\d{2}))/g
const reviewCopy = {
  source: '录入原文',
  settings: '项目、地点与提醒',
  ruleCount: (count: number) => `${count} 条规则`,
}

type Props = {
  active: boolean
  userId: string
  minimised: boolean; setMinimised: (value: boolean) => void
  canClear: boolean; targets: { projects: Target[]; labels: Target[] }; pick: (rest: string, patch: Destination) => void
  contextText: string; clearContext: () => void; discard: () => void
  sharedProject?: { name: string; memberCount: number }
  scopeNote?: string
  manual?: () => void
  access: ReturnType<typeof useCaptureAccess>
  editing: Editing; setEditing: (value: Editing) => void
  text: string; changeText: (v: string) => void; preferences: ReactNode
  photos?: readonly PreparedPhoto[]
  photoError?: string
  imagesUnsupported?: boolean
  onAddPhotos?: (files: File[]) => void
  onRemovePhoto?: (id: string) => void
  onClearPhotos?: () => void
  ready: boolean; busy: 'parse' | 'save' | null; error: string
  parse: (ai: boolean) => void; save: () => void; close: () => void
  preview: { tasks: CaptureTask[]; source: 'ai' | 'local'; warning?: string } | null
  reviewed: ReviewedDraft[]
  locationContext: InferredLocationContext
  writeScope?: CaptureWriteScope
  placeholderText?: string
  shareCandidates: boolean
  updateReviewed: (index: number, updater: (item: ReviewedDraft) => ReviewedDraft) => void
  selectCandidate: (index: number, candidate: MatchSnapshot, noteMode?: 'append' | 'replace') => void
  revise: (tasks: CaptureTask[]) => void
  editor: (
    task: CaptureTask,
    i: number,
    change: (p: Partial<CaptureTask>) => void,
    remove: () => void,
    onSelectMode: (mode: ReminderMode) => void,
    onOpenGuide: (view: 'guide' | 'tutorial', mode?: ReminderMode) => void,
  ) => ReactNode
}

function formatCandidateTime(dueText: string): string {
  if (!dueText) return words.noTime
  const [date, time = ''] = dueText.split('T')
  return time ? compactDate(date) + ' ' + time : compactDate(date)
}

function DraftRelationActions({
  item,
  busy,
  editableTarget,
  skipped,
  edit,
  onUpdate,
  onSelectCandidate,
}: {
  item: ReviewedDraft
  busy: boolean
  editableTarget: MatchSnapshot | undefined
  skipped: boolean
  edit: () => void
  onUpdate: (updater: (cur: ReviewedDraft) => ReviewedDraft) => void
  onSelectCandidate: (candidate: MatchSnapshot, noteMode?: 'append' | 'replace') => void
}) {
  return (
    <div className="mt-draft-actions">
      {item.relation === 'duplicate' && (
        <div className="mt-chip-row">
          <button type="button" className="mt-chip" aria-pressed={item.action === 'skip'} disabled={busy}
            onClick={() => onUpdate(cur => ({ ...cur, action: 'skip' }))}>
            {smart.actionSkipDuplicate}
          </button>
          {editableTarget && (
            <button type="button" className="mt-chip" aria-pressed={item.action === 'update'} disabled={busy}
              onClick={() => onSelectCandidate(editableTarget)}>
              {smart.actionUseUpdate}
            </button>
          )}
          <button type="button" className="mt-chip" aria-pressed={item.action === 'create'} disabled={busy}
            onClick={() => onUpdate(cur => ({ ...cur, action: 'create' }))}>
            {smart.actionCreateAnyway}
          </button>
        </div>
      )}
      {item.relation === 'update' && (
        <div className="mt-chip-row">
          {editableTarget && (
            <button type="button" className="mt-chip" aria-pressed={item.action === 'update'} disabled={busy}
              onClick={() => onSelectCandidate(editableTarget)}>
              {smart.actionUseUpdate}
            </button>
          )}
          <button type="button" className="mt-chip" aria-pressed={item.action === 'create'} disabled={busy}
            onClick={() => onUpdate(cur => ({ ...cur, action: 'create' }))}>
            {smart.actionCreateNew}
          </button>
          <button type="button" className="mt-chip" aria-pressed={item.action === 'skip'} disabled={busy}
            onClick={() => onUpdate(cur => ({ ...cur, action: 'skip' }))}>
            {smart.actionSkip}
          </button>
        </div>
      )}
      {item.relation === 'related' && (
        <div className="mt-chip-row">
          <button type="button" className="mt-chip" aria-pressed={item.action === 'related'} disabled={busy}
            onClick={() => onUpdate(cur => ({ ...cur, action: 'related' }))}>
            {smart.actionRelatedNew}
          </button>
          <button type="button" className="mt-chip" aria-pressed={item.action === 'create'} disabled={busy}
            onClick={() => onUpdate(cur => ({ ...cur, action: 'create' }))}>
            {smart.actionPlainNew}
          </button>
          {editableTarget && (
            <button type="button" className="mt-chip" aria-pressed={item.action === 'update'} disabled={busy}
              onClick={() => onSelectCandidate(editableTarget)}>
              {smart.actionUseUpdate}
            </button>
          )}
        </div>
      )}
      {item.relation === 'conflict' && (
        <div className="mt-chip-row">
          <button type="button" className="mt-chip" disabled={busy} onClick={edit}>
            {smart.actionChangeTime}
          </button>
          <button type="button" className="mt-chip" aria-pressed={item.action === 'create'} disabled={busy}
            onClick={() => onUpdate(cur => ({ ...cur, action: 'create' }))}>
            {smart.actionKeepBoth}
          </button>
          <button type="button" className="mt-chip" aria-pressed={item.action === 'skip'} disabled={busy}
            onClick={() => onUpdate(cur => ({ ...cur, action: 'skip' }))}>
            {smart.actionSkip}
          </button>
        </div>
      )}
      {item.relation === 'ambiguous' && (
        <div className="mt-chip-row">
          <button type="button" className="mt-chip" aria-pressed={item.action === 'create'} disabled={busy}
            onClick={() => onUpdate(cur => ({ ...cur, action: 'create' }))}>
            {smart.actionCreateNew}
          </button>
          <button type="button" className="mt-chip" aria-pressed={item.action === 'skip'} disabled={busy}
            onClick={() => onUpdate(cur => ({ ...cur, action: 'skip' }))}>
            {smart.actionSkip}
          </button>
          <button type="button" className="mt-chip" disabled={busy}
            onClick={() => onUpdate(cur => ({ ...cur, action: 'resolve' }))}>
            {smart.relationLabels.ambiguous}
          </button>
        </div>
      )}
      {skipped && <span className="mt-skip-note">{smart.skippedHint}</span>}
    </div>
  )
}

function Draft({
  item,
  index,
  userId,
  locationContext,
  writeScope,
  edit,
  now,
  busy,
  showInlineError,
  onUpdate,
  onSelectCandidate,
  onPatchTask,
  onSelectMode,
  onOpenGuide,
}: {
  item: ReviewedDraft
  index: number
  userId: string
  locationContext: InferredLocationContext
  writeScope?: CaptureWriteScope
  edit: () => void
  now: number
  busy: boolean
  showInlineError: boolean
  onUpdate: (updater: (cur: ReviewedDraft) => ReviewedDraft) => void
  onSelectCandidate: (candidate: MatchSnapshot, noteMode?: 'append' | 'replace') => void
  onPatchTask: (patch: Partial<CaptureTask>) => void
  onSelectMode: (mode: ReminderMode) => void
  onOpenGuide: (view: 'guide' | 'tutorial', mode?: ReminderMode) => void
}) {
  const { task } = item
  const projects = useProjectsLoaded(), memberships = useMembershipMapOrLoading()
  const project = projects?.find(p => p.id === task.projectId)
  const person = task.projectId && memberships?.get(task.projectId)?.members.find(m => m.userId === task.assigneeId)
  const due = captureDue(task.due, task.zone), error = captureError(task, writeScope)
  const today = instantToLocalDue(now, due?.tz).date
  const name = due ? relativeDay(due.date, today) + '（周' + weekNames[dayIndex(due.date)] + '）' : words.noTime
  const dueTime = due?.time ?? ''
  const resolved = resolveCaptureReminder(task)
  const ms = error ? null : resolved.ms
  const fire = ms !== null ? instantToLocalDue(ms, due?.tz ?? task.zone) : null
  const needsProject = writeScope?.kind === 'collab' && !task.projectId
  const destination = task.projectId || needsProject ? project?.name ?? words.chooseAgain : captureExtraCopy.projectNone
  const needsLocationConfirmation = task.locationState === 'pending' && !!task.locationQuery?.trim()
  const [settingsOpen, setSettingsOpen] = useState(needsProject || needsLocationConfirmation || task.urgent || !!task.collabUrgentPush)
  const scope = scopeLabels[task.reminderScope ?? reminderScopePref(userId)]
  const showExtras = item.relation !== 'new'
  const skipped = item.action === 'skip'
  const editableTarget = item.matchedSnapshot && !item.matchedSnapshot.readOnly ? item.matchedSnapshot : undefined
  const badgeTone =
    item.relation === 'update' ? 'is-ok' :
    item.relation === 'related' ? 'is-blue' :
    item.relation === 'duplicate' || item.relation === 'ambiguous' || item.relation === 'conflict' ? 'is-warn' : ''
  const badgeIcon =
    item.relation === 'update' ? 'merge' :
    item.relation === 'related' ? 'link' :
    item.relation === 'conflict' ? 'clock' : 'circle-alert'

  return (
    <div
      className={'mt-draft-card has-controls' + (skipped ? ' is-skipped' : '') + (showExtras ? ' has-relation' : '')}
      data-relation={item.relation}
      data-action={item.action}
      data-draft-index={index}
      style={{ '--category': categoryColor(task.project) } as CSSProperties}
    >
      {showExtras && (
        <div className="mt-rel-head">
          <span className={'mt-rel-badge ' + badgeTone}>
            <Icon name={badgeIcon} size={13} />
            {smart.relationLabels[item.relation]}
          </span>
          {item.reason && <span className="mt-rel-reason">{item.reason}</span>}
        </div>
      )}

      <button className="mt-draft" onClick={edit} style={{ '--category': categoryColor(task.project) } as CSSProperties} disabled={busy}>
        <span className="mt-draft-body">
          <span className="mt-draft-title"><strong>{task.title || words.untitled}</strong>
            {!!task.project && <span className="mt-tag">{task.project}</span>}
            {task.weekParity === 'odd' && <span className="mt-tag mt-parity-odd">{r31Copy.parityBadge.odd}</span>}
            {task.weekParity === 'even' && <span className="mt-tag mt-parity-even">{r31Copy.parityBadge.even}</span>}
          </span>
          <span className="mt-draft-info"><Icon name="calendar-days" size={15} />{name}{dueTime ? ' ' + dueTime : ''}</span>
          {task.recurrence && (
            <span className="mt-draft-info mt-draft-rec">
              <Icon name="repeat" size={14} />{formatRecurrenceChinese(task.recurrence)}
            </span>
          )}
          {task.deadline && <span className={'mt-draft-info' + (due && due.date > task.deadline ? ' mt-late' : '')}>
            <Icon name="flag" size={15} />{task.deadline} {smart.deadlineSuffix}{due && due.date > task.deadline && ' · ' + words.lateDate}</span>}
          {task.fixedDate && <span className="mt-draft-info"><Icon name="lock" size={14} />{smart.fixedTag}</span>}
          {task.waitingFor && <span className="mt-draft-info"><Icon name="hourglass" size={14} />{smart.waitingTag(task.waitingFor)}</span>}
          <span className="mt-draft-info"><Icon name={task.shared || needsProject ? 'users' : 'folder'} size={15} />
            {task.shared && smart.sharedPrefix}{destination}
            {task.assigneeId ? ' · ' + (person ? person.name || person.email : smart.memberChanged) : task.shared ? ' · ' + words.unclaimed : ''}
          </span>
          {task.recurrence && task.reminderMinutes !== null ? (
            <span className={'mt-draft-info' + (task.urgent ? ' mt-urgent' : '')}>
              <Icon name={task.urgent ? 'alarm-clock' : 'bell'} size={15} />
              每次 {r31Copy.relativeLeadShort(task.reminderMinutes)} · {task.urgent ? smart.alarmShort : smart.notifyShort} · {scope}
            </span>
          ) : fire ? <span className={'mt-draft-info' + (task.urgent ? ' mt-urgent' : '')}>
            <Icon name={task.urgent ? 'alarm-clock' : 'bell'} size={15} />
            {fire.date !== due?.date ? compactDate(fire.date) + ' ' : ''}{fire.time} {task.urgent ? smart.alarmShort : smart.notifyShort} · {scope}</span> :
            <span className="mt-draft-note"><Icon name="bell" size={14} />{words.noReminder}</span>}
          {task.shared && task.collabUrgentPush && <span className="mt-draft-info mt-urgent">
            <Icon name="users" size={15} />{collabLabels.heading} · {collabLabels.urgent}
          </span>}
          {task.locationState === 'confirmed' && task.resolvedLocation && <span className="mt-draft-info">
            <Icon name="map-pin" size={15} />{task.resolvedLocation.name || task.resolvedLocation.address}
          </span>}
          {task.notes && <span className="mt-draft-note"><Icon name="pencil" size={14} /><span className="truncate">{task.notes}</span></span>}
          {ms !== null && ms <= now && <span className="mt-late">{words.pastReminder}</span>}
          {error && showInlineError && <span className="mt-late">{error}</span>}
        </span><span className="mt-draft-arrow"><Icon name="chevron-right" size={16} /></span>
      </button>

      {item.action === 'update' && item.diffs.length > 0 && (
        <div className="mt-diff-box" data-testid="meteor-diff-box">
          {item.diffs.map(diff => (
            <div key={diff.field} className="mt-diff-row">
              <span className="mt-diff-field">{diff.label}</span>
              <del>{diff.before}</del>
              <Icon name="arrow-right" size={12} />
              <b>{diff.after}</b>
            </div>
          ))}
          {item.matchedSnapshot && item.matchedSnapshot.description && (
            <div className="mt-chip-row">
              <button
                type="button"
                className="mt-chip"
                aria-pressed={item.noteMode === 'append'}
                disabled={busy}
                onClick={() => onSelectCandidate(item.matchedSnapshot!, 'append')}
              >
                {smart.noteAppend}
              </button>
              <button
                type="button"
                className="mt-chip"
                aria-pressed={item.noteMode === 'replace'}
                disabled={busy}
                onClick={() => onSelectCandidate(item.matchedSnapshot!, 'replace')}
              >
                {smart.noteReplace}
              </button>
            </div>
          )}
        </div>
      )}

      {item.action === 'update' && item.reschedulePreview && item.reschedulePreview.rows.length > 1 && (
        <div className="mt-draft-cascade">
          <ReschedulePreviewList
            compact
            preview={item.reschedulePreview}
            disabled={busy}
            onChange={nextPreview => onUpdate(cur => ({ ...cur, reschedulePreview: nextPreview }))}
          />
        </div>
      )}

      {item.relation === 'ambiguous' && item.action === 'resolve' && (
        <div className="mt-disambig" data-testid="meteor-disambig">
          <div className="mt-disambig-prompt">{smart.ambiguousHint}</div>
          <div className="mt-disambig-list">
            {item.candidates.map(cand => (
              <button
                key={cand.id}
                type="button"
                className="mt-pick-btn"
                disabled={busy}
                onClick={() => onSelectCandidate(cand)}
              >
                <strong>{cand.title}</strong>
                <span>{formatCandidateTime(cand.dueText)}</span>
              </button>
            ))}
          </div>
          <div className="mt-chip-row">
            <button type="button" className="mt-chip" disabled={busy} onClick={() => onUpdate(cur => ({ ...cur, action: 'create' }))}>
              {smart.actionCreateNew}
            </button>
            <button type="button" className="mt-chip" disabled={busy} onClick={() => onUpdate(cur => ({ ...cur, action: 'skip' }))}>
              {smart.actionSkip}
            </button>
          </div>
        </div>
      )}

      {showExtras && item.action !== 'resolve' && (
        <DraftRelationActions
          item={item}
          busy={busy}
          editableTarget={editableTarget}
          skipped={skipped}
          edit={edit}
          onUpdate={onUpdate}
          onSelectCandidate={onSelectCandidate}
        />
      )}
      {!skipped && item.action !== 'resolve' && (
        <details className="mt-review-disclosure mt-review-settings" open={settingsOpen}
          onToggle={e => setSettingsOpen(e.currentTarget.open)}>
          <summary tabIndex={0}>
            <Icon name="chevron-right" size={15} className="mt-review-chevron" />
            {reviewCopy.settings}
          </summary>
          <DraftLocationBar
            task={task}
            locationContext={locationContext}
            busy={busy}
            onChange={onPatchTask}
          />
          <DraftReminderBar
            task={task}
            userId={userId}
            writeScope={writeScope}
            now={now}
            busy={busy}
            onChange={onPatchTask}
            onSelectMode={onSelectMode}
            onOpenGuide={onOpenGuide}
          />
        </details>
      )}
    </div>
  )
}

function ReviewBatchOptions({ tasks, busy, revise }: {
  tasks: CaptureTask[]
  busy: boolean
  revise: (tasks: CaptureTask[]) => void
}) {
  const recurring = tasks.filter(t => !!t.recurrence?.trim())
  const controls = <BatchRecurrenceBar tasks={tasks} busy={busy} onRevise={revise} />
  if (recurring.length === 0) return controls
  const odd = recurring.filter(t => t.weekParity === 'odd').length
  const even = recurring.filter(t => t.weekParity === 'even').length
  return (
    <details className="mt-review-disclosure mt-review-batch">
      <summary tabIndex={0}>
        <Icon name="chevron-right" size={15} className="mt-review-chevron" />
        {r31Copy.batchTitle}
        <span>{reviewCopy.ruleCount(recurring.length)}{odd > 0 && ` · ${odd} ${r31Copy.parityBadge.odd}`}{even > 0 && ` · ${even} ${r31Copy.parityBadge.even}`}</span>
      </summary>
      {controls}
    </details>
  )
}

function ReviewSource({ text, source, busy, onDiscard }: {
  text: string
  source: 'ai' | 'local'
  busy: boolean
  onDiscard: () => void
}) {
  const status = <span role="status">{source === 'ai' ? words.aiComplete : words.localComplete}</span>
  const discard = <button className="mt-use-example" disabled={busy} onClick={onDiscard}>{words.discard}</button>
  if (!text.trim()) return <div className="mt-inputbase mt-review-source" tabIndex={-1} data-autofocus="">{status}{discard}</div>
  return <details className="mt-review-disclosure mt-review-source">
    <summary tabIndex={0} data-autofocus="">
      <Icon name="chevron-right" size={15} className="mt-review-chevron" />
      {reviewCopy.source}{status}
    </summary>
    <div className="mt-annotated">{text.split(timing).map((s, i) => i % 2 ?
      <mark key={i} className={s.startsWith('提前') ? 'mt-urgent' : ''}>{s}</mark> : s)}</div>
    {discard}
  </details>
}

function ReviewFooter({ error, children }: { error: string | undefined; children: ReactNode }) {
  return <div className="mt-review-footer">
    {error && <p className="mt-review-error mt-late" role="alert">
      <Icon name="circle-alert" size={17} />{error}
    </p>}
    <div className="mt-review-actions">{children}</div>
  </div>
}

// WebKit needs explicit sizing. Recalculate wrapping on width changes too,
// without moving the reader back to the top of a long draft.
function fitInput(field: HTMLTextAreaElement) {
  const top = field.scrollTop
  field.style.height = 'auto'
  field.style.height = Math.min(field.scrollHeight, 120) + 'px'
  field.scrollTop = field.selectionEnd === field.value.length ? field.scrollHeight : top
}

function CaptureComposeBar({
  inputRef,
  text,
  changeText,
  placeholderText,
  busy,
  ready,
  checking,
  photosCount,
  menu,
  onOpenOptions,
  onAddPhotos,
  onSubmit,
  onClose,
}: {
  inputRef: React.RefObject<HTMLTextAreaElement | null>
  text: string
  changeText: (v: string) => void
  placeholderText?: string
  busy: 'parse' | 'save' | null
  ready: boolean
  checking: boolean
  photosCount: number
  menu: ReturnType<typeof useTargetMenu>
  onOpenOptions: () => void
  onAddPhotos?: (files: File[]) => void
  onSubmit: () => void
  onClose: () => void
}) {
  const fileInput = useRef<HTMLInputElement>(null)
  return (
    <div
      className="mt-compose"
      data-busy={!!busy || undefined}
      onDragOver={(e) => { if (onAddPhotos && e.dataTransfer?.types.includes('Files')) e.preventDefault() }}
      onDrop={(e) => {
        if (!onAddPhotos || busy) return
        const dropped = [...(e.dataTransfer?.files ?? [])].filter((f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|gif|heic|heif)$/i.test(f.name))
        if (dropped.length) { e.preventDefault(); onAddPhotos(dropped) }
      }}
    >
      <Tooltip label={words.captureOptions} side="top">
        <button className="mt-entry-plus" aria-label={words.captureOptions} onClick={onOpenOptions} disabled={!!busy}>
          <Icon name="plus" size={20} /></button>
      </Tooltip>
      {onAddPhotos && (
        <>
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            multiple
            hidden
            data-testid="meteor-capture-photo-input"
            onChange={(e) => {
              const list = [...(e.target.files ?? [])]
              e.target.value = ''
              if (list.length) onAddPhotos(list)
            }}
          />
          <Tooltip label={r31Copy.attachPhotoBtn} side="top">
            <button
              type="button"
              className={'mt-entry-plus' + (photosCount > 0 ? ' is-has-photo' : '')}
              aria-label={r31Copy.attachPhotoBtn}
              data-testid="meteor-capture-photo-btn"
              disabled={!!busy}
              onClick={() => fileInput.current?.click()}
            >
              <Icon name="image" size={18} />
            </button>
          </Tooltip>
        </>
      )}
      <textarea ref={inputRef} data-meteor-input="" aria-label={placeholderText || words.newEntry} rows={1} enterKeyHint="send" {...menu.field}
        placeholder={busy ? words.parsing : (placeholderText || words.newEntry)} value={text} readOnly={!!busy}
        onPaste={(e) => {
          if (!onAddPhotos || busy) return
          const pasted = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'))
          if (pasted.length) { e.preventDefault(); onAddPhotos(pasted) }
        }}
        onKeyDown={e => {
          if (composing(e) || menu.handle(e)) return
          if (e.key !== 'Enter' || e.shiftKey) return
          e.preventDefault()
          onSubmit()
        }} onChange={e => changeText(e.target.value)} />
      {busy === 'parse' ? <button className="mt-cta" aria-label={words.stopParse} onClick={onClose}><Icon name="x" size={19} /></button> :
        <Tooltip label={words.preview} side="top">
          <button className="mt-cta" disabled={!ready || checking} aria-label={words.preview} onClick={onSubmit}>
            <Icon name={text || photosCount > 0 ? 'arrow-up' : 'sparkles'} size={20} /></button>
        </Tooltip>}
    </div>
  )
}

export default function CaptureCards({ active, userId, text, changeText, preferences, photos = [], photoError = '', imagesUnsupported = false, onAddPhotos, onRemovePhoto, onClearPhotos, access, ready, busy, error, parse, save, minimised, setMinimised,
  close, preview, reviewed, locationContext, writeScope, placeholderText, shareCandidates, updateReviewed, selectCandidate, revise, editor, editing, setEditing, manual, discard, contextText, sharedProject, scopeNote, clearContext, canClear, targets, pick }: Props) {
  const { available: canAI, access: state, choice, choose, privacy, label } = access
  const reviewing = !!preview
  const now = useMinuteNow(reviewing)
  const input = useRef<HTMLTextAreaElement>(null)
  const [options, setOptions] = useState<'options' | 'consent' | 'enable' | 'discard' | 'targets' | null>(null)
  const [guideModal, setGuideModal] = useState<{ view: 'guide' | 'tutorial'; mode?: ReminderMode } | null>(null)
  const menu = useTargetMenu(text, targets, pick)
  const tasks = preview?.tasks ?? []
  const useAI = canAI && choice === 'ai'
  const consenting = options === 'consent' || options === 'enable'
  const needsConnection = state === 'connect' || state === 'check'
  const checking = state === 'loading'
  const hasAlarm = tasks.some(t => t.urgent && (t.reminderMinutes !== null || !!t.reminderAt?.trim()))

  function handleSelectReminderMode(mode: ReminderMode) {
    if (needsReminderGuide(userId, mode)) setGuideModal({ view: 'guide', mode })
  }
  function handleOpenGuide(view: 'guide' | 'tutorial', mode?: ReminderMode) {
    setGuideModal({ view, mode })
  }

  const readyItems = reviewed.filter(r => r.action !== 'skip' && r.action !== 'resolve')
  const unresolvedCount = reviewed.filter(r => r.action === 'resolve').length
  const allPureCreates = reviewed.length > 0 && reviewed.every(r => r.action === 'create')
  const readyError = readyItems.map(r => captureError(r.task, writeScope)).find(Boolean)

  const primaryDisabled = !!busy || (readyItems.length === 0 && unresolvedCount > 0) || !!readyError
  const primaryLabel =
    busy === 'save' ? words.adding :
    readyItems.length === 0 && unresolvedCount > 0 ? smart.choosePending :
    readyItems.length === 0 && unresolvedCount === 0 ? smart.keepOriginalsClose :
    unresolvedCount > 0 ? smart.saveReadyCount(readyItems.length) :
    allPureCreates ? words.addCount(readyItems.length) :
    smart.saveCount(readyItems.length)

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
  const editingError = editing ? captureError(editing.task, writeScope) : ''
  const actionError = error || (editing ? editingError : readyError)
  const actions = editing ? <>
    <button className="mt-secondary" onClick={back}>{words.cancel}</button>
    <button className="mt-primary" onClick={confirm} disabled={!!editingError}>{words.applyEdits}</button>
  </> : <>
    <button className="mt-secondary" onClick={() => { revise([]); enter() }} disabled={!!busy}>{words.editInput}</button>
    <button className="mt-primary" disabled={primaryDisabled} onClick={save}>{primaryLabel}</button>
  </>
  return <>
    {preview ? <button className="mt-compose mt-resume" data-meteor-input="" onClick={() => setMinimised(false)}>
      <Icon name="layers" size={19} /><strong>{words.pendingCount(tasks.length)}</strong><span>{text}</span><Icon name="chevron-right" size={18} />
    </button> : <>
      {(sharedProject || contextText) && <div className="mt-context">
        {sharedProject && <>
          <Icon name="users" size={14} />
          <TruncatedText className="mt-context-project" text={smart.sharedPrefix + sharedProject.name} />
          {sharedProject.memberCount > 0 && <span className="mt-context-members">{words.sharedVisibilityCount(sharedProject.memberCount)}</span>}
        </>}
        {contextText && <TruncatedText className={sharedProject ? 'mt-context-extra' : undefined} text={contextText} />}
        {canClear && !busy && <button type="button" onClick={clearContext}
          aria-label={words.clearContext}><Icon name="x" size={14} /></button>}
      </div>}
      <MeteorPhotoStrip
        photos={photos}
        busy={!!busy}
        photoError={photoError}
        imagesUnsupported={imagesUnsupported}
        needAIWarning={photos.length > 0 && !useAI}
        onRemove={(id) => onRemovePhoto?.(id)}
        onClearAll={onClearPhotos}
      />
      {!busy && menu.menu}
      <CaptureComposeBar
        inputRef={input}
        text={text}
        changeText={changeText}
        placeholderText={placeholderText}
        busy={busy}
        ready={ready}
        checking={checking}
        photosCount={photos.length}
        menu={menu}
        onOpenOptions={() => setOptions('options')}
        onAddPhotos={onAddPhotos}
        onSubmit={submit}
        onClose={close}
      />
      <div className="mt-entry-info">
        <div className="mt-entry-mode">
          {!needsConnection && <button className="mt-ai-toggle" role="switch" aria-checked={useAI} aria-label={words.ai}
            disabled={!canAI || !!busy} onClick={toggleAI}>
            <Icon name="sparkles" size={15} />{words.ai}<span className="mt-switch" />
          </button>}
          {busy ? <span role="status">{words.parsing}</span> :
            needsConnection ? <CaptureConnectionAction check={state === 'check'} description={label} /> :
            state === 'error' ? <button className="mt-connect" onClick={refreshCaptureAccess}>{words.retryAccess}</button> :
            !canAI ? <span role="status">{label}</span> :
            !useAI && <span>{choice === 'ask' ? words.chooseMethod : words.local}</span>}
        </div>
        {error ? <span className="mt-late" role="alert">{error}</span> : text.length > 1800 ?
          <span className={text.length > 2000 ? 'mt-late' : ''}>{text.length} / 2000</span> :
          <span className="mt-entry-hint">{words.saveAfter}<span className="mt-hint-key">{smart.hintKeys}</span></span>}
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
        <button className="mt-secondary" onClick={() => setOptions(null)}>{smart.keepDraft}</button>
        <button className="mt-primary" onClick={() => { discard(); setOptions(null); enter() }}>{words.discard}</button>
      </> : null}>
      {options === 'targets' ? <TargetList targets={targets} select={item => {
        pick(text, item.patch); setOptions(null); enter()
      }} /> : options === 'discard' ? <p className="mt-note">{words.discardHint}</p> : <>
        <p className="mt-note">{privacy}</p>
        {canAI && shareCandidates && <p className="mt-note">{smart.shareCandidatesHint}</p>}
        {consenting ? <p className="mt-note">{words.consentHint}</p> : <>
          {scopeNote && <p className="mt-note">{scopeNote}</p>}
          <div className="mt-options">
            {writeScope?.kind !== 'project' && (
              <button className="mt-option" onClick={() => setOptions('targets')}>
                <Icon name="users" size={17} />{words.placeEntry}<Icon name="chevron-right" size={16} /></button>
            )}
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
      testId="meteor-capture" onClose={back} onEscape={back} dismissable={!busy}
      footer={<ReviewFooter error={actionError}>{actions}</ReviewFooter>}>
      {editing ? <div className="mt-edit">{editor(editing.task, editing.index,
        patch => setEditing({ ...editing, task: { ...editing.task, ...patch } }),
        () => { revise(tasks.filter((_, i) => i !== editing.index)); setEditing(null); if (tasks.length === 1) enter() },
        handleSelectReminderMode,
        handleOpenGuide)}</div> :
        <>
          <ReviewSource text={text} source={preview.source} busy={!!busy}
            onDiscard={() => { setMinimised(true); setOptions('discard') }} />
          <div className="mt-draftlabel"><strong>{words.reviewCount(tasks.length)}</strong></div>
          {preview.warning && <p role="status" className="mt-note">{preview.warning}</p>}
          {preview.warning && needsConnection && <button className="mt-connect" onClick={() => {
            setMinimised(true)
            navigate(connectionRoute)
          }}>{label}<Icon name="chevron-right" size={14} /></button>}
          <ReviewBatchOptions tasks={tasks} busy={!!busy} revise={revise} />
          <div className="mt-sets">{reviewed.map((item, index) => (
            <Draft
              key={item.id}
              item={item}
              index={index}
              userId={userId}
              locationContext={locationContext}
              writeScope={writeScope}
              now={now}
              busy={!!busy}
              showInlineError={reviewed.length > 1}
              edit={() => setEditing({ index, task: item.task })}
              onUpdate={updater => updateReviewed(index, updater)}
              onSelectCandidate={(cand, mode) => selectCandidate(index, cand, mode)}
              onPatchTask={patch => revise(tasks.map((t, i) => i === index ? { ...t, ...patch } : t))}
              onSelectMode={handleSelectReminderMode}
              onOpenGuide={handleOpenGuide}
            />
          ))}</div>
          {tasks.some(t => t.shared) && <p className="mt-note">{words.visibleHint}</p>}
          <p className="mt-note">{words.timezoneHint(tasks[0]?.zone)}{hasAlarm && words.alarmHint}</p>
        </>}
    </PhoneSheet>}
    {guideModal && (
      <Suspense fallback={null}>
        <ReminderGuideModal
          initialView={guideModal.view}
          mode={guideModal.mode}
          onClose={(permanently) => {
            if (guideModal.view === 'guide' && guideModal.mode) dismissReminderGuide(userId, guideModal.mode, permanently)
            setGuideModal(null)
          }}
        />
      </Suspense>
    )}
  </>
}

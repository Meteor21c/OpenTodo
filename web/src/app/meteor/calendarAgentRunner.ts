// Global module-level runner for the Calendar Management Agent so navigating
// away from Calendar never cancels an in-flight AI request or wipes its outcome.
import type { PreparedPhoto } from '../../lib/assistantImages'
import { localDueOf } from '../../lib/dates'
import type { CalendarAgentOutcome, CalendarSelectionState } from '../../lib/meteorCalendarAgent'
import { visibleForPlanning } from '../../lib/meteorIntervals'
import { resettable } from '../../lib/moduleState'
import { createStore } from '../../lib/store'
import type { Task } from '../../lib/types'
import { intakeMode, type IntakeChoice, type IntakeMode } from '../../meteor/intake'
import type { JobPollPhase } from '../../meteor/jobClient'
import type { Route } from '../router'
import type { Supplement } from './IntakeReview'

// Store IDs, never image bytes or task bodies. Resolve them against the live
// workspace again before a reply or retry, even if the calendar moved elsewhere.
interface CalendarAgentScope {
  workspace: string
  choice: IntakeChoice
  mode: IntakeMode
  selectedOnly: boolean
  omit: boolean
  share: boolean
  autoLocation: boolean
  selectedIds: string[]
  selectedDays: string[]
  day?: string
  visibleFrom: string
  visibleTo: string
  sourceProvided: boolean
  needsSource?: boolean
  photoIds: string[]
  excludedPhotoIds: string[]
}

export function prepareCalendarSubmission(opts: {
  workspace: string; prior?: CalendarAgentScope; retry: boolean; supplement?: Supplement
  text: string; choice: IntakeChoice; selectedOnly: boolean; omit: boolean; share: boolean
  selectedTasks: readonly Task[]; allTasks: readonly Task[]; selection: CalendarSelectionState
  autoLocation: boolean; photos: readonly PreparedPhoto[]; zone: string
}) {
  const { prior, supplement, selection } = opts
  const source = supplement?.sourceTask
  const allowed = new Set(source ? [source.id] : prior?.selectedIds ?? selection.selectedTaskIds)
  const live = source || prior ? opts.allTasks.filter(t => allowed.has(t.id) && visibleForPlanning(t)) : opts.selectedTasks
  // An incomplete selection must never silently become a smaller batch or
  // permission to search the entire day. Wait for an explicit replacement.
  const choice = prior?.choice ?? opts.choice
  const liveIds = new Set(live.map(t => t.id))
  const needsSource = choice !== 'quick' && ([...allowed].some(id => !liveIds.has(id)) || (!!prior?.needsSource && !supplement))
  const selected = needsSource ? [] : live
  const selectedOnly = opts.selectedOnly || !!prior?.selectedOnly || !!source || needsSource || (allowed.size > 0 && !selected.length)
  const { selectedDays, visibleFrom, visibleTo } = prior ?? selection
  const mode = source && choice === 'auto' ? 'check' : prior?.mode ?? intakeMode(choice, opts.text, !!selected.length || needsSource)
  const photos = opts.photos.filter(p => !needsSource && !supplement?.textOnly && !prior?.excludedPhotoIds.includes(p.id) &&
    (!opts.retry || !!prior?.photoIds.includes(p.id)))
  const scope: CalendarAgentScope = {
    workspace: opts.workspace, choice, mode, selectedOnly,
    share: opts.share && prior?.share !== false, omit: opts.omit || !!prior?.omit,
    autoLocation: opts.autoLocation && prior?.autoLocation !== false,
    selectedIds: selected.map(t => t.id), selectedDays: [...selectedDays], visibleFrom, visibleTo,
    day: prior?.day ?? selectedDays[0] ?? localDueOf(selected[0]?.due, opts.zone)?.date,
    needsSource,
    sourceProvided: !needsSource && !!(supplement?.sourceProvided ?? (prior?.sourceProvided && (!prior.photoIds.length || photos.length > 0))),
    photoIds: photos.map(p => p.id),
    excludedPhotoIds: opts.photos.filter(p => !photos.includes(p)).map(p => p.id),
  }
  const images = photos.length ? photos.map(p => ({ media_type: p.mediaType, data: p.data })) : undefined
  return { scope, selected, images, lostImage: !needsSource && opts.retry && !!prior && photos.length !== prior.photoIds.length }
}

export interface CalendarAgentJobSnapshot {
  id: number
  userId: string
  status: 'running' | 'reconnecting' | 'ready' | 'error'
  jobId?: string
  startedAt: number
  text: string
  hasImages: boolean
  usedAI: boolean
  originRoute: Route
  previous?: CalendarAgentOutcome
  previousScope?: CalendarAgentJobSnapshot['scope']
  previousText?: string
  scope?: CalendarAgentScope
  outcome?: CalendarAgentOutcome
  imagesUnsupported?: boolean
  error?: string
}

const store = createStore<CalendarAgentJobSnapshot | null>('meteorCalendarAgentJob', null)
let activeController: AbortController | null = null
let activeSeq = 0

resettable('meteorCalendarAgentRunner', () => {
  activeController?.abort()
  activeController = null
  activeSeq = 0
  store.set(null)
})

export function useCalendarAgentJob(userId: string): CalendarAgentJobSnapshot | null {
  const job = store.use()
  return job && job.userId === userId ? job : null
}

export function startCalendarAgentJob(opts: {
  userId: string
  text: string
  hasImages: boolean
  usedAI: boolean
  originRoute: Route
  scope?: CalendarAgentJobSnapshot['scope']
  run: (hooks: { signal: AbortSignal; onJobId: (jobId: string) => void; onPhase: (phase: JobPollPhase) => void }) => Promise<CalendarAgentOutcome>
}): boolean {
  const current = store.get()
  if (current && current.userId === opts.userId && (current.status === 'running' || current.status === 'reconnecting')) {
    return false
  }
  activeController?.abort()
  const controller = new AbortController()
  activeController = controller
  const seq = ++activeSeq
  const same = current?.userId === opts.userId && opts.scope?.workspace === current.scope?.workspace ? current : null
  const ready = same?.status === 'ready'
  store.set({
    id: seq,
    scope: opts.scope,
    previous: ready ? same.outcome : same?.previous,
    previousScope: ready ? same.scope : same?.previousScope,
    previousText: ready ? same.text : same?.previousText,
    userId: opts.userId,
    status: 'running',
    startedAt: Date.now(),
    text: opts.text,
    hasImages: opts.hasImages,
    usedAI: opts.usedAI,
    originRoute: opts.originRoute,
  })

  const onJobId = (jobId: string) => {
    if (activeSeq !== seq || controller.signal.aborted) return
    const cur = store.get()
    if (cur && cur.id === seq) store.set({ ...cur, jobId })
  }

  const onPhase = (phase: JobPollPhase) => {
    if (activeSeq !== seq || controller.signal.aborted) return
    const cur = store.get()
    if (cur && cur.id === seq && (cur.status === 'running' || cur.status === 'reconnecting')) {
      store.set({ ...cur, status: phase })
    }
  }

  void opts.run({ signal: controller.signal, onJobId, onPhase }).then(
    (outcome) => {
      if (activeController === controller) activeController = null
      if (activeSeq !== seq || controller.signal.aborted) return
      const cur = store.get()
      if (!cur || cur.id !== seq) return
      if (outcome.mode === 'answer' && (outcome.imagesUnsupported || outcome.failed)) {
        store.set({ ...cur, status: 'error', outcome, imagesUnsupported: outcome.imagesUnsupported, error: outcome.reply })
        return
      }
      store.set({ ...cur, status: 'ready', outcome, error: undefined })
    },
    () => {
      if (activeController === controller) activeController = null
      if (activeSeq !== seq || controller.signal.aborted) return
      const cur = store.get()
      if (!cur || cur.id !== seq) return
      store.set({ ...cur, status: 'error', error: '处理失败，请重试。' })
    },
  )
  return true
}

export function stopCalendarAgentJob(userId: string): void {
  const cur = store.get()
  if (cur && cur.userId !== userId) return
  activeSeq++
  activeController?.abort()
  activeController = null
  if (cur?.previous) store.set({ ...cur, status: 'ready', outcome: cur.previous, previous: undefined, scope: cur.previousScope, text: cur.previousText || '', error: undefined, usedAI: cur.previous.source === 'ai', hasImages: !!cur.previousScope?.photoIds.length })
  else store.set(null)
}

export function setCalendarAgentStoredOutcome(userId: string, outcome: CalendarAgentOutcome | null, originRoute: Route): void {
  const cur = store.get()
  if (cur && cur.userId === userId && (cur.status === 'running' || cur.status === 'reconnecting')) return
  if (!outcome) {
    if (cur && cur.userId === userId) store.set(null)
    return
  }
  const restore = cur?.userId === userId && outcome === cur.previous
  store.set({
    id: ++activeSeq,
    scope: restore ? cur.previousScope : cur?.userId === userId && cur.status === 'ready' ? cur.scope : undefined,
    userId,
    status: 'ready',
    startedAt: Date.now(),
    text: restore ? cur.previousText || '' : cur?.userId === userId && cur.status === 'ready' ? cur.text : '',
    hasImages: restore ? !!cur.previousScope?.photoIds.length : !!cur?.hasImages,
    usedAI: outcome.source === 'ai',
    originRoute,
    outcome,
  })
}

export function dismissCalendarAgentJob(userId: string): void {
  const cur = store.get()
  if (!cur || cur.userId !== userId) return
  if (cur.status === 'running' || cur.status === 'reconnecting') return
  store.set(null)
}

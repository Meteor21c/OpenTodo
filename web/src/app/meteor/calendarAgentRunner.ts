// Global module-level runner for the Calendar Management Agent so navigating
// away from Calendar never cancels an in-flight AI request or wipes its outcome.
import type { CalendarAgentOutcome } from '../../lib/meteorCalendarAgent'
import { resettable } from '../../lib/moduleState'
import { createStore } from '../../lib/store'
import type { JobPollPhase } from '../../meteor/jobClient'
import type { Route } from '../router'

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
  store.set({
    id: seq,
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
      if (outcome.mode === 'answer' && outcome.imagesUnsupported) {
        store.set({ ...cur, status: 'error', outcome, imagesUnsupported: true, error: outcome.reply })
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
  store.set(null)
}

export function setCalendarAgentStoredOutcome(userId: string, outcome: CalendarAgentOutcome | null, originRoute: Route): void {
  const cur = store.get()
  if (cur && cur.userId === userId && (cur.status === 'running' || cur.status === 'reconnecting')) return
  if (!outcome) {
    if (cur && cur.userId === userId) store.set(null)
    return
  }
  store.set({
    id: ++activeSeq,
    userId,
    status: 'ready',
    startedAt: Date.now(),
    text: '',
    hasImages: false,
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

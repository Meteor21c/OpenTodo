// Global module-level runner for Meteor smart capture parsing & multi-round
// refinement so navigating across routes (Today / Calendar / Lists / Collaboration /
// Settings / Task Detail) never aborts an in-flight AI job, and a tab reload or
// iOS WebView resume can pick up an active server job by jobId without re-billing.
import { readJSON, removeItem, writeJSON } from '../../lib/deviceStorage'
import type { ReviewedDraft } from '../../lib/meteorMatch'
import { resettable } from '../../lib/moduleState'
import { createStore } from '../../lib/store'
import type { JobPollPhase } from '../../meteor/jobClient'
import type { CaptureResult, CaptureTask } from '../../meteor/parse'
import type { Route } from '../router'
import type { CaptureRound } from './CaptureRoundPanel'

export interface CaptureJobOutcome {
  result: CaptureResult
  mapped: CaptureTask[] | null
  analyzed: ReviewedDraft[] | null
  warning?: string
  refToTaskId: Map<string, string>
}

export interface CaptureJobSnapshot {
  id: number
  userId: string
  draftKey: string
  scopeKey?: string
  mode: 'parse' | 'refine'
  status: 'running' | 'reconnecting' | 'ready' | 'error'
  jobId?: string
  startedAt: number
  text: string
  intakeChoice?: import('../../meteor/intake').IntakeChoice
  hasImages: boolean
  originRoute: Route
  roundNumber: number
  instruction?: string
  baseRoundIndex?: number
  outcome?: CaptureJobOutcome
  error?: string
  imagesUnsupported?: boolean
  usedAI: boolean
}

interface PersistedJobRecord {
  jobId: string
  draftKey: string
  scopeKey?: string
  mode: 'parse' | 'refine'
  startedAt: number
  text: string
  intakeChoice?: import('../../meteor/intake').IntakeChoice
  hasImages: boolean
  originRoute: Route
  roundNumber: number
  instruction?: string
}

interface RoundsMemoryEntry {
  rounds: CaptureRound[]
  activeRoundIndex: number
  refToTaskId?: Map<string, string>
}

const JOB_STORAGE_PREFIX = 'ot.draft.meteor.job.'
const PERSISTED_JOB_MAX_AGE_MS = 10 * 60_000

const store = createStore<CaptureJobSnapshot | null>('meteorCaptureJob', null)
const roundsMemory = new Map<string, RoundsMemoryEntry>()
let activeController: AbortController | null = null
let activeSeq = 0

resettable('meteorCaptureRunner', () => {
  activeController?.abort()
  activeController = null
  activeSeq = 0
  roundsMemory.clear()
  store.set(null)
})

function jobStorageKey(userId: string): string {
  return JOB_STORAGE_PREFIX + userId
}

export function clearPersistedCaptureJob(userId: string): void {
  removeItem(jobStorageKey(userId), 'session')
}

function writePersistedCaptureJob(userId: string, rec: PersistedJobRecord): void {
  writeJSON(jobStorageKey(userId), rec, 'session')
}

export function readPersistedCaptureJob(userId: string, draftKey: string): PersistedJobRecord | null {
  const raw = readJSON<PersistedJobRecord | null>(
    jobStorageKey(userId),
    null,
    (v) => {
      if (!v || typeof v !== 'object' || Array.isArray(v)) return null
      const r = v as Partial<PersistedJobRecord>
      if (typeof r.jobId !== 'string' || !r.jobId || typeof r.draftKey !== 'string' || typeof r.startedAt !== 'number') return null
      return r as PersistedJobRecord
    },
    'session',
  )
  if (!raw) return null
  if (Date.now() - raw.startedAt > PERSISTED_JOB_MAX_AGE_MS) {
    clearPersistedCaptureJob(userId)
    return null
  }
  if (raw.draftKey !== draftKey) return null
  return raw
}

function roundsKey(userId: string, draftKey: string): string {
  return `${userId}|${draftKey}`
}

export function readCaptureRoundsMemory(userId: string, draftKey: string): RoundsMemoryEntry | null {
  return roundsMemory.get(roundsKey(userId, draftKey)) ?? null
}

export function writeCaptureRoundsMemory(userId: string, draftKey: string, entry: RoundsMemoryEntry): void {
  roundsMemory.set(roundsKey(userId, draftKey), entry)
}

export function clearCaptureRoundsMemory(userId: string, draftKey: string): void {
  roundsMemory.delete(roundsKey(userId, draftKey))
}

export function useCaptureJob(userId: string): CaptureJobSnapshot | null {
  const job = store.use()
  return job && job.userId === userId ? job : null
}

export function startCaptureRunnerJob(opts: {
  userId: string
  draftKey: string
  scopeKey?: string
  mode: 'parse' | 'refine'
  text: string
  intakeChoice?: import('../../meteor/intake').IntakeChoice
  hasImages: boolean
  usedAI: boolean
  encrypted: boolean
  originRoute: Route
  roundNumber: number
  instruction?: string
  baseRoundIndex?: number
  fallbackError: string
  run: (hooks: { signal: AbortSignal; onJobId: (jobId: string) => void; onPhase: (phase: JobPollPhase) => void }) => Promise<CaptureJobOutcome>
}): boolean {
  const current = store.get()
  if (current && current.userId === opts.userId && (current.status === 'running' || current.status === 'reconnecting')) {
    return false
  }
  activeController?.abort()
  const controller = new AbortController()
  activeController = controller
  const seq = ++activeSeq
  const startedAt = Date.now()
  const initial: CaptureJobSnapshot = {
    id: seq,
    userId: opts.userId,
    draftKey: opts.draftKey,
    scopeKey: opts.scopeKey,
    mode: opts.mode,
    status: 'running',
    startedAt,
    text: opts.text,
    intakeChoice: opts.intakeChoice,
    hasImages: opts.hasImages,
    originRoute: opts.originRoute,
    roundNumber: opts.roundNumber,
    instruction: opts.instruction,
    baseRoundIndex: opts.baseRoundIndex,
    usedAI: opts.usedAI,
  }
  store.set(initial)

  const onJobId = (jobId: string) => {
    if (activeSeq !== seq || controller.signal.aborted) return
    const cur = store.get()
    if (cur && cur.id === seq) store.set({ ...cur, jobId })
    if (!opts.encrypted) {
      writePersistedCaptureJob(opts.userId, {
        jobId,
        draftKey: opts.draftKey,
        scopeKey: opts.scopeKey,
        mode: opts.mode,
        startedAt,
        text: opts.text,
        intakeChoice: opts.intakeChoice,
        hasImages: opts.hasImages,
        originRoute: opts.originRoute,
        roundNumber: opts.roundNumber,
        instruction: opts.instruction,
      })
    }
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
      clearPersistedCaptureJob(opts.userId)
      if (activeSeq !== seq || controller.signal.aborted) return
      const cur = store.get()
      if (!cur || cur.id !== seq) return
      if (outcome.result.imagesUnsupported) {
        store.set({ ...cur, status: 'error', outcome, imagesUnsupported: true, error: outcome.result.warning })
        return
      }
      if (!outcome.mapped || !outcome.analyzed) {
        store.set({ ...cur, status: 'error', outcome, error: outcome.result.warning || opts.fallbackError })
        return
      }
      store.set({ ...cur, status: 'ready', outcome, error: undefined })
    },
    () => {
      if (activeController === controller) activeController = null
      clearPersistedCaptureJob(opts.userId)
      if (activeSeq !== seq || controller.signal.aborted) return
      const cur = store.get()
      if (!cur || cur.id !== seq) return
      store.set({ ...cur, status: 'error', error: opts.fallbackError })
    },
  )
  return true
}

export function stopCaptureRunnerJob(userId: string): void {
  const cur = store.get()
  if (cur && cur.userId !== userId) return
  activeSeq++
  activeController?.abort()
  activeController = null
  clearPersistedCaptureJob(userId)
  store.set(null)
}

export function consumeCaptureRunnerJob(userId: string, expectedId: number): CaptureJobSnapshot | null {
  const cur = store.get()
  if (!cur || cur.userId !== userId || cur.id !== expectedId) return null
  if (cur.status !== 'ready' && cur.status !== 'error') return null
  store.set(null)
  return cur
}

export function dismissCaptureRunnerJob(userId: string): void {
  const cur = store.get()
  if (!cur || cur.userId !== userId) return
  if (cur.status === 'running' || cur.status === 'reconnecting') return
  store.set(null)
}

export function clearCaptureRunnerForUser(userId: string): void {
  stopCaptureRunnerJob(userId)
  for (const k of [...roundsMemory.keys()]) {
    if (k.startsWith(userId + '|')) roundsMemory.delete(k)
  }
}

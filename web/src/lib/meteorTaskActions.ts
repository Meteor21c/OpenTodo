// Tiny reactive request store for Meteor global task confirmation dialogs
// (confirm-delete and move-to-waitlist), keeping entry bundle size minimal.
import { createStore } from './store'

export const MOVE_TO_WAITLIST_LABEL = '移回待安排'

export interface DeleteRequest {
  id: string
  title: string
  shared?: boolean
  onConfirm?: () => void
}

export interface WaitlistMoveRequest {
  id: string
  title: string
  currentWaitGroup?: string
}

export type MeteorTaskAction =
  | { kind: 'delete'; task: DeleteRequest }
  | { kind: 'waitlist'; task: WaitlistMoveRequest }
  | null

export const meteorTaskAction = createStore<MeteorTaskAction>('meteorTaskAction', null)

export function requestConfirmDelete(task: DeleteRequest): void {
  meteorTaskAction.set({ kind: 'delete', task })
}

export function requestMoveToWaitlist(task: WaitlistMoveRequest): void {
  meteorTaskAction.set({ kind: 'waitlist', task })
}

export function closeMeteorTaskAction(): void {
  meteorTaskAction.set(null)
}

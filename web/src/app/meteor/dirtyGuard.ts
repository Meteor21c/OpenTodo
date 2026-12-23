// Lightweight in-memory dirty-work registry so ReleaseNotice never silently
// reloads over unsaved task detail drafts, attached photos, open capture
// review sheets, or active save operations (P1-2).
import { resettable } from '../../lib/moduleState'

const dirtySources = new Set<string>()

resettable('meteor:dirtyGuard', () => {
  dirtySources.clear()
})

export function markMeteorWorkDirty(sourceKey: string, dirty: boolean): void {
  if (dirty) dirtySources.add(sourceKey)
  else dirtySources.delete(sourceKey)
}

export function hasDirtyMeteorWork(): boolean {
  return dirtySources.size > 0
}

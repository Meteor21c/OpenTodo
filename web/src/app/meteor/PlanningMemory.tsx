import { planning as copy } from './memoryCopy'
import type { ScheduleMemory } from '../../lib/meteorMemoryRules'
import { memoryLabel, selectHints } from '../../lib/meteorMemoryRules'
import { planningRange } from '../../lib/meteorPlanning'
import { targetDay } from '../../meteor/intake'

export function PlanningMemory({ rules, text, day, zone, omit, onChange, share, busy }: {
  rules: ScheduleMemory[]; text: string; day?: string; zone: string; omit: boolean
  onChange: (omit: boolean) => void; share: boolean; busy: boolean
}) {
  if (!rules.some(r => !r.paused && r.source !== 'blocked')) return null
  const range = planningRange(targetDay(text, day, zone), text)
  const hints = share ? selectHints(rules, text, range.from, range.to) : []
  return <div className="mt-intake-actions" data-testid="meteor-memory-request">
    <small>{omit ? copy.skipped : hints.length ? copy.model + hints.map(memoryLabel).join('、') : copy.private}</small>
    <button type="button" disabled={busy} onClick={() => onChange(!omit)}>{omit ? copy.restore : copy.omit}</button>
  </div>
}

import { useEffect, useState } from 'react'
import { useEncryption } from '../../lib/e2ee'
import { dismissLearningSuggestion, useLearningEnabled, useLearningSuggestions, type LearningSuggestion } from '../../lib/meteorLearning'
import { memoryStatus, saveScheduleMemory, useScheduleMemories } from '../../lib/meteorMemory'
import { Icon } from '../../ui'
import * as copy from './memoryCopy'
import './meteorMemory.css'

// Show only one proposal per visit. Unconfirmed observations never become rules.
export function MeteorMemorySuggestion() {
  const enabled = useLearningEnabled()
  const suggestions = useLearningSuggestions()
  const rows = useScheduleMemories()
  const enc = useEncryption()
  const [result, setResult] = useState<'learned' | 'blocked' | 'once'>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  useEffect(() => {
    if (!result || result === 'once') return
    const timer = setTimeout(() => setResult('once'), 4500)
    return () => clearTimeout(timer)
  }, [result])
  if (!enabled || (enc.enabled && !enc.unlocked) || enc.recordMissing || result === 'once') return null
  if (result) return <p className="mt-note" role="status">{result === 'learned' ? copy.accepted : copy.blocked}</p>
  const suggestion = suggestions.find(s => !rows.some(row => row.kind === s.kind &&
    row.activity === s.activity && memoryStatus(row) !== 'expired'))
  if (!suggestion) return null

  async function decide(s: LearningSuggestion, choice: 'learned' | 'blocked' | 'once') {
    setBusy(true)
    setError(false)
    try {
      if (choice !== 'once') {
        await saveScheduleMemory({
          kind: s.kind, activity: s.activity, minutes: s.minutes,
          paused: false, share: false, source: choice,
        })
      }
      dismissLearningSuggestion(s)
      setResult(choice)
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }

  return <aside className="mt-memory-suggestion" data-testid="meteor-memory-suggestion" aria-label={copy.memoryTitle}>
    <Icon name="sparkles" size={17} />
    <div>
      <p>{copy.proposal(suggestion)}</p>
      {error && <p role="alert">{copy.failed}</p>}
      <div className="mt-chip-row">
        <button type="button" className="mt-chip is-primary" disabled={busy} onClick={() => void decide(suggestion, 'learned')}>{copy.remember}</button>
        <button type="button" className="mt-chip" disabled={busy} onClick={() => void decide(suggestion, 'once')}>{copy.once}</button>
        <button type="button" className="mt-chip" disabled={busy} onClick={() => void decide(suggestion, 'blocked')}>{copy.block}</button>
      </div>
    </div>
  </aside>
}

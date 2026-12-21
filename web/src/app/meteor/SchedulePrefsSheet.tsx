import * as words from './smartMessages'
import { useState } from 'react'
import { useEncryption } from '../../lib/e2ee'
import { shareCandidatesPref, saveShareCandidatesPref } from '../../lib/meteorCapture'
import {
  DEFAULT_METEOR_PREFS,
  useMeteorPrefs,
  writeMeteorPrefs,
  type MeteorSchedulePrefs,
  type WeekendPolicy,
} from '../../lib/meteorPrefs'
import type { Task } from '../../lib/types'
import { Field, Icon, Input, Select, Switch } from '../../ui'
import { showBulkToast } from '../bulk/toastStore'
import { Orb, PhoneSheet } from './Elements'

const WEEKEND_POLICIES: readonly WeekendPolicy[] = ['ask', 'prev', 'keep']
const DEFER_OPTIONS = [2, 3, 4, 5, 6, 7]
const LEAD_OPTIONS = [1, 2, 3, 5, 7, 14]

export function SchedulePrefsSheet({
  userId,
  tasks,
  onClose,
}: {
  userId: string
  tasks?: readonly Task[]
  onClose: () => void
}) {
  const prefs = useMeteorPrefs()
  const enc = useEncryption()
  const encrypted = enc.enabled || enc.recordMissing || !!enc.migration
  const [shareCandidates, setShareCandidates] = useState(() => shareCandidatesPref(userId))
  const [keyword, setKeyword] = useState('')
  const [category, setCategory] = useState('')
  const [busy, setBusy] = useState(false)

  const taskTitleMap = new Map((tasks ?? []).map(t => [t.id, t.title]))

  async function updatePrefs(next: MeteorSchedulePrefs, toast?: string) {
    setBusy(true)
    try {
      await writeMeteorPrefs(next)
      if (toast) showBulkToast(toast, null)
    } finally {
      setBusy(false)
    }
  }

  async function addRule() {
    const k = keyword.trim().slice(0, 32)
    const c = category.trim().slice(0, 48)
    if (!k || !c) return
    await updatePrefs({ ...prefs, categoryRules: { ...prefs.categoryRules, [k]: c } }, words.categoryRemembered(k, c))
    setKeyword('')
    setCategory('')
  }

  async function removeRule(k: string) {
    const nextRules = { ...prefs.categoryRules }
    delete nextRules[k]
    await updatePrefs({ ...prefs, categoryRules: nextRules })
  }

  async function unmuteTask(id: string) {
    const nextMuted = { ...prefs.muted }
    delete nextMuted[id]
    await updatePrefs({ ...prefs, muted: nextMuted })
  }

  const ruleEntries = Object.entries(prefs.categoryRules)
  const mutedEntries = Object.entries(prefs.muted)

  return (
    <PhoneSheet
      title={<><Orb />{words.trackingPrefsTitle}</>}
      label={words.trackingPrefsTitle}
      testId="meteor-prefs-sheet"
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            className="mt-secondary"
            disabled={busy}
            onClick={() => void updatePrefs({ ...DEFAULT_METEOR_PREFS, categoryRules: {}, muted: {} }, words.prefsSaved)}
          >
            {words.prefsReset}
          </button>
          <button type="button" className="mt-primary" onClick={onClose}>{words.close}</button>
        </>
      }
    >
      <div className="mt-prefs-stack">
        <div className="mt-prefs-card">
          <div className="mt-prefs-label">{words.prefsWeekendLabel}</div>
          <div className="mt-chip-row">
            {WEEKEND_POLICIES.map(policy => (
              <button
                key={policy}
                type="button"
                className="mt-chip"
                aria-pressed={prefs.weekendDefault === policy}
                disabled={busy}
                onClick={() => void updatePrefs({ ...prefs, weekendDefault: policy })}
              >
                {words.prefsWeekendOptions[policy]}
              </button>
            ))}
          </div>
          <div className="mt-prefs-grid">
            <Field label={words.prefsDeferThreshold}>
              <Select
                value={prefs.deferThreshold}
                disabled={busy}
                onChange={e => void updatePrefs({ ...prefs, deferThreshold: Number(e.target.value) })}
              >
                {DEFER_OPTIONS.map(n => <option key={n} value={n}>{words.prefsDeferUnit(n)}</option>)}
              </Select>
            </Field>
            <Field label={words.prefsLeadDays}>
              <Select
                value={prefs.deadlineLeadDays}
                disabled={busy}
                onChange={e => void updatePrefs({ ...prefs, deadlineLeadDays: Number(e.target.value) })}
              >
                {LEAD_OPTIONS.map(n => <option key={n} value={n}>{words.prefsLeadUnit(n)}</option>)}
              </Select>
            </Field>
          </div>
        </div>

        <div className="mt-prefs-card">
          <div className="mt-prefs-label">{words.prefsRulesHeading}</div>
          {ruleEntries.length === 0 ? (
            <p className="mt-note">{words.trackingEmptyRules}</p>
          ) : (
            <div className="mt-rule-list">
              {ruleEntries.map(([k, v]) => (
                <div key={k} className="mt-rule-item">
                  <strong>{k}</strong>
                  <Icon name="arrow-right" size={13} />
                  <span className="mt-tag">{v}</span>
                  <button
                    type="button"
                    className="mt-rule-del"
                    aria-label={words.prefsRuleRemove(k)}
                    disabled={busy}
                    onClick={() => void removeRule(k)}
                  >
                    <Icon name="x" size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}
          <div className="mt-rule-form">
            <Field label={words.prefsRuleKeyword} hideLabel className="min-w-0 flex-1">
              <Input
                value={keyword}
                placeholder={words.prefsRuleKeywordPlaceholder}
                maxLength={32}
                disabled={busy}
                onChange={e => setKeyword(e.target.value)}
              />
            </Field>
            <Field label={words.prefsRuleCategory} hideLabel className="min-w-0 flex-1">
              <Input
                value={category}
                placeholder={words.prefsRuleCategoryPlaceholder}
                maxLength={48}
                disabled={busy}
                onChange={e => setCategory(e.target.value)}
              />
            </Field>
            <button
              type="button"
              className="mt-chip"
              disabled={busy || !keyword.trim() || !category.trim()}
              onClick={() => void addRule()}
            >
              {words.prefsRuleAdd}
            </button>
          </div>
        </div>

        {mutedEntries.length > 0 && (
          <div className="mt-prefs-card">
            <div className="mt-prefs-label">{words.prefsMutedHeading}</div>
            <div className="mt-rule-list">
              {mutedEntries.map(([id, m]) => (
                <div key={id} className="mt-rule-item">
                  <strong>{taskTitleMap.get(id) ?? id}</strong>
                  <span className="mt-rule-meta">{words.prefsMutedUntil(m.until)}</span>
                  <button
                    type="button"
                    className="mt-chip"
                    disabled={busy}
                    onClick={() => void unmuteTask(id)}
                  >
                    {words.prefsUnmute}
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="mt-prefs-card">
          <div className="mt-prefs-label">{words.prefsCandidatesSection}</div>
          <Switch
            label={words.shareCandidates}
            checked={!encrypted && shareCandidates}
            disabled={encrypted}
            onChange={next => {
              setShareCandidates(next)
              saveShareCandidatesPref(userId, next)
            }}
          />
          <p className="mt-note">{encrypted ? words.shareCandidatesEncrypted : words.shareCandidatesHint}</p>
        </div>

        <p className="mt-note">{words.prefsSyncHint}</p>
      </div>
    </PhoneSheet>
  )
}

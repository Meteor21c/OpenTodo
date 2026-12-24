import { useEffect, useRef, useState } from 'react'
import { confirmOccurrence, occurrencePlan, readOccurrenceReview, suggestOriginal, type OccurrenceScope } from '../../lib/meteorOccurrence'
import type { Task } from '../../lib/types'
import type { CaptureTask } from '../../meteor/parse'
import { showUndoToast } from '../bulk/toastStore'
import './OccurrenceReview.css'

const copy = {
  title: '调整重复日程', question: (name: string) => `调整「${name}」的哪一次？`, loading: '正在核对原日程…',
  date: '原定日期', scope: '生效范围', once: '仅本次', following: '本次及以后', before: '原时段', after: '新时段', alerts: '原提醒',
  hint: '请选择生效范围。', effect: '仅调整时段，沿用原提醒设置。', saving: '正在保存…',
  confirm: '确认调整', confirmOnce: '确认调整本次', confirmFollowing: '确认调整本次及以后',
  stale: '原日程已变更，或当前无法调整该周期。请重新核对。', changed: '日程、提醒或权限已变化，未保存。请重新核对。',
}

type Props = { existing: Task; draft: CaptureTask; zone: string; onDone: () => void }
type Review = Awaited<ReturnType<typeof readOccurrenceReview>>

export function OccurrenceReview(props: Props) {
  const { existing, draft, zone } = props
  return <ReviewForm key={JSON.stringify([existing.id, existing._clock, draft.due, draft.durationMinutes, draft.zone, zone])} {...props} />
}

function ReviewForm({ existing, draft, zone, onDone }: Props) {
  const [ctx, setCtx] = useState<Review>()
  const [date, setDate] = useState('')
  const [scope, setScope] = useState<OccurrenceScope>()
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const lock = useRef(false)
  const [initial] = useState({ existing, draft, zone })
  useEffect(() => {
    let stale = false
    void readOccurrenceReview(initial.existing, initial.zone).then(review => {
      if (stale) return
      setCtx(review)
      setDate(suggestOriginal(review, initial.draft, initial.zone))
    }).catch(() => { if (!stale) setError(copy.stale) })
    return () => { stale = true }
  }, [initial])
  const plan = ctx && occurrencePlan(ctx, draft, zone, date, scope ?? 'once')
  async function save() {
    if (lock.current || !ctx || !scope || !plan || 'error' in plan) return
    lock.current = true
    setSaving(true)
    try {
      const done = await confirmOccurrence(ctx, draft, zone, date, scope)
      showUndoToast(done.label, done.undoId)
      onDone()
    } catch {
      setError(copy.changed)
      setSaving(false)
    }
  }
  if (error) return <div className="mt-occurrence-review" role="alert">{error}</div>
  return <section aria-label={copy.title} className="mt-occurrence-review">
    <strong>{copy.question(existing.title)}</strong>
    {!ctx ? <span role="status">{copy.loading}</span> : <>
      <label>{copy.date} <input type="date" min={ctx.series.due?.date} disabled={saving} value={date}
        onChange={e => { setDate(e.target.value); setScope(undefined) }} /></label>
      <div role="group" aria-label={copy.scope}>
        <button type="button" disabled={saving} aria-pressed={scope === 'once'} onClick={() => setScope('once')}>{copy.once}</button>
        <button type="button" disabled={saving} aria-pressed={scope === 'following'} onClick={() => setScope('following')}>{copy.following}</button>
      </div>
      {plan && ('error' in plan ? <span role="status">{plan.error}</span> : <>
        <dl><dt>{copy.before}</dt><dd>{plan.before}</dd><dt>{copy.after}</dt><dd>{plan.after}</dd>
          <dt>{copy.alerts}</dt><dd>{plan.reminders.map((text, i) => <div key={i}>{text}</div>)}</dd>
        </dl>
        <small>{scope ? plan.scopeLabel : copy.hint} {copy.effect}</small>
      </>)}
      <button className="mt-occurrence-save" type="button" disabled={saving || !scope || !plan || 'error' in plan} onClick={() => void save()}>
        {saving ? copy.saving : scope === 'following' ? copy.confirmFollowing : scope === 'once' ? copy.confirmOnce : copy.confirm}
      </button>
    </>}
  </section>
}

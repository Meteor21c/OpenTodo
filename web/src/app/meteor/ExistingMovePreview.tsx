import { useEffect, useState } from 'react'
import { formatTime } from '../../lib/dates'
import { applyExistingMove, previewExistingMove, undoExistingMove } from '../../lib/meteorExistingMove'
import { useActiveCalendarRollback, WorkflowTargetChangedError } from '../../lib/meteorCalendarAgent'
import type { Task } from '../../lib/types'
import { Icon } from '../../ui'
import './planningReview.css'

type Props = { task: Task; due: string; zone: string; onClose: () => void }
const copy = {
  loading: '正在核对日程与编辑权限…', title: '改期确认', apply: '确认改期', undo: '撤销改期', done: '已改期',
  undone: '已撤销改期', cancel: '取消', close: '关闭', shared: '共享项目中的成员会看到新时间。',
  stale: '事项或权限已变更，请重新预览。', failed: '无法完成改期，请检查当前日程后重试。',
  expired: '已超出撤销时间或日历有了其他编辑。', working: '正在保存…',
}
const display = (s: string) => s.replace(/\d\d:\d\d$/, time => formatTime(time))

export function ExistingMovePreview(props: Props) {
  return <Move key={`${props.task.id}/${props.due}/${props.zone}`} {...props} />
}

function Move({ task, due, zone, onClose }: Props) {
  const [plan, setPlan] = useState<Awaited<ReturnType<typeof previewExistingMove>>>()
  const [receipt, setReceipt] = useState<Awaited<ReturnType<typeof applyExistingMove>>>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [undone, setUndone] = useState(false)
  const rollback = useActiveCalendarRollback()
  useEffect(() => {
    let active = true
    void previewExistingMove(task, due, zone).then(value => {
      if (active) setPlan(value)
    }, () => { if (active) setError(copy.stale) })
    return () => { active = false }
  }, [task, due, zone])

  async function accept() {
    if (!plan || busy || undone || error) return
    setBusy(true)
    try {
      if (!receipt) setReceipt(await applyExistingMove(plan))
      else if (await undoExistingMove(receipt)) setUndone(true)
      else setError(copy.expired)
    } catch (err) {
      setError(err instanceof WorkflowTargetChangedError ? copy.stale : copy.failed)
    } finally { setBusy(false) }
  }

  const row = plan?.workflow.items[0]
  const expired = receipt && !undone && receipt.id !== rollback?.id
  return <section className="mt-local-review mt-local-move" aria-label={copy.title}>
    <div className="mt-local-head"><Icon name="calendar-clock" />
      <strong role="status">{undone ? copy.undone : receipt ? copy.done : copy.title}</strong>
    </div>
    {row && <div className="mt-local-row"><div><strong>{row.title}</strong>
      <div className="mt-local-head"><span>{display(row.beforeText)}</span><Icon name="arrow-right" size={14} />
        <span className="mt-local-time">{display(row.afterText)}</span></div>
      {plan.shared && <small>{copy.shared}</small>}
    </div></div>}
    {error ? <small role="alert">{error}</small> : expired ? <small>{copy.expired}</small> : !row && <small>{copy.loading}</small>}
    <div className="mt-local-controls">
      <button type="button" disabled={busy} onClick={onClose}>{receipt || error ? copy.close : copy.cancel}</button>
      {row && !undone && !expired && !error && <button type="button" disabled={busy} onClick={() => void accept()}>
        {busy ? copy.working : receipt ? copy.undo : copy.apply}
      </button>}
    </div>
  </section>
}

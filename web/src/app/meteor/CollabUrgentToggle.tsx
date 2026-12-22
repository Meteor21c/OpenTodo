// Lazy-loaded collaborative notification level switch (Ordinary vs Urgent Push)
// for shared-project tasks inside Task detail (meteor-reminders-and-urgent-push).
import { useState } from 'react'
import { useMembershipMap } from '../../lib/localData'
import { createUrgentPush, readUrgentPush } from '../../lib/meteorReminders'
import { mutate } from '../../lib/ops'
import { canEditTask, currentUserId } from '../../lib/sharing'
import type { Task } from '../../lib/types'
import { Icon } from '../../ui'
import { showBulkToast } from '../bulk/toastStore'
import { collabLabels } from './reminderCopy'

export default function CollabUrgentToggle({
  task,
  projectId,
  value,
  onChange,
  readOnly = false,
}: {
  task: Task
  projectId?: string | null
  value?: boolean
  onChange?: (urgent: boolean) => void
  readOnly?: boolean
}) {
  const memberships = useMembershipMap()
  const [busy, setBusy] = useState(false)

  const effectiveProjectId = projectId !== undefined ? projectId : task.project_id
  if (!effectiveProjectId || !memberships.has(effectiveProjectId)) return null
  const editable = !readOnly && canEditTask({ project_id: effectiveProjectId }, memberships)
  const isUrgent = value !== undefined ? value : !!readUrgentPush(task)

  async function setMode(urgent: boolean) {
    if (!editable || busy || urgent === isUrgent) return
    if (onChange) {
      onChange(urgent)
      return
    }
    setBusy(true)
    try {
      const me = await currentUserId()
      if (!me) return
      const nextVal = urgent ? createUrgentPush(me) : ''
      await mutate('task', task.id, { urgent_push: nextVal })
      showBulkToast(urgent ? collabLabels.pushedToast : collabLabels.revertedToast, null)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-3 space-y-1.5 border-t border-soft pt-2.5" data-testid="meteor-collab-urgent-toggle">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-meta font-medium text-default">
          <Icon name="users" size="sm" className="text-muted" />
          {collabLabels.heading}
        </span>
        <div className="inline-flex rounded-control border border-default bg-subtle p-0.5" role="group" aria-label={collabLabels.heading}>
          <button
            type="button"
            disabled={!editable || busy}
            aria-pressed={!isUrgent}
            onClick={() => void setMode(false)}
            className={
              'min-h-7 rounded-control px-2.5 text-meta transition-colors ' +
              (!isUrgent ? 'bg-surface font-medium text-default' : 'text-muted hover:text-default')
            }
          >
            {collabLabels.normal}
          </button>
          <button
            type="button"
            disabled={!editable || busy}
            aria-pressed={isUrgent}
            onClick={() => void setMode(true)}
            className={
              'inline-flex min-h-7 items-center gap-1 rounded-control px-2.5 text-meta transition-colors ' +
              (isUrgent ? 'bg-accent font-medium text-on-accent' : 'text-muted hover:text-default')
            }
          >
            <Icon name="alarm-clock" size={13} />
            {collabLabels.urgent}
          </button>
        </div>
      </div>
      <p className="text-meta text-muted">{isUrgent ? collabLabels.urgentHint : collabLabels.normalHint}</p>
    </div>
  )
}

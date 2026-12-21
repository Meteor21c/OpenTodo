// Lazy-loaded global confirmation dialogs for Meteor confirmed deletion and
// moving scheduled tasks back into Waitlist (meteor-waitlist-trash-ux).
import { useEffect, useState } from 'react'
import { useMeteorPrefs } from '../../lib/meteorPrefs'
import {
  closeMeteorTaskAction,
  meteorTaskAction,
} from '../../lib/meteorTaskActions'
import {
  allWaitCategories,
  DEFAULT_WAIT_GROUP,
  moveTaskToWaitlist,
  resolveWaitGroupId,
} from '../../lib/meteorWaitlist'
import { Button, Dialog, DialogFooter, Icon } from '../../ui'
import { showBulkToast } from '../bulk/toastStore'
import { deleteWithUndo } from '../undoable'
import { actionDialogCopy } from './waitlistCopy'

export default function MeteorActionDialogs() {
  const action = meteorTaskAction.use()
  const prefs = useMeteorPrefs()
  const categories = allWaitCategories(prefs)
  const [group, setGroup] = useState<string>(DEFAULT_WAIT_GROUP)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (action?.kind === 'waitlist') {
      setGroup(resolveWaitGroupId(action.task.currentWaitGroup, prefs))
    }
  }, [action, prefs])

  if (!action) return null

  async function confirmDelete() {
    if (busy || action?.kind !== 'delete') return
    setBusy(true)
    try {
      if (action.task.onConfirm) {
        action.task.onConfirm()
      } else {
        await deleteWithUndo(action.task.id)
      }
      closeMeteorTaskAction()
    } finally {
      setBusy(false)
    }
  }

  async function confirmWaitlist() {
    if (busy || action?.kind !== 'waitlist') return
    setBusy(true)
    try {
      await moveTaskToWaitlist(action.task.id, group)
      showBulkToast(actionDialogCopy.movedWaitToast, null)
      closeMeteorTaskAction()
    } finally {
      setBusy(false)
    }
  }

  if (action.kind === 'delete') {
    return (
      <Dialog
        title={actionDialogCopy.deleteTitle}
        role="alertdialog"
        size="sm"
        testId="meteor-confirm-delete-dialog"
        onClose={() => { if (!busy) closeMeteorTaskAction() }}
      >
        <div className="space-y-3">
          <p className="text-body text-default">{actionDialogCopy.deleteDesc(action.task.title)}</p>
          {action.task.shared && (
            <p className="rounded-control border border-default bg-subtle px-3 py-2 text-meta text-muted">
              {actionDialogCopy.deleteSharedHint}
            </p>
          )}
          <DialogFooter>
            <Button variant="secondary" disabled={busy} onClick={closeMeteorTaskAction}>
              {actionDialogCopy.cancel}
            </Button>
            <Button variant="danger" busy={busy} onClick={() => void confirmDelete()}>
              {actionDialogCopy.deleteConfirm}
            </Button>
          </DialogFooter>
        </div>
      </Dialog>
    )
  }

  return (
    <Dialog
      title={actionDialogCopy.moveWaitTitle}
      size="sm"
      testId="meteor-move-waitlist-dialog"
      onClose={() => { if (!busy) closeMeteorTaskAction() }}
    >
      <div className="space-y-3">
        <p className="text-meta text-muted">{actionDialogCopy.moveWaitDesc(action.task.title)}</p>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={actionDialogCopy.moveWaitTitle}>
          {categories.map((cat) => {
            const active = group === cat.id
            return (
              <button
                key={cat.id}
                type="button"
                role="radio"
                aria-checked={active}
                data-wait-color={cat.color}
                className={'mt-wait-pill' + (active ? ' is-active' : '')}
                onClick={() => setGroup(cat.id)}
              >
                <i className="mt-wait-dot" aria-hidden="true" />
                <span>{cat.name}</span>
                {active && <Icon name="check" size={13} />}
              </button>
            )
          })}
        </div>
        <DialogFooter>
          <Button variant="secondary" disabled={busy} onClick={closeMeteorTaskAction}>
            {actionDialogCopy.cancel}
          </Button>
          <Button variant="primary" busy={busy} onClick={() => void confirmWaitlist()}>
            {actionDialogCopy.moveWaitConfirm}
          </Button>
        </DialogFooter>
      </div>
    </Dialog>
  )
}

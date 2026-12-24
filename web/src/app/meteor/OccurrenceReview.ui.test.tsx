// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { expect, it, vi } from 'vitest'
import { db, useDatabase } from '../../lib/db'
import { createTask, resetDeviceId } from '../../lib/ops'
import { addReminder } from '../../lib/reminders'
import type { CaptureTask } from '../../meteor/parse'
import { click, render, waitFor } from '../../ui/test-utils'
import { bulkToast, hideBulkToast } from '../bulk/toastStore'
import { OccurrenceReview } from './OccurrenceReview'

it('requires an explicit scope, shows reminder effects, and offers one undo only after confirmation', async () => {
  useDatabase('r33-occurrence-ui')
  resetDeviceId()
  const zone = 'Asia/Shanghai'
  const id = await createTask({ title: '物理课', due: { date: '2027-01-04', time: '08:00', tz: zone }, recurrence: 'every monday' })
  await addReminder(id, { kind: 'relative', offset_minutes: -10 })
  const existing = (await db.tasks.get(id))!
  const draft: CaptureTask = { title: '物理课', due: '2027-01-11T10:00', zone, project: '', notes: '', urgent: false, reminderMinutes: null }
  const onDone = vi.fn()
  const { container } = await render(<OccurrenceReview existing={existing} draft={draft} zone={zone} onDone={onDone} />)
  const button = (text: string) => [...container.querySelectorAll('button')].find(b => b.textContent === text)!
  await waitFor(() => !!button('确认调整') || !!container.querySelector('[role=alert]'))
  expect(button('确认调整')?.disabled).toBe(true)
  expect(container.textContent).toContain('07:50 → 2027-01-11 09:50')
  await click(button('本次及以后'))
  expect(container.textContent).toContain('保留此前记录')
  await click(button('仅本次'))
  expect(container.textContent).toContain('其他日期不变')
  expect(await db.tasks.count()).toBe(1)
  await click(button('确认调整本次'))
  await waitFor(() => !!onDone.mock.calls.length || !!container.querySelector('[role=alert]'))
  expect(onDone).toHaveBeenCalledOnce()
  expect(bulkToast()?.undoId).toBeTruthy()
  expect(await db.tasks.count()).toBe(2)
  hideBulkToast()
})

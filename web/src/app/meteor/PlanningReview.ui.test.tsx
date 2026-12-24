// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { click, render } from '../../ui/test-utils'
import type { CaptureTask } from '../../meteor/parse'
import type { Task } from '../../lib/types'
import { PlanningReview } from './PlanningReview'

const day = '2099-05-12'
const common = { zone: 'Asia/Shanghai', day, text: '规划一下', existing: [], drafts: [] }
const draft: CaptureTask = { due: day, title: '预习', notes: '已有备注', project: '', urgent: false, reminderMinutes: 5, durationMinutes: 30 }

describe('PlanningReview', () => {
  it('switches alternatives, stages a proposal in the correct zone, and only reverts that time', async () => {
    const changed = vi.fn()
    function Harness() {
      const [row, setRow] = useState({ ...draft, zone: 'Asia/Tokyo' })
      return <PlanningReview {...common} mode="plan" drafts={[row]} onChange={(i, next) => {
        changed(i, next)
        setRow({ ...row, ...next, notes: '改过的新备注' })
      }} />
    }
    const { container } = await render(<Harness />)
    const get = (label: string) => [...container.querySelectorAll('button')].find(el => el.textContent === label)!
    await click(get('留出缓冲'))
    expect(get('留出缓冲').getAttribute('aria-pressed')).toBe('true')
    expect(changed).not.toHaveBeenCalled()
    await click(get('填入草稿'))
    expect(changed).toHaveBeenLastCalledWith(0, expect.objectContaining({ due: day + 'T10:30', reminderMinutes: 5, notes: '已有备注' }))
    await click(get('撤销'))
    expect(changed).toHaveBeenLastCalledWith(0, expect.objectContaining({ due: day, notes: '改过的新备注' }))
  })

  it('exposes only explicitly writable previews and separates nearby times from estimates', async () => {
    const existing = [{ id: 'abc', title: '草拟文稿', due: { date: day }, priority: 4 } as Task]
    const onPreviewExisting = vi.fn()
    const props = { ...common, existing, onPreviewExisting }
    const { container, rerender } = await render(<PlanningReview {...props} mode="plan" />)
    expect(container.textContent).not.toContain('预览改期')
    await rerender(<PlanningReview {...props} mode="plan" canEditExisting={() => true} />)
    await click([...container.querySelectorAll('button')].find(el => el.textContent === '预览改期')!)
    expect(onPreviewExisting).toHaveBeenCalledWith('abc', day + 'T09:00')
    const drafts = [{ ...draft, due: day + 'T09:00' }, { ...draft, title: '写作', due: day + 'T09:15', durationMinutes: undefined }]
    await rerender(<PlanningReview {...props} mode="check" drafts={drafts} />)
    expect(container.textContent).toContain('时间接近，缺少结束时间')
    expect(container.textContent).not.toContain('时间重叠')
    expect(container.querySelectorAll('button')).toHaveLength(0)
  })
})

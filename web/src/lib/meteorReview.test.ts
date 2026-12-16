// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { publishEncryption } from './e2ee'
import { clearReviewStorage, createReview, reviewKey } from './meteorReview'

const scope = reviewKey('a', 'home')
const task = { title: '提交论文', project: '科研', notes: '', due: '2026-12-16T20:00', deadline: '2026-12-18', reminderMinutes: 30, urgent: true }

afterEach(() => {
  publishEncryption({ enabled: false, recordMissing: false, migration: null })
  clearReviewStorage('a')
  clearReviewStorage('b')
})

describe('session capture drafts', () => {
  it('resumes the exact unsaved edit, never a save request or error, in only its own account and workspace', () => {
    const first = createReview('', 'a', scope)
    const draft = { text: '周五前提交论文', destination: { day: '2026-12-16' }, preview: { tasks: [task], source: 'local' as const },
      editing: { task: { ...task, notes: '先核对表格' }, index: 0 } }
    first.change({ ...draft, saving: true, error: 'interrupted' })
    expect(createReview('', 'a', scope).read()).toEqual({ ...draft, minimised: false, saving: false, error: '' })
    first.change({ editing: null, minimised: true })
    expect(createReview('', 'a', scope).read().minimised).toBe(true)
    expect(createReview('', 'a', reviewKey('a', 'lab')).read().text).toBe('')
    expect(createReview('', 'a', reviewKey('a', 'home', true)).read().text).toBe('')
    expect(createReview('', 'b', scope).read().text).toBe('')
    const lab = reviewKey('a', 'lab')
    createReview('', 'a', lab).change({ text: '其他工作区' })
    first.change({ text: '', preview: null, editing: null })
    expect(createReview('', 'a', scope).read().text).toBe('')
    expect(createReview('', 'a', lab).read().text).toBe('其他工作区')
    clearReviewStorage('a')
    expect(createReview('', 'a', lab).read().text).toBe('')
  })

  it('keeps encrypted content in memory and ignores stale unprotected text', () => {
    createReview('', 'a', scope).change({ text: 'old' })
    publishEncryption({ enabled: true })
    const review = createReview('', 'a', scope)
    expect(review.read().text).toBe('')
    review.change({ text: 'private', preview: { tasks: [task], source: 'local' } })
    expect(review.read().text).toBe('private')
    expect(sessionStorage.getItem('ot.draft.meteor.a')).not.toContain('private')
    expect(createReview('', 'a', scope).read().preview).toBeNull()
  })

  it('treats broken storage and damaged previews as unconfirmed text', () => {
    sessionStorage.setItem('ot.draft.meteor.a', '{')
    expect(createReview('', 'a', scope).read().text).toBe('')
    const bad = { text: '保留原文', destination: { day: 'invalid' }, preview: { tasks: [null], source: 'ai' } }
    sessionStorage.setItem('ot.draft.meteor.a', JSON.stringify({ [scope]: bad }))
    expect(createReview('', 'a', scope).read()).toMatchObject({ text: '保留原文', preview: null, destination: {} })
  })
})

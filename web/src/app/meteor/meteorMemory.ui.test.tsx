// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db, useDatabase } from '../../lib/db'
import { publishEncryption } from '../../lib/e2ee'
import { saveShareCandidatesPref } from '../../lib/meteorCapture'
import * as learning from '../../lib/meteorLearning'
import { saveScheduleMemory } from '../../lib/meteorMemory'
import { resetDeviceId } from '../../lib/ops'
import * as files from '../../lib/saveFile'
import { setCurrentUserId } from '../../lib/sharing'
import type { User } from '../../lib/types'
import { click, mockFetch, render, type, waitFor } from '../../ui/test-utils'
import MeteorMemorySheet from './MeteorMemorySheet'
import { MeteorMemorySuggestion } from './MeteorMemorySuggestion'
import { StatusCards } from './StatusCards'

const user: User = { id: 'memory-owner', name: '测试', email: 'mem@example.test', role: 'owner', createdAt: 0 }
const sample: learning.LearningSuggestion = { id: 'duration:test', kind: 'duration', activity: '备课', minutes: 45, matches: 3, total: 4 }
const base = { kind: sample.kind, activity: sample.activity, minutes: 45, source: 'manual' as const, paused: false, share: false }
const sheet = () => <MeteorMemorySheet userId={user.id} onClose={() => {}} />
const byId = (id: string) => document.querySelector<HTMLButtonElement>('[data-testid="meteor-memory-' + id + '"]')!
const input = (id: string) => document.querySelector<HTMLInputElement>('[data-testid="meteor-memory-' + id + '"]')!
const button = (text: string) => [...document.querySelectorAll('button')].find(b => b.textContent?.trim() === text)!
const item = () => document.querySelector<HTMLButtonElement>('.mt-memory-item')!
const learningSwitch = () => document.querySelector<HTMLButtonElement>('[data-testid="meteor-memory-sheet"] [role="switch"]')!
const consent = () => document.querySelector<HTMLInputElement>('[data-testid="meteor-memory-sheet"] input[type="checkbox"]')!
const liveRows = async () => (await db.meteorMemories.toArray()).filter(row => row.deleted_at == null)
let sequence = 0

async function selectKind(kind: string) {
  const select = document.querySelector<HTMLSelectElement>('[data-testid="meteor-memory-kind"]')!
  await act(async () => {
    select.value = kind
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
}
function candidate() {
  vi.spyOn(learning, 'useLearningSuggestions').mockReturnValue([sample, { ...sample, id: 'next', activity: '阅读' }])
  return vi.spyOn(learning, 'dismissLearningSuggestion').mockImplementation(() => {})
}

beforeEach(async () => {
  useDatabase('meteor-memory-ui-' + sequence++)
  resetDeviceId()
  await setCurrentUserId(user.id)
  saveShareCandidatesPref(user.id, true)
})

afterEach(() => {
  publishEncryption({ enabled: false, unlocked: false, migration: null, updateRequired: false })
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('My schedule memory', () => {
  it('opens from My, saves one dated rule and edits, pauses, deletes and restores it without touching tasks', async () => {
    mockFetch(() => ({}))
    await render(<StatusCards user={user} visit={() => {}} />)
    expect(byId('sheet')).toBeNull()
    await click(byId('open'))
    await waitFor(() => !!byId('add'), 'memory loaded on demand')
    const add = byId('add')
    await click(add)
    // Reusing the pressed button as a submit control can submit the form in Chromium.
    expect(byId('save')).not.toBe(add)
    expect(await liveRows()).toHaveLength(0)
    expect(consent().checked).toBe(false)
    await type(input('activity'), '备课')
    await type(input('minutes'), '4')
    expect(byId('save').disabled).toBe(true)
    await type(input('minutes'), '45')
    await click(document.querySelector('[aria-label="周三"]')!)
    const dates = document.querySelectorAll<HTMLInputElement>('input[type="date"]')
    await type(dates[0], '2020-01-01')
    await type(dates[1], '2019-02-02')
    expect(byId('save').disabled).toBe(true)
    await type(dates[1], '2020-02-02')
    await click(byId('save'))
    await waitFor(() => item()?.textContent?.includes('已过期'), 'expired default')
    expect(item().textContent).toContain('周三')
    expect(item().textContent).toContain('仅本机使用')
    expect(item().textContent).toContain('手动设置')
    await click(item())
    await type(input('minutes'), '60')
    await type(document.querySelectorAll<HTMLInputElement>('input[type="date"]')[1], '')
    await click(consent())
    await click(byId('save'))
    await waitFor(() => item()?.textContent?.includes('可供 AI 参考'), 'edited consent')
    expect(item().textContent).toContain('60')
    expect(await liveRows()).toHaveLength(1)
    await click(item())
    await click(button('暂停使用'))
    await waitFor(() => item()?.textContent?.includes('已暂停'), 'paused')
    await click(item())
    await click(button('恢复使用'))
    await waitFor(() => !!item() && !item().textContent?.includes('已暂停'), 'resumed')
    await click(item())
    await click(button('删除偏好'))
    await waitFor(() => !!button('撤销') && !item(), 'removed')
    await click(button('撤销'))
    await waitFor(() => item()?.textContent?.includes('60'), 'undo removal')
    expect(await liveRows()).toHaveLength(1)
    expect(await db.tasks.count()).toBe(0)
  })

  it('validates both time boundaries and drops unrelated inputs when changing kind', async () => {
    await render(sheet())
    await click(byId('add'))
    await type(input('activity'), '备课')
    await selectKind('hours')
    expect(input('activity')).toBeNull()
    const times = document.querySelectorAll<HTMLInputElement>('input[type="time"]')
    await type(times[0], '18:00')
    expect(byId('save').disabled).toBe(true)
    await type(times[1], '18:30')
    expect(byId('save').disabled).toBe(false)
    await selectKind('break')
    await selectKind('prefer')
    expect(document.querySelector('input[type="time"]')).toBeNull()
    expect(document.querySelectorAll('select')).toHaveLength(2)
    await selectKind('buffer')
    await type(input('minutes'), '181')
    expect(byId('save').disabled).toBe(true)
    await selectKind('reminder')
    await type(input('minutes'), '0')
    await click(byId('save'))
    await waitFor(() => !!item(), 'on-time reminder')
    expect(item().textContent).not.toContain('备课')
  })

  it('exports only approved rows on demand and allows undo after unblocking without disclosing the suppressed value', async () => {
    await saveScheduleMemory(base)
    await saveScheduleMemory({ ...base, source: 'blocked', activity: '阅读', minutes: 98 })
    const download = vi.spyOn(files, 'saveFile').mockResolvedValue('saved')
    await render(sheet())
    await waitFor(() => !!button('恢复建议'))
    expect(byId('sheet').textContent).not.toContain('98')
    expect(download).not.toHaveBeenCalled()
    await click(button('导出 agent.md'))
    await waitFor(() => download.mock.calls.length === 1)
    const [file, name] = download.mock.calls[0]
    expect(name).toBe('agent.md')
    expect(await file.text()).toContain('备课')
    expect(await file.text()).not.toContain('阅读')
    await click(button('恢复建议'))
    await waitFor(() => !button('恢复建议'))
    await click(button('撤销'))
    await waitFor(() => !!button('恢复建议'))
  })

  it('respects disabled sharing, locked storage and the encrypted-account learning gate', async () => {
    saveShareCandidatesPref(user.id, false)
    await render(sheet())
    await click(byId('add'))
    expect(consent().disabled).toBe(true)
    await click(button('取消'))
    await act(() => publishEncryption({ enabled: true, unlocked: true }))
    expect(learningSwitch().disabled).toBe(true)
    expect(byId('sheet').textContent).toContain('不会发送给 AI')
    await act(() => publishEncryption({ enabled: true, unlocked: false }))
    expect(byId('add')).toBeNull()
    expect(byId('sheet').textContent).toContain('解锁')
    await act(() => publishEncryption({ enabled: true, unlocked: true, migration: { mode: 'encrypt', done: 1, total: 2 } }))
    expect(byId('add')).toBeNull()
    expect(byId('sheet').textContent).toContain('完成更新')
    await act(() => publishEncryption({ migration: null, updateRequired: true }))
    expect(byId('add')).toBeNull()
    expect(byId('sheet').textContent).toContain('请先更新应用')
  })

  it('revokes sharing when a confirmed suggestion becomes a custom keyword', async () => {
    await saveScheduleMemory({ ...base, source: 'learned', share: true })
    await render(sheet())
    await waitFor(() => !!item())
    await click(item())
    expect(consent().checked).toBe(true)
    await type(input('activity'), '采购教具')
    expect(consent().disabled).toBe(true)
    expect(consent().checked).toBe(false)
    expect(byId('sheet').textContent).toContain('自定义关键词')
    await click(byId('save'))
    await waitFor(() => item()?.textContent?.includes('采购教具'))
    expect(item().textContent).toContain('仅本机使用')
    expect(JSON.parse((await liveRows())[0].value)).toMatchObject({ source: 'manual', share: false })
  })

  it('turns learning off and back on independently of synced preferences', async () => {
    await saveScheduleMemory(base)
    await render(sheet())
    await waitFor(() => learningSwitch().getAttribute('aria-checked') === 'true')
    await click(learningSwitch())
    await waitFor(() => learningSwitch().getAttribute('aria-checked') === 'false')
    expect(item().textContent).toContain('备课')
    await click(learningSwitch())
    await waitFor(() => learningSwitch().getAttribute('aria-checked') === 'true')
    expect(await liveRows()).toHaveLength(1)
  })
})

describe('Review one tentative pattern', () => {
  it.each(['记住', '仅这次', '不再建议'])('honours %s without attaching evidence or saving tasks', async choice => {
    const dismiss = candidate()
    const view = await render(<MeteorMemorySuggestion />)
    await waitFor(() => !!button(choice))
    expect(view.container.textContent).toContain('备课')
    expect(view.container.textContent).not.toContain('阅读')
    expect(await liveRows()).toHaveLength(0)
    await click(button(choice))
    await waitFor(() => dismiss.mock.calls.length === 1, 'decision')
    expect(dismiss).toHaveBeenCalledWith(sample)
    expect(byId('suggestion')).toBeNull()
    const rows = await liveRows()
    expect(rows).toHaveLength(choice === '仅这次' ? 0 : 1)
    if (rows.length) {
      expect(rows[0].value).toContain(choice === '记住' ? 'learned' : 'blocked')
      expect(rows[0].value).not.toMatch(/matches|total|duration:test/)
      if (choice === '不再建议') expect(rows[0].value).not.toContain('45')
    }
    expect(await db.tasks.count()).toBe(0)
  })

  it('does not re-propose a paused preference and does not hide another activity', async () => {
    await saveScheduleMemory({ ...base, paused: true })
    candidate()
    const view = await render(<MeteorMemorySuggestion />)
    await waitFor(() => view.container.textContent?.includes('阅读'))
    expect(view.container.textContent).not.toContain('备课')
  })
})

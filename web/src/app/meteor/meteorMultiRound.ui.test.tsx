// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db, useDatabase } from '../../lib/db'
import { setDemo } from '../../lib/demo'
import { resetDeviceId } from '../../lib/ops'
import { setCurrentUserId } from '../../lib/sharing'
import { click, minWidthPx, render, type, waitFor } from '../../ui/test-utils'
import { UserAssistantSettings } from '../assistant/AssistantSettings'
import MeteorCapture from '../MeteorCapture'
import MeteorTaskScheduleCard from './MeteorTaskScheduleCard'
import { clearCaptureRunnerForUser } from './captureRunner'
import { photoVaultKey, readPhotoVault, writePhotoVaultPhotos } from './meteorPhotoVault'

const USER_ID = 'u-mr'
const origMatchMedia = window.matchMedia
let seq = 0

function jsonResp(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

describe('Multi-round AI capture refinement, photo retention, duplicate batch bar & polish', () => {
  beforeEach(async () => {
    useDatabase(`meteor-mr-${Date.now()}-${seq++}`)
    resetDeviceId()
    localStorage.clear()
    sessionStorage.clear()
    setDemo(null)
    await setCurrentUserId(USER_ID)
    localStorage.setItem('ot.meteor.consent.' + USER_ID + '.personal', 'ai')
    window.matchMedia = ((q: string) => ({
      matches: minWidthPx(q) <= 1280,
      media: q,
      onchange: null,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      dispatchEvent: () => false,
    })) as typeof window.matchMedia
  })

  afterEach(() => {
    clearCaptureRunnerForUser(USER_ID)
    window.matchMedia = origMatchMedia
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('retains attached photos when returning to 编辑原文, supports multi-round refinement + round adoption, and clears photos only on save', async () => {
    const scopeKey = 'personal'
    const vKey = photoVaultKey(USER_ID, scopeKey, 'capture')
    writePhotoVaultPhotos(vKey, [
      { id: 'img-1', mediaType: 'image/jpeg', data: 'QUJD', preview: 'blob:test-timetable', bytes: 3, width: 922, height: 2000 },
    ], false)

    let parseCalls = 0
    const seenBodies: Record<string, unknown>[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.endsWith('/api/meteor/status')) {
        return jsonResp({ available: true, connection: 'conn-1' })
      }
      if (url.endsWith('/api/meteor/parse')) {
        parseCalls += 1
        const parsed = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
        seenBodies.push(parsed)
        if (parseCalls === 1) {
          return jsonResp({
            tasks: [
              { title: '初一23班生物课', due: '2026-12-28T08:00', recurrence: 'every monday', notes: '第1节', project: '教学', reminderMinutes: 10, urgent: false },
              { title: '初一23班生物课', due: '2026-12-28T18:40', recurrence: 'every monday', notes: '课服1', project: '教学', reminderMinutes: 10, urgent: false },
              { title: '初一23班生物课', due: '2026-12-28T19:40', recurrence: 'every monday', notes: '课服2', project: '教学', reminderMinutes: 10, urgent: false },
            ],
            followUp: '需要设置持续几周以及从哪一周开始吗？',
            quickReplies: ['从下周一开始，持续 16 周', '长期重复'],
          })
        }
        return jsonResp({
          tasks: [
            { title: '初一23班生物课', due: '2026-12-28T08:00', recurrence: 'every monday until 2027-04-12', notes: '第1节 · 16周', project: '教学', reminderMinutes: 10, urgent: false },
            { title: '初一23班生物课', due: '2026-12-28T18:40', recurrence: 'every monday until 2027-04-12', notes: '课服1 · 16周', project: '教学', reminderMinutes: 10, urgent: false },
            { title: '初一23班生物课', due: '2026-12-28T19:40', recurrence: 'every monday until 2027-04-12', notes: '课服2 · 16周', project: '教学', reminderMinutes: 10, urgent: false },
          ],
          summary: '已为全部课程设置持续 16 周',
        })
      }
      return jsonResp({}, 404)
    }))

    const r = await render(
      <MeteorCapture
        inline
        active
        user={{ id: USER_ID, role: 'owner' }}
        fromSheet={false}
        draftKey={scopeKey}
        route={{ view: 'today' }}
      />,
    )

    // Photo strip is mounted with our vaulted image.
    await waitFor(() => !!r.container.querySelector('[data-testid="meteor-photo-strip"]'))
    const textarea = r.container.querySelector<HTMLTextAreaElement>('textarea[data-meteor-input]')!
    await type(textarea, '识别这个课表')
    await waitFor(() => {
      const btn = r.container.querySelector<HTMLButtonElement>('.mt-cta')
      return !!btn && !btn.disabled
    })
    await click(r.container.querySelector<HTMLButtonElement>('.mt-cta')!)

    // Round 1 opens with all 3 same-day different-time courses cleanly marked new (ZERO false duplicates!)
    await waitFor(() => !!document.querySelector('[data-testid="meteor-refine-panel"]'))
    const cards = [...document.querySelectorAll('[data-draft-index]')]
    expect(cards).toHaveLength(3)
    expect(cards.every(c => c.getAttribute('data-relation') === 'new')).toBe(true)
    expect(document.querySelector('[data-testid="meteor-dup-batch-bar"]')).toBeNull()
    expect(document.querySelector('[data-testid="meteor-refine-followup"]')?.textContent).toContain('持续几周')

    // Photo stays alive in vault while reviewing!
    expect(readPhotoVault(vKey)?.photos).toHaveLength(1)

    // Click quick reply to generate Round 2 with only currentDrafts + instruction. The image stays on this device.
    const quickBtn = [...document.querySelectorAll<HTMLButtonElement>('[data-testid="meteor-refine-followup"] button')]
      .find(b => b.textContent?.includes('持续 16 周'))!
    await click(quickBtn)

    await waitFor(() => !!document.querySelector('[data-testid="meteor-rounds-deck"]'))
    expect(parseCalls).toBe(2)
    expect(seenBodies[1].instruction).toBe('从下周一开始，持续 16 周')
    expect(seenBodies[1].images).toBeUndefined()
    expect(Array.isArray(seenBodies[1].currentDrafts)).toBe(true)
    expect(document.querySelectorAll('[data-testid="meteor-rounds-deck"] [data-round]')).toHaveLength(2)

    // Return to 编辑原文 -> photo is STILL attached!
    const editOrig = [...document.querySelectorAll<HTMLButtonElement>('[data-meteor-sheet] button')]
      .find(b => b.textContent === '编辑原文')!
    await click(editOrig)
    await waitFor(() => !!r.container.querySelector('[data-testid="meteor-photo-strip"] img'))
    expect(readPhotoVault(vKey)?.photos).toHaveLength(1)

    // Re-submit & generate Round 2 again, then adopt Round 2 and confirm save -> clears photo vault.
    parseCalls = 0
    await click(r.container.querySelector<HTMLButtonElement>('.mt-cta')!)
    await waitFor(() => !!document.querySelector('[data-testid="meteor-refine-input"]'))
    const refineInput = document.querySelector<HTMLInputElement>('[data-testid="meteor-refine-input"]')!
    await type(refineInput, '全部持续 16 周')
    await click(document.querySelector<HTMLButtonElement>('[data-testid="meteor-refine-send"]')!)
    await waitFor(() => !!document.querySelector('[data-testid="meteor-rounds-deck"]'))

    const adoptBtn = [...document.querySelectorAll<HTMLButtonElement>('[data-meteor-sheet] button.mt-primary')]
      .find(b => b.textContent?.includes('采用第 2 轮'))!
    await click(adoptBtn)
    await waitFor(() => !!document.querySelector('[data-testid="meteor-adopt-round-confirm"]'))
    await click(document.querySelector<HTMLButtonElement>('[data-testid="meteor-adopt-round-confirm-btn"]')!)

    await waitFor(async () => (await db.tasks.toArray()).length === 3)
    await waitFor(() => (readPhotoVault(vKey)?.photos ?? []).length === 0)
  })

  it('defaults genuine duplicates to create and provides one-tap batch toggle', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.endsWith('/api/meteor/status')) return jsonResp({ available: true, connection: 'conn-1' })
      if (url.endsWith('/api/meteor/parse')) {
        return jsonResp({
          tasks: [
            { title: '去医院体检', due: '2026-12-28T09:00', notes: '', project: '生活', reminderMinutes: 10, urgent: false },
            { title: '去医院身体检查', due: '2026-12-28T09:15', notes: '', project: '生活', reminderMinutes: 10, urgent: false },
          ],
        })
      }
      return jsonResp({}, 404)
    }))

    const r = await render(
      <MeteorCapture
        inline
        active
        user={{ id: USER_ID, role: 'owner' }}
        fromSheet={false}
        scopeKey="dup-test"
        route={{ view: 'today' }}
      />,
    )
    const textarea = r.container.querySelector<HTMLTextAreaElement>('textarea[data-meteor-input]')!
    await type(textarea, '周一去医院体检')
    await waitFor(() => !r.container.querySelector<HTMLButtonElement>('.mt-cta')!.disabled)
    await click(r.container.querySelector<HTMLButtonElement>('.mt-cta')!)

    await waitFor(() => !!document.querySelector('[data-testid="meteor-dup-batch-bar"]'))
    const dupCard = document.querySelector('[data-draft-index="1"]')!
    expect(dupCard.getAttribute('data-relation')).toBe('duplicate')
    expect(dupCard.getAttribute('data-action')).toBe('create')

    const skipAll = [...document.querySelectorAll<HTMLButtonElement>('[data-testid="meteor-dup-batch-bar"] button')]
      .find(b => b.textContent === '全部跳过')!
    await click(skipAll)
    await waitFor(() => document.querySelector('[data-draft-index="1"]')?.getAttribute('data-action') === 'skip')
  })

  it('hides misleading 500,000 token cap for Meteor API in Assistant settings and shows explicit add-time button for all-day tasks', async () => {
    const noop = () => undefined
    const asst = await render(
      <UserAssistantSettings
        status={{
          available: true,
          enabled: true,
          reason: '',
          provider: 'meteor',
          provider_label: '流星 API',
          model: 'deepseek-v4.1-flash-1214',
          source: 'own',
          consented: false,
          disclosure_version: 1,
          fields: [],
          allow_member_keys: false,
          own_key_set: true,
          operator_key_set: false,
        }}
        usage={{
          month: '2026-12',
          input_tokens: 0,
          output_tokens: 0,
          total_tokens: 0,
          turns: 0,
          cap: 500000,
          resets_at: '2027-01-01',
        }}
        autoApply={false}
        suggestAfterAdd={false}
        onSuggestAfterAdd={noop}
        connected
        busy={false}
        error={null}
        cleared={false}
        onWithdraw={noop}
        onOwnKey={noop}
        onAutoApply={noop}
        onClear={noop}
      />,
    )
    expect(asst.container.textContent).not.toContain('500,000')
    expect(asst.container.textContent).toContain('流星 API')

    const onChange = vi.fn()
    const sched = await render(
      <MeteorTaskScheduleCard
        due={{ date: '2026-12-23' }}
        waitGroup="not_urgent_not_important"
        recurrence={null}
        deadline={null}
        completed={false}
        onChange={onChange}
        readOnly={false}
      />,
    )
    expect(sched.container.querySelector('input[type="time"]')).toBeNull()
    const addTimeBtn = sched.container.querySelector<HTMLButtonElement>('[data-testid="meteor-detail-add-time"]')!
    expect(addTimeBtn.textContent).toContain('添加具体时间')
    await click(addTimeBtn)
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ due: expect.objectContaining({ date: '2026-12-23', time: '09:00' }) }))
  })
})

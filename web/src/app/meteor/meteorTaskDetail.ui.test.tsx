// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const syncState = vi.hoisted(() => ({
  synced: {
    state: 'idle' as const,
    pending: 0,
    lastSyncedAt: 1 as number | null,
    error: null,
    live: false,
    rejected: null,
  },
}))
vi.mock('../../lib/sync', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/sync')>()),
  useSyncStatus: () => syncState.synced,
}))

import { addDaysISO, logicalToday, viewerZone } from '../../lib/dates'
import { db, useDatabase } from '../../lib/db'
import { setDemo } from '../../lib/demo'
import { dayIndex, monthDays } from '../../lib/meteorAgenda'
import { createReview, reviewKey } from '../../lib/meteorReview'
import { createTask, getDeviceId, resetDeviceId } from '../../lib/ops'
import type { User } from '../../lib/types'
import { click, key, minWidthPx, mockFetch, render, type, waitFor } from '../../ui/test-utils'
import { resetPanel } from '../panel'
import { navigate } from '../router'
import { Shell } from '../Shell'
import { METEOR_ONBOARDING_STORAGE_KEY, METEOR_ONBOARDING_VERSION } from './onboardingCopy'

const TEST_USER: User = {
  id: 'u-r27',
  email: 'r27@example.com',
  name: '流星用户',
  role: 'member',
  createdAt: 0,
}

let seq = 0
let width = 1280
const origMatchMedia = window.matchMedia

beforeEach(() => {
  useDatabase(`meteor-r27-${Date.now()}-${seq++}`)
  resetDeviceId()
  resetPanel()
  localStorage.clear()
  sessionStorage.clear()
  localStorage.setItem(METEOR_ONBOARDING_STORAGE_KEY, String(METEOR_ONBOARDING_VERSION))
  setDemo(null)
  width = 1280
  vi.stubEnv('VITE_METEOR_STABLE', '1')
  vi.stubEnv('VITE_METEOR_DESKTOP', '1')
  vi.stubEnv('VITE_METEOR_PHONE', '1')
  window.matchMedia = ((q: string) => ({
    matches: minWidthPx(q) <= width,
    media: q,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia
  mockFetch((_method, path) => {
    if (path.startsWith('/api/meteor/status')) return { available: false }
    if (path.startsWith('/api/meteor/places/search')) return { results: [], source: 'builtin' }
    return {}
  })
})

afterEach(() => {
  window.matchMedia = origMatchMedia
  resetPanel()
  vi.unstubAllEnvs()
})

describe('Meteor Task Detail drawer, single-level sub-page back & phone calendar', () => {
  it('opens the right-side Meteor detail drawer on desktop with inline reminder, waitlist toggle, and text-only location', async () => {
    const today = logicalToday()
    const zone = viewerZone()
    const taskId = await createTask({
      title: '参加党员集中大课',
      description: '提前 10 分钟到场',
      due: { date: today, time: '14:00', tz: zone },
    })

    await act(async () => {
      navigate({ view: 'today' }, { replace: true })
    })
    const { container, unmount } = await render(<Shell user={TEST_USER} onLogout={() => {}} />)

    await waitFor(() => !!container.textContent?.includes('参加党员集中大课'))

    const taskBtn = [...container.querySelectorAll('.mt-item')].find((b) =>
      b.textContent?.includes('参加党员集中大课'),
    )
    expect(taskBtn).toBeTruthy()
    await click(taskBtn!)

    await waitFor(() => document.querySelector('[data-testid="meteor-task-detail-drawer"]') !== null)
    const drawer = document.querySelector('[data-testid="meteor-task-detail-drawer"]')!
    // Right-side completion circle, initial disabled Save button & zero English timezone suffix
    expect(drawer.querySelector('[data-panel-complete][data-meteor-check-right]')).not.toBeNull()
    const saveBtn = drawer.querySelector<HTMLButtonElement>('[data-testid="meteor-task-save-btn"]')!
    expect(saveBtn).toBeTruthy()
    expect(saveBtn.disabled).toBe(true)
    expect(drawer.textContent).not.toContain('Shanghai')
    expect(drawer.textContent).not.toContain('去做')

    // Enable urgent alarm scoped to this device inside task detail (buffered in draft!)
    const remCard = drawer.querySelector('[data-testid="meteor-task-reminder-card"]')!
    const urgentBtn = [...remCard.querySelectorAll('button')].find((b) => b.textContent?.includes('紧急闹钟'))!
    await click(urgentBtn)
    await waitFor(
      () => [...remCard.querySelectorAll('button')].some((b) => b.textContent?.includes('仅本客户端')),
      'device scope button shown',
    )

    const deviceBtn = [...remCard.querySelectorAll('button')].find((b) => b.textContent?.includes('仅本客户端'))!
    await click(deviceBtn)

    // Edit notes in draft
    const notesInput = drawer.querySelector<HTMLTextAreaElement>('[data-testid="meteor-task-notes-input"]')!
    await type(notesInput, '提前 15 分钟签到')

    // Pick a text-only classroom venue in draft without calling browser geolocation
    const addLocBtn = drawer.querySelector<HTMLButtonElement>('[data-testid="meteor-detail-location-add"]')!
    await click(addLocBtn)
    const locInput = drawer.querySelector<HTMLInputElement>('[data-testid="meteor-detail-location-picker"] input')!
    await type(locInput, '立人楼 B317')
    const textOnlyBtn = drawer.querySelector<HTMLButtonElement>('[data-testid="meteor-detail-location-textonly"]')!
    await click(textOnlyBtn)
    expect(drawer.textContent).not.toContain('浏览器未共享位置信息')

    // Move back to Waitlist and switch quadrant in draft
    const toWaitBtn = drawer.querySelector<HTMLButtonElement>('[data-testid="meteor-detail-to-waitlist"]')!
    await click(toWaitBtn)
    await waitFor(() => drawer.querySelector('[data-testid="meteor-detail-waitgroup"]') !== null)
    const crimsonPill = [...drawer.querySelectorAll('[data-testid="meteor-detail-waitgroup"] button')].find((b) =>
      b.textContent?.includes('紧急且重要'),
    )!
    await click(crimsonPill)

    // BEFORE clicking Save: DB must still retain the untouched original task and zero reminders!
    const beforeSaveTask = await db.tasks.get(taskId)
    const beforeSaveRems = (await db.reminders.where('task_id').equals(taskId).toArray()).filter((r) => !r.deleted_at)
    expect(beforeSaveRems.length).toBe(0)
    expect(beforeSaveTask?.due?.date).toBe(today)
    expect(beforeSaveTask?.location ?? null).toBeNull()
    expect(beforeSaveTask?.description).toBe('提前 10 分钟到场')
    expect(saveBtn.disabled).toBe(false)
    expect(saveBtn.classList.contains('is-dirty')).toBe(true)

    // Click Save -> commits all buffered draft edits atomically!
    await click(saveBtn)

    const myDevId = await getDeviceId()
    await waitFor(async () => {
      const rems = (await db.reminders.where('task_id').equals(taskId).toArray()).filter((r) => !r.deleted_at)
      const updated = await db.tasks.get(taskId)
      return (
        rems.length === 1 &&
        rems[0].urgent === true &&
        rems[0].kind === 'absolute' &&
        rems[0].only_device === myDevId &&
        updated?.location != null &&
        (updated.location as { name?: string }).name === '立人楼 B317' &&
        updated?.description === '提前 15 分钟签到' &&
        updated?.due === null &&
        updated?.wait_group === 'urgent_important'
      )
    })

    // Unsaved edits made after Save are discarded if the user closes the drawer without clicking Save
    const notesAfter = drawer.querySelector<HTMLTextAreaElement>('[data-testid="meteor-task-notes-input"]')!
    await type(notesAfter, '误触草稿不应保存')
    expect(saveBtn.disabled).toBe(false)
    const closeDrawerBtn = drawer.querySelector<HTMLButtonElement>('[data-overlay-close]')!
    await click(closeDrawerBtn)
    await waitFor(() => document.querySelector('[data-testid="meteor-task-detail-drawer"]') === null)
    const afterCloseTask = await db.tasks.get(taskId)
    expect(afterCloseTask?.description).toBe('提前 15 分钟签到')

    await unmount()
  })

  it('removes ViewsCrumb & Open Inbox on Collaboration sub-pages and isolates personal Today drafts', async () => {
    // Seed an unconfirmed personal draft on Today
    createReview('', TEST_USER.id, reviewKey(TEST_USER.id, '')).change({
      text: '明年和朋友吃饭',
      minimised: true,
      preview: {
        source: 'local',
        tasks: [
          {
            title: '和朋友吃饭',
            notes: '明年',
            project: '生活',
            due: '',
            zone: viewerZone(),
            reminderMinutes: null,
            urgent: false,
          },
        ],
      },
    })

    await act(async () => {
      navigate({ view: 'assigned' }, { replace: true })
    })
    const { container, unmount } = await render(<Shell user={TEST_USER} onLogout={() => {}} />)

    await waitFor(() => container.querySelector('[data-page-title]')?.textContent === '分给我的')
    // No "视图 ›" breadcrumb, no "打开收件箱" CTA, and no leaked personal draft
    expect(container.textContent).not.toContain('视图')
    expect(container.textContent).not.toContain('指派给我')
    expect(container.textContent).not.toContain('打开收件箱')
    expect(container.textContent).not.toContain('和朋友吃饭')

    // Single-level back returns directly to Collaboration hub
    const backBtn = container.querySelector<HTMLElement>('[data-page-back]')!
    expect(backBtn.textContent).toContain('返回协作')
    await click(backBtn)
    await waitFor(() => location.pathname === '/collaboration')

    // Waiting sub-page also uses single-level back without ViewsCrumb or Open Anytime
    await act(async () => {
      navigate({ view: 'waiting' })
    })
    await waitFor(() => container.querySelector('[data-page-title]')?.textContent === '待跟进')
    expect(container.textContent).not.toContain('视图')
    expect(container.textContent).not.toContain('打开随时可做')

    await unmount()
  })

  it('renders colored dot indicators and right-side completion circle on 390px phone calendar', async () => {
    width = 390
    const today = logicalToday()
    await createTask({
      title: '实验室例会汇报',
      due: { date: today, time: '15:00', tz: viewerZone() },
    })

    await act(async () => {
      navigate({ view: 'month' }, { replace: true })
    })
    const { container, unmount } = await render(<Shell user={TEST_USER} onLogout={() => {}} />)

    await waitFor(() => container.querySelector('[data-testid="meteor-calendar-month-grid"]') !== null)
    // Phone cells use dot indicators instead of truncated text chips
    expect(container.querySelector('.mt-cal-cell.is-phone-cell .mt-cal-dot')).not.toBeNull()
    expect(container.querySelector('.mt-cal-cell.is-phone-cell .mt-cal-chip')).toBeNull()
    // Phone agenda row has right-side completion circle instead of bulky "选入" button
    expect(container.querySelector('.mt-cal-phone-agenda [data-meteor-check-right]')).not.toBeNull()
    expect(container.querySelector('.mt-cal-phone-agenda')?.textContent).not.toContain('选入')
    // Phone calendar agent bar uses mobile placeholder without "框选" and compact 1-line selection bar without quick-action rows
    const agentInput = container.querySelector<HTMLTextAreaElement>('[data-testid="meteor-calendar-agent-bar"] textarea')!
    expect(agentInput.placeholder).not.toContain('框选')
    const todayCell = container.querySelector<HTMLElement>(`.mt-cal-cell[data-cal-day="${today}"]`)!
    await click(todayCell)
    await waitFor(() => container.querySelector('[data-testid="meteor-calendar-selection-bar"]') !== null)
    const selBar = container.querySelector('[data-testid="meteor-calendar-selection-bar"]')!
    expect(selBar.classList.contains('is-phone')).toBe(true)
    expect(selBar.textContent).not.toContain('归入项目')
    expect(selBar.textContent).not.toContain('顺延 1 天')

    // Compaction keeps the selected date and in-progress composer input.
    await type(agentInput, '拟一份会议清单')
    const toggle = container.querySelector('[data-testid="meteor-calendar-grid-toggle"]')!
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    await click(toggle)
    const grid = container.querySelector('[data-testid="meteor-calendar-month-grid"]')!
    expect(grid.querySelectorAll('[data-cal-day]')).toHaveLength(7)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(grid.querySelector(`[data-cal-day="${today}"]`)?.getAttribute('aria-selected')).toBe('true')
    expect(container.querySelector('.mt-cal-phone-agenda')?.textContent).toContain('实验室例会汇报')
    expect(agentInput.value).toBe('拟一份会议清单')

    const entry = grid.querySelector<HTMLElement>('[tabindex="0"]')!
    const step = dayIndex(today) < 6 ? 1 : -1
    const otherDay = addDaysISO(today, step)
    entry.focus()
    await key(entry, step === 1 ? 'ArrowRight' : 'ArrowLeft')
    expect(grid.querySelectorAll('[tabindex="0"]')).toHaveLength(1)
    expect(document.activeElement?.getAttribute('data-cal-day')).toBe(otherDay)
    await key(document.activeElement!, 'Enter')
    await click(toggle)
    expect(grid.querySelectorAll('[data-cal-day]')).toHaveLength(monthDays(otherDay).length)
    expect(grid.querySelector(`[data-cal-day="${otherDay}"]`)?.getAttribute('aria-selected')).toBe('true')
    expect(agentInput.value).toBe('拟一份会议清单')

    await unmount()
  })
})

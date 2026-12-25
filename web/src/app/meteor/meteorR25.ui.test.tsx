// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db, setMeta, useDatabase } from '../../lib/db'
import { meteorCalendarSelection } from '../../lib/meteorCalendarAgent'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { setTaskLocation } from '../../lib/locations'
import { createProject, createTask, resetDeviceId } from '../../lib/ops'
import type { TaskLocation, User } from '../../lib/types'
import { click, mockFetch, render, type, waitFor } from '../../ui/test-utils'
import CalendarAgentBar from './CalendarAgentBar'
import DraftLocationBar from './DraftLocationBar'
import Footer from './Footer'
import MeteorCalendarView from './MeteorCalendarView'
import MeteorTaskLocationCard from './MeteorTaskLocationCard'
import WaitlistView from './WaitlistView'

const TEST_USER: User = {
  id: 'u-meteor',
  email: 'meteor@example.com',
  name: 'Meteor',
  role: 'owner',
  createdAt: 0,
}

let seq = 0
beforeEach(async () => {
  useDatabase(`meteor-r25-ui-${Date.now()}-${seq++}`)
  resetDeviceId()
  vi.stubEnv('VITE_METEOR_STABLE', '1')
  meteorCalendarSelection.set({
    selectedDays: [],
    selectedTaskIds: [],
    boxMode: 'day',
    multiSelectMode: false,
    visibleFrom: '2026-12-01',
    visibleTo: '2026-12-31',
  })
  mockFetch((_method, path) => {
    if (path.startsWith('/api/meteor/status')) return { available: false }
    if (path.startsWith('/api/meteor/maps-key')) return { configured: false, masked: '' }
    if (path.startsWith('/api/meteor/places/search')) {
      return {
        source: 'builtin',
        results: [
          { name: '光谷广场', address: '成都市温江区光谷广场', lat: 30.69, lon: 103.85 },
          { name: '光谷广场', address: '武汉市洪山区珞喻路光谷广场', lat: 30.506, lon: 114.397 },
        ],
      }
    }
    return {}
  })
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: q.includes('48rem') || q.includes('64rem'),
    media: q,
    addEventListener() {},
    removeEventListener() {},
  }))
  await setMeta('mapsAvailable', true)
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('Strict 4-entry scoped AI bar in Footer & Waitlist quick-create', () => {
  it('shows bottom bar only on Today, Calendar, Collaboration, and writable Project routes', async () => {
    const projId = await createProject({ name: '课题攻关' })

    const r = await render(
      <Footer route={{ view: 'today' }} user={TEST_USER} hideTabs={false} hideEntry={false} manual={() => undefined} />,
    )
    await waitFor(() => !!document.querySelector('.mt-entry-wrap:not([hidden])'), 'Today shows capture')
    expect(document.querySelector('[data-testid="meteor-calendar-agent-bar"]')).toBeNull()

    // Waitlist (inbox), Upcoming, Lists hub, and Label hide the bottom AI bar.
    for (const hiddenRoute of [
      { view: 'inbox' as const },
      { view: 'upcoming' as const },
      { view: 'projects' as const, overview: true },
      { view: 'label' as const, id: 'l1' },
    ]) {
      await r.rerender(
        <Footer route={hiddenRoute} user={TEST_USER} hideTabs={false} hideEntry={false} manual={() => undefined} />,
      )
      expect(document.querySelector('.mt-entry-wrap:not([hidden])')).toBeNull()
      expect(document.querySelector('[data-testid="meteor-calendar-agent-bar"]')).toBeNull()
    }

    // Calendar route shows CalendarAgentBar instead of MeteorCapture.
    await r.rerender(
      <Footer route={{ view: 'month' }} user={TEST_USER} hideTabs={false} hideEntry={false} manual={() => undefined} />,
    )
    await waitFor(() => !!document.querySelector('[data-testid="meteor-calendar-agent-bar"]'), 'Calendar agent bar')

    // Collaboration route shows scoped MeteorCapture.
    await r.rerender(
      <Footer route={{ view: 'assigned', overview: true }} user={TEST_USER} hideTabs={false} hideEntry={false} manual={() => undefined} />,
    )
    await waitFor(() => !!document.querySelector('.mt-entry-wrap:not([hidden])'), 'Collab capture')

    // Specific writable project route shows scoped MeteorCapture bound to that project.
    await r.rerender(
      <Footer route={{ view: 'project', id: projId }} user={TEST_USER} hideTabs={false} hideEntry={false} manual={() => undefined} />,
    )
    await waitFor(() => !!document.querySelector('.mt-entry-wrap:not([hidden])'), 'Project capture')
    await r.unmount()
  })

  it('creates an undated waitlist task via + 新建待安排 modal', async () => {
    const r = await render(<WaitlistView />)
    await waitFor(() => !!document.querySelector('[data-testid="meteor-waitlist-new-btn"]'), 'New waitlist button')
    await click(document.querySelector('[data-testid="meteor-waitlist-new-btn"]')!)
    await waitFor(() => !!document.querySelector('[data-testid="meteor-waitlist-new-dialog"]'), 'New waitlist dialog')
    const input = document.querySelector<HTMLInputElement>('[data-testid="meteor-waitlist-new-dialog"] input')!
    await type(input, '整理文献阅读清单')
    const submit = [...document.querySelectorAll<HTMLButtonElement>('[data-testid="meteor-waitlist-new-dialog"] button')]
      .find((b) => b.textContent?.includes('添加到待安排'))!
    await click(submit)
    await waitFor(async () => (await db.tasks.count()) === 1, 'Task created')
    const created = (await db.tasks.toArray())[0]
    expect(created.title).toBe('整理文献阅读清单')
    expect(created.due).toBeNull()
    expect(created.wait_group).toBe('not_urgent_not_important')
    await r.unmount()
  })
})

describe('DraftLocationBar confirmation & MeteorCalendarView + Agent workflow', () => {
  it('recommends Wuhan homonym from recent trip and requires explicit confirmation', async () => {
    let latestState: string | undefined = 'pending'
    let latestAddress = ''
    const r = await render(
      <DraftLocationBar
        task={{
          title: '开会',
          notes: '',
          project: '',
          due: '2026-12-21T15:00',
          reminderMinutes: null,
          urgent: false,
          locationQuery: '光谷广场',
          locationState: 'pending',
        }}
        locationContext={{
          recentCities: ['武汉'],
          recentCity: '武汉',
          recentCoords: { lat: 30.593, lon: 114.305 },
          frequentArea: '成都郫都区',
          frequentCity: '成都',
          savedPlaces: [],
        }}
        busy={false}
        onChange={(patch) => {
          if (patch.locationState) latestState = patch.locationState
          if (patch.resolvedLocation?.address) latestAddress = patch.resolvedLocation.address
        }}
      />,
    )
    await waitFor(
      () => !!document.querySelector('[data-testid="meteor-draft-location-pending"]')?.textContent?.includes('武汉市洪山区'),
      'Wuhan candidate ranked #1',
    )
    expect(document.body.textContent).toContain('识别到地点，是否添加或修改？')
    expect(document.body.textContent).toContain('结合近期「武汉」行程推荐')
    await click(document.querySelector('[data-testid="meteor-location-confirm-btn"]')!)
    expect(latestState).toBe('confirmed')
    expect(latestAddress).toContain('武汉市洪山区')
    await r.unmount()
  })

  it('animates Year<->Month overview, shows two-tier highlights, and executes + rolls back a Calendar Agent workflow', async () => {
    await createProject({ name: '年度汇报' })
    const t1 = await createTask({ title: '撰写初稿', due: { date: '2026-12-24', time: '10:00', tz: 'Asia/Shanghai' } })
    await createTask({ title: '审阅排版', due: { date: '2026-12-24', time: '16:00', tz: 'Asia/Shanghai' } })

    const r = await render(
      <div>
        <MeteorCalendarView date="2026-12-21" />
        <CalendarAgentBar user={TEST_USER} route={{ view: 'month', date: '2026-12-21' }} />
      </div>,
    )
    await waitFor(() => !!document.querySelector('[data-cal-day="2026-12-24"]'), 'Month grid cell')

    // Smoothly switch to 12-month Year overview and expand December back.
    await click(document.querySelector('[data-testid="meteor-calendar-to-year-btn"]')!)
    await waitFor(() => !!document.querySelector('[data-testid="meteor-calendar-year-grid"]'), 'Year grid')
    await click(document.querySelector('[data-year-month="2026-12"]')!)
    await waitFor(() => !!document.querySelector('[data-testid="meteor-calendar-month-grid"]'), 'Expanded Month grid')

    // Click Dec 24 cell -> Tier A whole-day highlight.
    await click(document.querySelector('[data-cal-day="2026-12-24"]')!)
    await waitFor(
      () => document.querySelector('[data-cal-day="2026-12-24"]')?.getAttribute('data-selection-tier') === 'whole',
      'Whole day selected',
    )

    // Enable multi-select and click t1 to deselect just t1 -> Tier B partial-day highlight!
    await click(document.querySelector('[data-testid="meteor-calendar-multiselect-btn"]')!)
    await click(document.querySelector(`[data-cal-task="${t1}"]`)!)
    await waitFor(
      () => document.querySelector('[data-cal-day="2026-12-24"]')?.getAttribute('data-selection-tier') === 'partial',
      'Partial day selected',
    )

    // Submit workflow instruction to Calendar Agent -> review workflow card -> confirm -> rollback!
    const agentInput = document.querySelector<HTMLTextAreaElement>('[data-testid="meteor-calendar-agent-bar"] textarea')!
    await type(agentInput, '归入年度汇报项目')
    await click(document.querySelector('[aria-label="发送给日历管理助手"]')!)
    await waitFor(() => !!document.querySelector('[data-testid="meteor-calendar-workflow-card"]'), 'Workflow card')
    await click(document.querySelector('[data-testid="meteor-calendar-workflow-confirm"]')!)
    await waitFor(() => !!document.querySelector('[data-testid="meteor-calendar-rollback-bar"]'), 'Rollback banner')
    await click(document.querySelector('[data-testid="meteor-calendar-rollback-btn"]')!)
    await waitFor(() => !document.querySelector('[data-testid="meteor-calendar-rollback-bar"]'), 'Rolled back')
    await r.unmount()
  })

  it('guards in-flight search, labels text-only drafts, and upgrades text-only locations in task detail (R37)', async () => {
    let releaseSearch!: (val: unknown) => void
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const u = new URL(url, 'http://test.invalid')
      if (u.pathname === '/api/meteor/places/search') {
        if (u.searchParams.get('q') === '无坐标神秘小巷') {
          const payload = await new Promise((resolveFn) => { releaseSearch = resolveFn })
          return Response.json(payload)
        }
        return Response.json({
          source: 'builtin',
          results: [{
            name: '萍姐火锅·公路夜市(总店)',
            address: '四川省成都市成华区玉双路9号3栋1层',
            lat: 30.656219,
            lon: 104.096021,
            approximate: true,
          }],
        })
      }
      return Response.json({})
    })

    // 1. In-flight draft confirm waits until search finishes, then explicitly labels text-only save.
    let savedLoc: TaskLocation | null | undefined
    const rDraft = await render(
      <DraftLocationBar
        task={{
          title: '去小巷吃面',
          notes: '',
          project: '',
          due: '2026-12-27T12:00',
          reminderMinutes: null,
          urgent: false,
          locationQuery: '无坐标神秘小巷',
          locationState: 'pending',
        }}
        locationContext={{ recentCities: [], frequentArea: '', savedPlaces: [] }}
        busy={false}
        onChange={(patch) => { if ('resolvedLocation' in patch) savedLoc = patch.resolvedLocation }}
      />,
    )
    const confirmBtn = document.querySelector<HTMLButtonElement>('[data-testid="meteor-location-confirm-btn"]')!
    await waitFor(() => confirmBtn.disabled && !!confirmBtn.textContent?.includes('正在匹配地图坐标'), 'Confirm disabled while searching')
    releaseSearch({ source: 'builtin', results: [] })
    await waitFor(() => !confirmBtn.disabled && !!confirmBtn.textContent?.includes('仅保存文字地点'), 'Text-only label shown')
    expect(document.querySelector('[data-testid="meteor-draft-location-textonly-hint"]')?.textContent).toContain('未匹配到地图坐标')
    await click(confirmBtn)
    expect(savedLoc).toEqual({ name: '无坐标神秘小巷' })

    // Confirmed text-only pill displays the 无地图坐标 badge.
    await rDraft.rerender(
      <DraftLocationBar
        task={{
          title: '去小巷吃面',
          notes: '',
          project: '',
          due: '2026-12-27T12:00',
          reminderMinutes: null,
          urgent: false,
          locationQuery: '无坐标神秘小巷',
          locationState: 'confirmed',
          resolvedLocation: { name: '无坐标神秘小巷' },
        }}
        locationContext={{ recentCities: [], frequentArea: '', savedPlaces: [] }}
        busy={false}
        onChange={() => undefined}
      />,
    )
    expect(document.querySelector('[data-testid="meteor-draft-location-nocoords"]')?.textContent).toBe('无地图坐标')
    await rDraft.unmount()

    // 2. Text-only task in MeteorTaskLocationCard shows external map search + 补全地图定位 and upgrades with road fallback.
    const taskId = await createTask({ title: '周日火锅店集合' })
    const rawVenue = '萍姐火锅·公路夜市(总店)（四川省成都市成华区玉双路9号3栋1层）'
    await setTaskLocation(taskId, { name: rawVenue })
    const task = (await db.tasks.get(taskId))!
    let upgradedLoc: TaskLocation | null = task.location as TaskLocation
    const rCard = await render(
      <MeteorTaskLocationCard task={task} value={upgradedLoc} onChange={(loc) => { upgradedLoc = loc }} readOnly={false} />,
    )
    expect(document.querySelector('[data-testid="meteor-detail-location-nocoords"]')?.textContent).toContain('未关联地图坐标')
    const extLink = document.querySelector<HTMLAnchorElement>('[data-testid="meteor-detail-location-external"]')!
    expect(extLink.href).toContain('https://uri.amap.com/search?keyword=')

    await click(document.querySelector('[data-testid="meteor-detail-location-locate"]')!)
    await waitFor(
      () => !!document.querySelector('[data-testid="meteor-detail-location-picker"]')?.textContent?.includes('附近道路定位 · 可点地图微调'),
      'Approximate fallback candidate shown',
    )
    const candBtn = document.querySelector<HTMLButtonElement>('[data-testid="meteor-detail-location-picker"] .mt-loc-cand')!
    await click(candBtn)
    expect(upgradedLoc).toEqual({
      name: '萍姐火锅·公路夜市(总店)',
      address: '四川省成都市成华区玉双路9号3栋1层',
      lat: 30.656219,
      lon: 104.096021,
    })
    await rCard.unmount()

    // 3. CSS contract: MapLibre attribution button exempt from 44px coarse clamp and non-repeating.
    const indexCss = readFileSync(resolve(__dirname, '../../index.css'), 'utf8')
    expect(indexCss).toContain('.ui-map .maplibregl-ctrl-attrib-button { min-height: 0; min-width: 0; }')
    expect(indexCss).toContain('background-repeat: no-repeat;')
  })
})

// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { act, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db, setMeta, useDatabase } from '../../lib/db'
import { publishEncryption } from '../../lib/e2ee'
import { planTrips, tripTiming } from '../../lib/meteorTravel'
import type { Place } from '../../lib/types'
import type { CaptureTask } from '../../meteor/parse'
import { click, flush, mockFetch, render, type, waitFor } from '../../ui/test-utils'
import { PlanningTravel } from './PlanningTravel'

const zone = 'Asia/Shanghai'
const day = '2026-12-24'
const home = { name: '会议楼', lat: 30.62, lon: 104.12 }
const there = { name: '图书馆', lat: 30.65, lon: 104.08 }
const first: CaptureTask = { title: '敏感标题 A', notes: '', project: '', due: `${day}T14:30`, durationMinutes: 30, resolvedLocation: home, fixedDate: true, reminderMinutes: null, urgent: false }
const next: CaptureTask = { ...first, title: '敏感标题 B', notes: '隐私备注', due: `${day}T15:15`, durationMinutes: 45, resolvedLocation: there, fixedDate: false, reminderMinutes: 10 }
const forecast = { source: 'amap', area: '武侯区', date: day, reportedAt: '2026-12-24T00:00:00Z', day: '晴', night: '多云', dayTemp: 12, nightTemp: 5 }
const props = { places: [] as Place[], existing: [], text: '规划行程', zone }
const show = (drafts: CaptureTask[]) => <PlanningTravel {...props} drafts={drafts} />
const button = (text: string) => [...document.querySelectorAll('button')].find(b => b.textContent?.includes(text))!
const calls: string[] = []
let seq = 0
beforeEach(async () => {
  useDatabase(`r33-planning-${seq++}`)
  await setMeta('mapsAvailable', true)
  calls.length = 0
  mockFetch((method, path, init) => {
    if (method !== 'POST' || !path.startsWith('/api/meteor/planning/')) return
    calls.push(`${path} ${init?.body}`)
    if (path.endsWith('weather')) return forecast
    if (path.endsWith('resolve')) return { source: 'amap', results: [{ ...there, address: '南门' }, { ...home, address: '北门' }] }
    const { mode } = JSON.parse(String(init?.body))
    return { source: 'amap', mode, minutes: mode === 'walking' ? 32 : 12, checkedAt: forecast.reportedAt }
  })
})
afterEach(() => { publishEncryption({ enabled: false }); vi.unstubAllGlobals() })

describe('planning weather and travel', () => {
  it('uses only points, compares transport, previews and undoes a draft without writing or re-fetching', async () => {
    function Review() {
      const [rows, set] = useState([first, next])
      return <PlanningTravel {...props} drafts={rows} onChange={(i, d) => set(rows.map((r, j) => i === j ? d : r))} />
    }
    const { container } = await render(<Review />)
    await waitFor(() => !!button('推迟到 15:40'))
    expect(container.textContent).toContain('步行预计迟到 17 分钟')
    expect(container.textContent).toContain('武侯区')
    expect(container.textContent).toContain('北京时间 12-24 08:00 发布')
    await click(button('打车'))
    expect(container.textContent).toContain('抵达后还剩 3 分钟')
    expect(container.textContent).toContain('15:12')
    await click(button('步行'))
    await click(button('推迟到 15:40'))
    expect(container.textContent).toContain('抵达后还剩 8 分钟')
    expect(container.textContent).toContain('预计 16:25 结束')
    await click(button('撤销改期'))
    expect(container.textContent).toContain('步行预计迟到 17 分钟')
    expect(calls).toHaveLength(3)
    expect(calls.join('')).not.toMatch(/敏感标题|隐私备注|图书馆|会议楼|行程/)
    expect(await db.tasks.count()).toBe(0)
  })

  it('resolves a destination only after a homonym is chosen, asks for a missing origin and can skip it', async () => {
    const { container } = await render(show([{ ...next, resolvedLocation: null, locationQuery: '校区' }]))
    await waitFor(() => !!button('南门'))
    expect(calls).toHaveLength(1)
    await click(button('南门'))
    await waitFor(() => container.textContent!.includes('武侯区'))
    expect(container.textContent).toContain('从哪里出发')
    await click(button('跳过'))
    expect(button('添加出发地')).toBeTruthy()
    expect(calls).toHaveLength(2)
    await click(button('添加出发地'))
    await type(container.querySelector('input')!, '30.66,104.1')
    await click(button('使用'))
    await waitFor(() => !!button('步行 32'))
    expect(container.textContent).toContain('建议 14:38 前出发')
    expect(container.textContent).not.toContain('迟到')
  })

  it('never queries online or hidden destinations and does not query an encrypted account', async () => {
    const r = await render(show([{ ...first, title: '视频会议' }, { ...next, locationState: 'off' }]))
    await flush()
    act(() => publishEncryption({ enabled: true }))
    await r.rerender(show([first, next]))
    await flush()
    expect(calls).toEqual([])
    expect(r.container.querySelector('.mt-trip')).toBeNull()
    await r.unmount()
  })

  it('discards the prior destination response even when the upstream ignores abort', async () => {
    let complete: ((res: Response) => void) | undefined
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      const { destination } = JSON.parse(String(init.body))
      if (destination.lat === home.lat) return new Promise<Response>(resolve => { complete = resolve })
      return Response.json(forecast)
    }))
    const r = await render(show([first]))
    await waitFor(() => !!complete)
    await r.rerender(show([next]))
    await waitFor(() => r.container.textContent!.includes('武侯区'))
    await act(async () => { complete!(Response.json({ ...forecast, area: '过期地点' })) })
    expect(r.container.textContent).toContain('武侯区')
    expect(r.container.textContent).not.toContain('过期地点')
  })

  it('allows cancellation, rejects a mismatched forecast and retries only on demand', async () => {
    let count = 0
    let signal: AbortSignal | null | undefined
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      count++
      if (count === 1) {
        signal = init.signal
        return new Promise<Response>((_resolve, reject) => signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))))
      }
      return Response.json(count === 2 ? { ...forecast, date: '2026-12-21' } : forecast)
    }))
    const { container } = await render(show([first]))
    await waitFor(() => !!signal)
    await click(button('停止'))
    expect(signal?.aborted).toBe(true)
    expect(container.textContent).toContain('天气查询已停止')
    await click(button('重新查询'))
    await waitFor(() => container.textContent!.includes('天气未核实'))
    expect(container.textContent).not.toContain('武侯区')
    expect(count).toBe(2)
    await click(button('重新查询'))
    await waitFor(() => container.textContent!.includes('武侯区'))
    expect(count).toBe(3)
  })

  it('can skip an ambiguous destination without sending a weather or route request', async () => {
    const r = await render(show([{ ...next, resolvedLocation: null, locationQuery: '校区' }]))
    await waitFor(() => !!button('南门'))
    await click(button('跳过此地点'))
    expect(r.container.textContent).toContain('重新选择目的地')
    expect(calls).toHaveLength(1)
  })

  it('does not infer a previous venue across long gaps or a call', () => {
    const late = { ...next, due: `${day}T19:00` }
    const call = { ...next, title: '视频会议', due: `${day}T15:05` }
    for (const drafts of [[first, late], [first, call, next]]) {
      const trips = planTrips(drafts, [], [], zone, '')
      expect(trips).toHaveLength(2)
      expect(trips.every(t => !t.origin && !t.previous)).toBe(true)
    }
  })

  it('uses the linked point and explicit departure, and never suggests moving a fixed, blocked or conflicting draft', () => {
    const place = { id: 'id', name: '西门', address: '', geo: { lat: 30.5, lon: 104 }, position: 0, created_at: 1, deleted_at: null, _clock: {} }
    const draft = { ...next, resolvedLocation: { ...there, place_id: place.id } }
    const trip = planTrips([first, draft], [], [place], zone, '从文化中心出发')[1]
    expect(trip.dest.point).toEqual(place.geo)
    expect(tripTiming(trip, 32, zone, first).suggested).toBeUndefined()
    const more = planTrips([first, next, { ...first, due: `${day}T16:00` }], [], [], zone, '')
    expect(tripTiming(more[0], 32, zone, next).suggested).toBeUndefined()
    expect(planTrips([next], [], [place], zone, '从西门出发')[0].origin?.point).toEqual(place.geo)
  })
})

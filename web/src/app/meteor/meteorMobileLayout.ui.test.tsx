// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { logicalToday } from '../../lib/dates'
import { useDatabase } from '../../lib/db'
import { setTaskLocation } from '../../lib/locations'
import { resetModuleState } from '../../lib/moduleState'
import { createTask, resetDeviceId } from '../../lib/ops'
import type { User } from '../../lib/types'
import { minWidthPx, mockFetch, render, waitFor } from '../../ui/test-utils'
import { navigate } from '../router'
import { Shell } from '../Shell'
import { METEOR_ONBOARDING_STORAGE_KEY, METEOR_ONBOARDING_VERSION } from './onboardingCopy'

const user: User = { id: 'u-layout', email: 'layout@example.com', name: '流星用户', role: 'owner', createdAt: 1 }
const originalMatchMedia = window.matchMedia
let dbSeq = 0

beforeEach(() => {
  resetModuleState()
  useDatabase(`meteor-mobile-layout-${Date.now()}-${dbSeq++}`)
  resetDeviceId()
  localStorage.clear()
  sessionStorage.clear()
  localStorage.setItem(METEOR_ONBOARDING_STORAGE_KEY, String(METEOR_ONBOARDING_VERSION))
  vi.stubEnv('VITE_METEOR_STABLE', '1')
  vi.stubEnv('VITE_METEOR_DESKTOP', '1')
  vi.stubEnv('VITE_METEOR_PHONE', '1')
  window.matchMedia = ((q: string) => ({
    matches: minWidthPx(q) <= 390,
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
  document.documentElement.style.removeProperty('--ot-text-scale')
  window.matchMedia = originalMatchMedia
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('Meteor mobile overflow lock & Dynamic Type row typography', () => {
  it('renders long location chips and Dynamic Type titles inside bounded Today rows', async () => {
    mockFetch(() => ({}))
    document.documentElement.style.setProperty('--ot-text-scale', '1.35')
    const today = logicalToday()

    await createTask({ title: '初一21班生物（第7节）', due: { date: today, time: '13:50' } })
    const hotpotId = await createTask({ title: '周日火锅店集合', due: { date: today, time: '11:30' } })
    await setTaskLocation(hotpotId, { name: '萍姐火锅·公路夜市(总店)（四川省成都市成华区玉双路9号3栋1层）' })

    navigate({ view: 'today' })
    const view = await render(<Shell user={user} onLogout={() => {}} />)
    await waitFor(() => !!view.container.querySelector('.mt-place > span'))

    const placeSpan = view.container.querySelector('.mt-place > span')
    expect(placeSpan?.textContent).toBe('萍姐火锅·公路夜市(总店)（四川省成都市成华区玉双路9号3栋1层）')
    const titles = [...view.container.querySelectorAll('.mt-words > strong')].map((n) => n.textContent)
    expect(titles).toContain('初一21班生物（第7节）')
    expect(titles).toContain('周日火锅店集合')
    view.unmount()
  })

  it('locks horizontal overflow on Meteor scrollers and keeps row title typography in px without text-wrap:pretty', () => {
    const meteorCss = readFileSync(resolve(__dirname, 'meteor.css'), 'utf8')
    const desktopCss = readFileSync(resolve(__dirname, 'desktop.css'), 'utf8')

    expect(meteorCss).toMatch(/\.meteor-ui\.mt-page\{[^}]*overflow-x:hidden/)
    expect(meteorCss).toMatch(/\.meteor-ui \.mt-item\{[^}]*overflow:hidden/)
    expect(meteorCss).toMatch(/\.meteor-ui \.mt-meta\{[^}]*width:100%;max-width:100%;min-width:0;font-size:12px/)
    const titleRule = meteorCss.match(/\.meteor-ui \.mt-words>strong\{([^}]*)\}/)?.[1] ?? ''
    expect(titleRule).toContain('font-size:15.5px')
    expect(titleRule).not.toContain('1rem')
    expect(titleRule).not.toContain('text-wrap:pretty')

    expect(desktopCss).toMatch(/\[data-meteor-workspace\] \[data-main-scroller\]:not\(\[data-scroll-x\]\)\{overflow-x:hidden\}/)
    expect(desktopCss).toMatch(/\.meteor-ui \.mt-place>svg\{flex:none\}/)
    expect(desktopCss).toMatch(/\.meteor-ui \.mt-place>span[^{]*\{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap\}/)
  })
})

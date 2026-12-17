// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../../lib/db'
import { look, colors } from '../../lib/meteorLook'
import { resetDeviceId } from '../../lib/ops'
import type { User } from '../../lib/types'
import { click, key, render, waitFor } from '../../ui/test-utils'
import { AppearanceProvider } from '../AppearanceProvider'
import { buildEntries } from '../palette'
import { anchorTarget, searchSettingsRanked, visibleEntries } from '../settingsIndex'
import { groupedSections, resolveSection } from '../settingsSections'
import { MeteorAppearance } from './Appearance'
import { workspaceSettings } from './appearanceSettings'
import { useWorkspaceLook } from './Elements'
import { AccentChoices, ModeChoices } from './LookControls'

const user = { id: 'viewer', name: 'Test', role: 'member' } as User
const desktop = workspaceSettings({ wide: true, pointer: true, sound: true, zoom: false, vibration: false })
const phone = workspaceSettings({ wide: false, pointer: false, sound: false, zoom: true, vibration: true })

beforeEach(async () => {
  await db.delete()
  await db.open()
  resetDeviceId()
  localStorage.clear()
})

describe('Meteor appearance settings', () => {
  it('publishes exactly the available rows in Settings and Commands, leaving standard navigation intact', () => {
    for (const settings of [phone, desktop]) {
      const entries = visibleEntries(user, settings).filter(e => e.section === 'appearance')
      expect(entries).toEqual(settings.entries)
      const commands = buildEntries({ tasks: [], projects: [], labels: [], views: [], user, meteor: settings })
        .filter(e => e.key.startsWith('setting:appearance:'))
      expect(commands).toHaveLength(entries.length)
      expect(buildEntries({ tasks: [], projects: [], labels: [], views: [], user, meteor: settings })
        .filter(e => e.kind === 'settings' && (e.label + (e.secondary ?? '')).includes('文字大小'))).toHaveLength(1)
      for (const e of entries) {
        expect(commands.find(c => c.key.endsWith(':' + e.rowKey))?.label).toContain(e.label)
        const hit = searchSettingsRanked(e.label, user, settings).find(h => h.entry.anchor === e.anchor)
        expect(hit?.entry.page).toBe(e.page)
        expect(hit?.pageLabel).toBe(settings.section.pages?.find(p => p.id === e.page)?.label)
      }
      expect(commands.some(c => /sidebar|customThemes|:themes/.test(c.key))).toBe(false)
      expect(groupedSections(user, settings.section)[0].sections).toContain(settings.section)
      expect(resolveSection(user, 'appearance', settings.section)).toBe(settings.section)
    }
    expect(visibleEntries(user).some(e => e.cardId === 'sidebar')).toBe(true)
    expect(visibleEntries(user).some(e => e.rowKey === 'customThemes')).toBe(true)
    expect(resolveSection(user, 'appearance')).not.toBe(desktop.section)
  })

  it('retains old links and maps moved list options to their new row', () => {
    expect(anchorTarget(user, 'appearance', 'appearance-density', desktop)).toEqual({ section: 'appearance', page: 'layout', anchor: 'appearance-density' })
    expect(anchorTarget(user, 'appearance', 'appearance-density')?.page).toBe('theme')
    expect(anchorTarget(user, 'appearance', 'appearance-your-themes', desktop)).toEqual({ section: 'appearance', page: 'theme' })
    expect(anchorTarget(user, 'appearance', 'sidebar-counts', phone)).toEqual({ section: 'appearance', page: 'layout' })
  })

  it('offers touch and feedback choices only when present, with wide window and pointer commands independent', async () => {
    expect(phone.entries.map(e => e.rowKey)).toContain('zoom')
    expect(phone.entries.map(e => e.rowKey)).toContain('haptics')
    expect(phone.entries.some(e => ['open', 'click', 'completionSound'].includes(e.rowKey))).toBe(false)
    expect(desktop.entries.some(e => ['haptics', 'zoom'].includes(e.rowKey))).toBe(false)
    const tablet = workspaceSettings({ wide: true, pointer: false, sound: false, zoom: true, vibration: false })
    expect(tablet.entries.some(e => e.rowKey === 'open')).toBe(true)
    expect(tablet.entries.some(e => e.rowKey === 'click')).toBe(false)
    for (const settings of [desktop, phone]) {
      for (const page of ['theme', 'layout']) {
        const r = await render(<MeteorAppearance settings={settings} page={page} />)
        const ids = [...r.container.querySelectorAll('[data-setting-row]')].map(el => el.id)
        expect(ids).toEqual(settings.entries.filter(e => e.page === page).map(e => e.anchor))
        expect(r.container.querySelector('[data-theme-tile], #sidebar-destinations, #sidebar-counts, [data-customize-themes]')).toBeNull()
        await r.unmount()
      }
    }
    expect(await db.outbox.count()).toBe(0)
  })

  it('shares the visible mode and accent with the profile, keeps the backdrop on device, and preserves legacy data', async () => {
    const stored = { id: 'me', sidebar_order: 'today,inbox', sidebar_counts: 'all', theme_accent: 'violet', theme_accent_custom: colors[3], theme_mode: 'light', theme_light: 'builtin:catppuccin-latte' }
    await db.userPrefs.put(stored as never)
    function Profile() {
      const theme = useWorkspaceLook()
      return <aside><AccentChoices theme={theme} /><ModeChoices theme={theme} /></aside>
    }
    const r = await render(<AppearanceProvider meteor><Profile /><MeteorAppearance settings={desktop} page="theme" /></AppearanceProvider>)
    const find = (q: string) => r.container.querySelector<HTMLElement>(q)!
    await waitFor(() => document.body.dataset.meteorMode === 'light')
    expect(document.documentElement.hasAttribute('data-ot-theme')).toBe(false)
    expect(document.body.style.getPropertyValue('--mt-accent')).toBe(colors[0])
    expect(await db.outbox.count()).toBe(0)
    await click(find('#appearance-sky [role=switch]'))
    await waitFor(() => document.body.dataset.meteorSky === 'off')
    expect(look.get().sky).toBe(false)
    expect(find('.mt-look-preview img')).toBeNull()
    expect(await db.outbox.count()).toBe(0)
    await click(find('#appearance-theme [aria-label="绿色"]'))
    await waitFor(async () => (await db.userPrefs.get('me'))?.theme_accent_custom === colors[2])
    expect(find('aside [aria-label="绿色"]').getAttribute('aria-pressed')).toBe('true')
    expect(document.body.style.getPropertyValue('--mt-accent')).toBe(colors[2])
    await click(find('aside .mt-segment button:last-child'))
    await waitFor(() => find('#appearance-mode .mt-segment button:last-child').getAttribute('aria-pressed') === 'true')
    expect(document.body.dataset.meteorMode).toBe('dark')
    expect(await db.userPrefs.get('me')).toMatchObject({ ...stored, theme_mode: 'dark', theme_accent: 'custom', theme_accent_custom: colors[2] })
    await r.unmount()
  })

  it('writes density, row layout and detail mode using the existing preferences and keyboard controls', async () => {
    const r = await render(<MeteorAppearance settings={desktop} page="layout" />)
    const first = (id: string) => r.container.querySelector<HTMLElement>('#' + id + ' [role=radio]')!
    await key(first('appearance-density'), 'ArrowRight')
    await key(first('appearance-rows'), 'ArrowRight')
    await key(first('task-open'), 'End')
    await waitFor(async () => (await db.userPrefs.get('me'))?.task_open === 'dialog')
    expect(await db.userPrefs.get('me')).toMatchObject({ density: 'compact', row_layout: 'detailed', task_open: 'dialog' })
    expect(await db.outbox.count()).toBe(3)
    await r.unmount()
  })
})

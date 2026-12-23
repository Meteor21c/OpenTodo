// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { click, render, type, waitFor } from '../../ui/test-utils'
import { db, useDatabase } from '../../lib/db'
import { readMeteorPrefs, writeMeteorPrefs } from '../../lib/meteorPrefs'
import {
  createUrgentPush,
  needsReminderGuide,
  readUrgentPush,
  setDeviceAcceptUrgent,
} from '../../lib/meteorReminders'
import { createProject, createTask, getDeviceId, mutate, resetDeviceId } from '../../lib/ops'
import { addReminder } from '../../lib/reminders'
import type { CaptureTask } from '../../meteor/parse'
import CollabUrgentToggle from './CollabUrgentToggle'
import DraftReminderBar from './DraftReminderBar'
import ReminderDeviceSection from './ReminderDeviceSection'
import ReminderGuideModal from './ReminderGuideModal'
import ReminderHealthCard from './ReminderHealthCard'
import ReminderSyncHost from './ReminderSyncHost'
import { USER_PREFS_ID } from '../../lib/userPrefs'
import type { User } from '../../lib/types'

let seq = 0
const user: User = { id: 'u2', email: 'member@example.com', name: '李同学', role: 'member', createdAt: 1 }

beforeEach(() => {
  localStorage.clear()
  useDatabase('meteor-rem-ui-' + Date.now() + '-' + seq++)
  resetDeviceId()
})

afterEach(() => {
  delete window.opentodoShell
  delete window.meteorDesktop
  vi.restoreAllMocks()
})

describe('R23 reminder UI components', () => {
  it('toggles undated task reminder inline to now+1h, warns on 0 eligible urgent receivers, and lets shared tasks pick urgent push', async () => {
    await db.meta.put({ key: 'userId', value: 'u1' })
    const now = Date.parse('2030-12-21T05:10:00Z') // 13:10 Asia/Shanghai
    let current: CaptureTask = {
      title: '准备复试',
      notes: '',
      project: '学习',
      due: '',
      zone: 'Asia/Shanghai',
      projectId: 'p-shared',
      shared: true,
      reminderMinutes: null,
      urgent: false,
    }
    const modeCalls: string[] = []
    const guideCalls: string[] = []

    const mount = () => render(
      <DraftReminderBar
        task={current}
        userId="u1"
        now={now}
        busy={false}
        onChange={(patch) => { current = { ...current, ...patch } }}
        onSelectMode={(m) => modeCalls.push(m)}
        onOpenGuide={(v, m) => guideCalls.push(`${v}:${m ?? ''}`)}
      />,
    )

    const r = await mount()
    const urgentBtn = [...r.container.querySelectorAll('button')].find((b) => b.textContent?.includes('紧急闹钟'))!
    await click(urgentBtn)

    expect(current.urgent).toBe(true)
    expect(current.reminderAt).toBe('2030-12-21T14:10')
    expect(modeCalls).toEqual(['urgent'])

    await r.rerender(
      <DraftReminderBar
        task={current}
        userId="u1"
        now={now}
        busy={false}
        onChange={(patch) => { current = { ...current, ...patch } }}
        onSelectMode={(m) => modeCalls.push(m)}
        onOpenGuide={(v, m) => guideCalls.push(`${v}:${m ?? ''}`)}
      />,
    )
    expect(r.container.textContent).toContain('目前没有可接收紧急闹钟的设备')

    const helpBtn = [...r.container.querySelectorAll('button')].find((b) => b.textContent?.includes('说明与权限'))!
    await click(helpBtn)
    expect(guideCalls).toEqual(['guide:urgent'])

    const pushBtn = [...r.container.querySelectorAll('[data-testid="meteor-draft-collab-push"] button')]
      .find((b) => b.textContent?.includes('紧急推送'))!
    await click(pushBtn)
    expect(current.collabUrgentPush).toBe(true)
    await r.unmount()
  })

  it('shows mode guide with immediate permanent dismiss and switches to self-service platform tutorial', async () => {
    const closes: boolean[] = []
    const r = await render(
      <ReminderGuideModal initialView="guide" mode="urgent" onClose={(perm) => closes.push(perm)} />,
    )
    expect(document.body.textContent).toContain('紧急闹钟模式说明')
    expect(document.body.textContent).toContain('至少打开一次目标客户端')

    const tutorialBtn = [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('查看自助开启教程'))!
    await click(tutorialBtn)
    expect(document.body.textContent).toContain('本机提醒与后台权限开启教程')

    const iosTab = [...document.querySelectorAll('[role="tab"]')].find((b) => b.textContent?.includes('iPhone 手机'))!
    await click(iosTab)
    expect(document.body.textContent).toContain('iOS 26')

    const backBtn = [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('返回模式说明'))!
    await click(backBtn)

    const neverBtn = [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('知悉且本机不再提示'))!
    expect(neverBtn.hasAttribute('disabled')).toBe(false)
    await click(neverBtn)
    expect(closes).toEqual([true])
    expect(needsReminderGuide('u1', 'urgent')).toBe(true) // caller persists
    await r.unmount()
  })

  it('manages per-device acceptUrgent (default off) and custom device rename in ReminderDeviceSection', async () => {
    await db.meta.put({ key: 'userId', value: 'u1' })
    window.opentodoShell = { bridge: 1, platform: 'desktop', app: '2.2.2', capabilities: ['reminders'] }
    const did = await getDeviceId()

    const r = await render(<ReminderDeviceSection />)
    await waitFor(() => !!r.container.querySelector('[data-testid="meteor-device-registry"] li'))

    const sw = r.container.querySelector('[role="switch"]') as HTMLButtonElement
    expect(sw.getAttribute('aria-checked')).toBe('false')
    await click(sw)
    await waitFor(() => sw.getAttribute('aria-checked') === 'true')

    const input = r.container.querySelector('input[aria-label="本机设备名称"]') as HTMLInputElement
    await type(input, '办公室 Mac')
    const saveBtn = [...r.container.querySelectorAll('button')].find((b) => b.textContent?.includes('保存名称'))!
    await click(saveBtn)

    await waitFor(async () => readMeteorPrefs(await db.userPrefs.get(USER_PREFS_ID)).devices[did]?.name === '办公室 Mac')
    const saved = readMeteorPrefs(await db.userPrefs.get(USER_PREFS_ID)).devices[did]
    expect(saved).toMatchObject({ name: '办公室 Mac', acceptUrgent: true })
    await r.unmount()
  })

  it('toggles shared-project urgent push in task detail without deleting existing personal alarms on revert', async () => {
    await db.meta.put({ key: 'userId', value: 'u1' })
    const pid = await createProject({ name: '产品团队' })
    await db.memberships.put({ projectId: pid, role: 'owner', ownerId: 'u1', members: [] })
    const tid = await createTask({ title: '版本评审', project_id: pid })
    const personalRemId = await addReminder(tid, { kind: 'absolute', fire_at: Date.parse('2030-12-22T06:00:00Z'), urgent: true })

    const r = await render(<CollabUrgentToggle task={(await db.tasks.get(tid))!} />)
    await waitFor(() => !!r.container.querySelector('[data-testid="meteor-collab-urgent-toggle"]'))
    const urgentBtn = [...r.container.querySelectorAll('button')].find((b) => b.textContent?.includes('紧急推送'))!
    await click(urgentBtn)
    await waitFor(async () => !!readUrgentPush(await db.tasks.get(tid)))

    await r.rerender(<CollabUrgentToggle task={(await db.tasks.get(tid))!} />)
    const normalBtn = [...r.container.querySelectorAll('button')].find((b) => b.textContent?.includes('普通通知'))!
    await click(normalBtn)
    await waitFor(async () => !readUrgentPush(await db.tasks.get(tid)))

    expect(await db.reminders.get(personalRemId)).toMatchObject({ id: personalRemId, urgent: true, deleted_at: null })
    await r.unmount()
  })

  it('prompts collaborator with multi-project urgent push selection and adds chosen personal urgent alarms', async () => {
    await db.meta.put({ key: 'userId', value: user.id })
    window.opentodoShell = { bridge: 1, platform: 'desktop', app: '2.2.2', capabilities: ['reminders'] }

    const p1 = await createProject({ name: '研发组' })
    const p2 = await createProject({ name: '设计组' })
    await db.memberships.put({ projectId: p1, role: 'editor', ownerId: 'u1', members: [{ userId: 'u1', name: '王组长', email: 'w@example.com', role: 'owner' }] })
    await db.memberships.put({ projectId: p2, role: 'editor', ownerId: 'u1', members: [{ userId: 'u1', name: '王组长', email: 'w@example.com', role: 'owner' }] })
    const t1 = await createTask({ title: '上线评审', project_id: p1, due: { date: '2030-12-22', time: '14:00', tz: 'Asia/Shanghai' } })
    const t2 = await createTask({ title: '设计走查', project_id: p2 })
    await mutate('task', t1, { urgent_push: createUrgentPush('u1', Date.now() - 2000) })
    await mutate('task', t2, { urgent_push: createUrgentPush('u1', Date.now() - 1000) })

    const r = await render(<ReminderSyncHost user={user} />)
    await waitFor(() => !!document.querySelector('[data-testid="meteor-collab-push-dialog"]'))
    expect(document.body.textContent).toContain('研发组')
    expect(document.body.textContent).toContain('设计组')
    expect(document.body.textContent).toContain('添加（已选 2 项）')

    // Uncheck one item, then add only the remaining item.
    const boxes = [...document.querySelectorAll('[data-testid="meteor-collab-push-dialog"] input[type="checkbox"]')] as HTMLInputElement[]
    await click(boxes[1])
    expect(document.body.textContent).toContain('添加（已选 1 项）')

    const addBtn = [...document.querySelectorAll('[data-testid="meteor-collab-push-dialog"] button')].find((b) => b.textContent?.includes('添加（已选 1 项）'))!
    await click(addBtn)

    await waitFor(() => !document.querySelector('[data-testid="meteor-collab-push-dialog"]'))
    const createdRems = await db.reminders.toArray()
    expect(createdRems).toHaveLength(1)
    expect(createdRems[0].urgent).toBe(true)
    await r.unmount()
  })

  it('shows non-blocking arrived urgent reminders notice on an opted-in device', async () => {
    await db.meta.put({ key: 'userId', value: user.id })
    window.opentodoShell = { bridge: 1, platform: 'desktop', app: '2.2.2', capabilities: ['reminders'] }
    await setDeviceAcceptUrgent(user.id, true, { platform: 'mac', appVersion: '2.2.2' })
    const tid = await createTask({ title: '早间例会' })
    const future = Date.now() + 2 * 3_600_000
    await db.reminders.put({
      id: 'rem-from-phone',
      task_id: tid,
      kind: 'absolute',
      offset_minutes: null,
      fire_at: future,
      delivered_at: null,
      dismissed_at: null,
      created_at: Date.now() - 1000,
      deleted_at: null,
      urgent: true,
      only_device: '',
      _clock: { created_at: { ts: 1, device: 'other-phone' }, urgent: { ts: 1, device: 'other-phone' } },
    })

    // Ensure prefs still holds our device with acceptUrgent = true.
    const prefs = readMeteorPrefs(await db.userPrefs.get(USER_PREFS_ID))
    await writeMeteorPrefs(prefs)

    const r = await render(<ReminderSyncHost user={user} />)
    await waitFor(() => !!document.querySelector('[data-testid="meteor-urgent-arrived-dialog"]'))
    expect(document.body.textContent).toContain('早间例会')

    const gotIt = [...document.querySelectorAll('[data-testid="meteor-urgent-arrived-dialog"] button')].find((b) => b.textContent?.includes('知道了'))!
    await click(gotIt)
    await waitFor(() => !document.querySelector('[data-testid="meteor-urgent-arrived-dialog"]'))
    await act(async () => { await r.unmount() })
  })

  it('detects disabled urgent alarm / notifications in ReminderHealthCard, shows risk hint, and enables in one tap', async () => {
    await db.meta.put({ key: 'userId', value: user.id })
    window.opentodoShell = { bridge: 1, platform: 'ios', app: '1.21.1', capabilities: ['reminders'] }
    const did = await getDeviceId()

    const r = await render(<ReminderHealthCard userId={user.id} variant="hub" />)
    await waitFor(() => !!r.container.querySelector('[data-testid="meteor-reminder-health-hub"]'))
    const card = r.container.querySelector('[data-testid="meteor-reminder-health-hub"]')!
    expect(card.classList.contains('is-warn')).toBe(true)
    expect(card.textContent).toContain('紧急闹钟：未开启')
    expect(card.textContent).toContain('未开启影响')

    // One-tap enable urgent alarm on this device
    const enableBtn = card.querySelector<HTMLButtonElement>('[data-testid="meteor-health-enable-urgent"]')!
    expect(enableBtn).toBeTruthy()
    await click(enableBtn)

    await waitFor(async () => readMeteorPrefs(await db.userPrefs.get(USER_PREFS_ID)).devices[did]?.acceptUrgent === true)
    await waitFor(() => card.classList.contains('is-ready'))
    expect(card.textContent).toContain('本机通知与紧急闹钟接收已开启')

    // Still accessible in Lists via inline Quick Settings drawer to toggle off/on anytime
    const drawerBtn = card.querySelector<HTMLButtonElement>('[data-testid="meteor-health-toggle-drawer"]')!
    await click(drawerBtn)
    await waitFor(() => !!card.querySelector('[data-testid="meteor-reminder-quick-drawer"]'))
    const urgentSw = card.querySelector<HTMLButtonElement>('[data-testid="meteor-quick-urgent-switch"]')!
    expect(urgentSw.getAttribute('aria-checked')).toBe('true')

    await r.unmount()
  })

  it('keeps relative presets, custom duration and absolute reminder time bidirectionally synced on timed tasks', async () => {
    await db.meta.put({ key: 'userId', value: 'u1' })
    const now = Date.parse('2026-12-23T13:10:00Z')
    let current: CaptureTask = {
      title: '乘高铁前往重庆北',
      notes: '',
      project: '生活',
      due: '2026-12-31T10:23',
      zone: 'Asia/Shanghai',
      reminderMinutes: 10,
      urgent: true,
    }

    const r = await render(
      <DraftReminderBar
        task={current}
        userId="u1"
        now={now}
        busy={false}
        onChange={(patch) => { current = { ...current, ...patch } }}
        onSelectMode={() => {}}
        onOpenGuide={() => {}}
      />,
    )
    const rerenderBar = () => r.rerender(
      <DraftReminderBar
        task={current}
        userId="u1"
        now={now}
        busy={false}
        onChange={(patch) => { current = { ...current, ...patch } }}
        onSelectMode={() => {}}
        onOpenGuide={() => {}}
      />,
    )
    const offsetSelect = () =>
      r.container.querySelector<HTMLSelectElement>('[data-testid="meteor-reminder-offset-select"]')!
    const pickOffset = async (val: string) => {
      await act(async () => {
        const el = offsetSelect()
        el.value = val
        el.dispatchEvent(new Event('change', { bubbles: true }))
      })
    }

    // Initial state mirrors the screenshot: 10:23 task with 10m lead => 10:13
    expect(offsetSelect().value).toBe('10')
    expect(r.container.querySelector<HTMLInputElement>('input[type="time"]')?.value).toBe('10:13')
    expect(r.container.querySelector('[data-testid="meteor-reminder-offset-custom"]')).toBeNull()

    // Dropdown presets update absolute date/time immediately
    await pickOffset('30')
    expect(current.reminderAt).toBe('2026-12-31T09:53')
    await rerenderBar()
    expect(offsetSelect().value).toBe('30')

    await pickOffset('300')
    expect(current.reminderAt).toBe('2026-12-31T05:23')
    await rerenderBar()

    await pickOffset('1440')
    expect(current.reminderAt).toBe('2026-12-30T10:23')
    await rerenderBar()
    expect(r.container.querySelector<HTMLInputElement>('input[type="date"]')?.value).toBe('2026-12-30')

    // Editing absolute date/time syncs dropdown back to matching preset
    const dateInput = r.container.querySelector<HTMLInputElement>('input[type="date"]')!
    const timeInput = r.container.querySelector<HTMLInputElement>('input[type="time"]')!
    await type(dateInput, '2026-12-31')
    await rerenderBar()
    await type(timeInput, '09:23')
    await rerenderBar()
    await waitFor(() => offsetSelect().value === '60')

    // Custom option opens inline duration inputs and updates absolute time
    await pickOffset('custom')
    await waitFor(() => !!r.container.querySelector('[data-testid="meteor-reminder-offset-custom"]'))
    const amountInput = r.container.querySelector<HTMLInputElement>('[data-testid="meteor-reminder-offset-custom"] input[type="number"]')!
    const unitSelect = r.container.querySelector<HTMLSelectElement>('[data-testid="meteor-reminder-offset-custom"] select')!
    await type(amountInput, '2')
    await act(async () => {
      unitSelect.value = 'hour'
      unitSelect.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await rerenderBar()
    expect(current.reminderAt).toBe('2026-12-31T08:23')
    expect(offsetSelect().value).toBe('custom')
    expect(offsetSelect().selectedOptions[0]?.textContent).toContain('提前 2 小时')

    // Editing absolute time to non-preset keeps custom synced with new duration
    await type(r.container.querySelector<HTMLInputElement>('input[type="time"]')!, '09:38')
    await rerenderBar()
    await waitFor(() => r.container.querySelector<HTMLInputElement>('[data-testid="meteor-reminder-offset-custom"] input[type="number"]')?.value === '45')

    // Absolute time after scheduled instant shows late option cleanly
    await type(r.container.querySelector<HTMLInputElement>('input[type="time"]')!, '10:30')
    await rerenderBar()
    await waitFor(() => offsetSelect().value === 'late')
    expect(offsetSelect().selectedOptions[0]?.textContent).toBe('晚于日程 7 分钟')

    // All-day task hides relative offset row
    current = { ...current, due: '2026-12-31', reminderAt: '2026-12-31T09:00' }
    await rerenderBar()
    expect(r.container.querySelector('[data-testid="meteor-reminder-offset-sync"]')).toBeNull()

    await r.unmount()
  })
})

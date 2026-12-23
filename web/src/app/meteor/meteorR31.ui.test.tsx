// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addDaysISO, logicalToday } from '../../lib/dates'
import { db, useDatabase } from '../../lib/db'
import { setDemo } from '../../lib/demo'
import { schedule } from '../../lib/meteorAgenda'
import {
  buildGroupedCalendarSelection,
  executeCalendarWorkflow,
  meteorCalendarSelection,
  planCalendarAgentRequest,
  rollbackCalendarWorkflow,
} from '../../lib/meteorCalendarAgent'
import { saveCapture } from '../../lib/meteorCapture'
import { createTask, resetDeviceId } from '../../lib/ops'
import { addReminder } from '../../lib/reminders'
import { setCurrentUserId } from '../../lib/sharing'
import { parseCapture, type CaptureTask } from '../../meteor/parse'
import { click, minWidthPx, render, waitFor } from '../../ui/test-utils'
import BatchRecurrenceBar from './BatchRecurrenceBar'
import MeteorCalendarView from './MeteorCalendarView'
import { MeteorPhotoStrip } from './MeteorPhotoStrip'
import MeteorTaskDetail from './MeteorTaskDetail'

const USER_ID = 'u-r31'
let seq = 0
const origMatchMedia = window.matchMedia

async function selectValue(el: HTMLSelectElement, value: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!
    setter.call(el, value)
    el.dispatchEvent(new Event('change', { bubbles: true }))
  })
}

describe('R31: multimodal image capture, repeating timetables, relative reminders & agent batch recurrence', () => {
  beforeEach(async () => {
    useDatabase(`meteor-r31-${Date.now()}-${seq++}`)
    resetDeviceId()
    localStorage.clear()
    sessionStorage.clear()
    setDemo(null)
    await setCurrentUserId(USER_ID)
    vi.stubEnv('VITE_METEOR_STABLE', '1')
    vi.stubEnv('VITE_METEOR_DESKTOP', '1')
    vi.stubEnv('VITE_METEOR_PHONE', '1')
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
    meteorCalendarSelection.set({
      selectedDays: [],
      selectedTaskIds: [],
      boxMode: 'day',
      multiSelectMode: false,
      visibleFrom: '',
      visibleTo: '',
    })
  })

  afterEach(() => {
    window.matchMedia = origMatchMedia
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('saves repeating timetable courses as single series rows with relative reminders (never one-shot absolute)', async () => {
    const drafts: CaptureTask[] = [
      {
        title: '物理实验（单周）',
        notes: '实验楼 201',
        project: '学习',
        due: '2026-09-09T14:00',
        recurrence: 'every 2 weeks on wednesday',
        weekParity: 'odd',
        zone: 'Asia/Shanghai',
        reminderMinutes: 15,
        urgent: true,
      },
      {
        title: '形势与政策（双周）',
        notes: '二教 105',
        project: '学习',
        due: '2026-09-16T14:00',
        recurrence: 'every 2 weeks on wednesday',
        weekParity: 'even',
        zone: 'Asia/Shanghai',
        reminderMinutes: 15,
        urgent: false,
      },
    ]

    let revised = drafts
    const { container } = await render(
      <BatchRecurrenceBar tasks={drafts} busy={false} onRevise={(next) => { revised = next }} />,
    )
    const btn8 = [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('启用 8 周'))
    expect(btn8).toBeTruthy()
    await click(btn8!)

    expect(revised).toHaveLength(2)
    expect(revised[0].due).toBe('2026-09-09T14:00')
    expect(revised[1].due).toBe('2026-09-16T14:00')
    expect(revised[0].recurrence).toBe('every 2 weeks on wednesday until 2026-11-01')
    expect(revised[1].recurrence).toBe('every 2 weeks on wednesday until 2026-11-01')

    await saveCapture(revised)
    const savedTasks = (await db.tasks.toArray()).filter((t) => !t.deleted_at)
    expect(savedTasks).toHaveLength(2)
    const savedRems = (await db.reminders.toArray()).filter((r) => !r.deleted_at)
    expect(savedRems).toHaveLength(2)
    for (const r of savedRems) {
      expect(r.kind).toBe('relative')
      expect(r.offset_minutes).toBe(-15)
    }
    expect(savedRems.some((r) => r.urgent === true)).toBe(true)
  })

  it('returns imagesUnsupported on HTTP 422 and displays the switch-model banner while keeping photos intact', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        if (url.includes('/api/meteor/parse')) {
          return new Response(
            JSON.stringify({ error: { code: 'images_unsupported', message: 'no vision' } }),
            { status: 422, headers: { 'Content-Type': 'application/json' } },
          )
        }
        return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } })
      }),
    )

    const res = await parseCapture({
      text: '导入课表',
      images: [{ media_type: 'image/jpeg', data: '/9j/AA==' }],
      projects: ['学习'],
      autoClassify: true,
      defaultMinutes: 15,
      defaultUrgent: false,
      useAI: true,
      zone: 'Asia/Shanghai',
    })
    expect(res.imagesUnsupported).toBe(true)
    expect(res.tasks).toEqual([])

    const { container } = await render(
      <MeteorPhotoStrip
        photos={[{ id: 'p1', mediaType: 'image/jpeg', data: '/9j/AA==', bytes: 100, width: 400, height: 300, preview: '' }]}
        busy={false}
        imagesUnsupported
        onRemove={vi.fn()}
        onClearAll={vi.fn()}
      />,
    )
    expect(container.querySelector('[data-testid="meteor-vision-unsupported"]')).not.toBeNull()
    expect(container.querySelector('[data-testid="meteor-switch-model-btn"]')?.textContent).toContain('去更换模型')
    expect(container.querySelector('[role="list"][aria-label="已添加 1 张图片"]')).not.toBeNull()
  })

  it('projects weekly & biweekly occurrences on MeteorCalendarView and Today without creating duplicate DB rows', async () => {
    // Anchor in next month's first Monday so every weekly & biweekly occurrence is strictly in the future
    // regardless of the machine's current date.
    const today = logicalToday()
    const baseYear = Number(today.slice(0, 4)) + 1
    // Find the first Monday of Jan (baseYear)
    let firstMon = `${baseYear}-01-01`
    while ((new Date(`${firstMon}T12:00:00Z`).getUTCDay() || 7) !== 1) firstMon = addDaysISO(firstMon, 1)
    const firstWed = addDaysISO(firstMon, 2)
    const monthEnd = `${baseYear}-01-31`

    await createTask({
      title: '高等数学',
      due: { date: firstMon, time: '08:00', tz: 'Asia/Shanghai' },
      recurrence: `every monday until ${monthEnd}`,
    })
    await createTask({
      title: '物理实验（单周）',
      due: { date: firstWed, time: '14:00', tz: 'Asia/Shanghai' },
      recurrence: `every 2 weeks on wednesday until ${monthEnd}`,
    })

    const allTasks = await db.tasks.toArray()
    expect(allTasks).toHaveLength(2)

    const week2Mon = addDaysISO(firstMon, 7)
    const week2Wed = addDaysISO(firstWed, 7)
    const week3Mon = addDaysISO(firstMon, 14)
    const week3Wed = addDaysISO(firstWed, 14)

    // Today agenda schedule marks future occurrences in that month and projects Week 3 Monday
    const week3Agenda = schedule(allTasks, week3Mon, firstMon, 'Asia/Shanghai', false)
    expect(week3Agenda.marked.has(week2Mon)).toBe(true)
    expect(week3Agenda.marked.has(week3Mon)).toBe(true)
    expect(week3Agenda.marked.has(week3Wed)).toBe(true) // biweekly Wed Week 3
    expect(week3Agenda.marked.has(week2Wed)).toBe(false) // biweekly skips Week 2 Wed
    expect(week3Agenda.open.some((r) => r.task.title === '高等数学' && r.projected)).toBe(true)

    const { container } = await render(<MeteorCalendarView date={firstMon} />)
    await waitFor(
      () => container.querySelectorAll('[data-cal-projected="1"]').length >= 4,
      'projected calendar chips',
    )
    expect((await db.tasks.toArray()).length).toBe(2)
  })

  it('batch-updates recurrence & reminders via Calendar Agent (including projected-day selection) and rolls back cleanly', async () => {
    const today = logicalToday()
    const baseYear = Number(today.slice(0, 4)) + 1
    let firstMon = `${baseYear}-01-01`
    while ((new Date(`${firstMon}T12:00:00Z`).getUTCDay() || 7) !== 1) firstMon = addDaysISO(firstMon, 1)
    const week2Mon = addDaysISO(firstMon, 7)
    const expectedUntil8 = addDaysISO(firstMon, 8 * 7 - 1)

    const id = await createTask({
      title: '英语口语',
      due: { date: firstMon, time: '09:00', tz: 'Asia/Shanghai' },
      recurrence: 'every monday',
    })
    await addReminder(id, { kind: 'relative', offset_minutes: -5, urgent: false })

    const tasks = await db.tasks.toArray()
    // Selecting projected Week 2 Monday automatically includes the repeating series!
    const grouped = buildGroupedCalendarSelection(
      {
        selectedDays: [week2Mon],
        selectedTaskIds: [],
        boxMode: 'day',
        multiSelectMode: false,
        visibleFrom: `${baseYear}-01-01`,
        visibleTo: `${baseYear}-01-31`,
      },
      tasks,
      'Asia/Shanghai',
    )
    expect(grouped.allSelectedTasks.map((t) => t.id)).toEqual([id])

    // 1. Batch limit open-ended course to 8 weeks via offline Calendar Agent
    const wfWeeks = await planCalendarAgentRequest({
      text: '改成只启用 8 周',
      useAI: false,
      zone: 'Asia/Shanghai',
      selectedDays: [week2Mon],
      selectedTasks: grouped.allSelectedTasks,
      allTasks: tasks,
      projects: [],
      labels: [],
      places: [],
      memberships: new Map(),
      visibleFrom: `${baseYear}-01-01`,
      visibleTo: `${baseYear}-01-31`,
      autoLocation: false,
      locationContext: { recentCities: [], savedPlaces: [], frequentArea: '' },
    })
    expect(wfWeeks.mode).toBe('workflow')
    if (wfWeeks.mode === 'workflow') {
      await executeCalendarWorkflow(wfWeeks.workflow, 'Asia/Shanghai')
    }
    expect((await db.tasks.get(id))?.recurrence).toContain(`until ${expectedUntil8}`)

    // Roll back recurrence change
    expect(await rollbackCalendarWorkflow()).toBe(true)
    expect((await db.tasks.get(id))?.recurrence).toBe('every monday')

    // 2. Batch combined recurrence + reminder change ("改成启用 16 周，并统一改为提前 15 分钟紧急闹钟") and roll back
    const wfRem = await planCalendarAgentRequest({
      text: '把选中的课改成启用 16 周，并统一改为提前 15 分钟紧急闹钟',
      useAI: false,
      zone: 'Asia/Shanghai',
      selectedDays: [week2Mon],
      selectedTasks: grouped.allSelectedTasks,
      allTasks: await db.tasks.toArray(),
      projects: [],
      labels: [],
      places: [],
      memberships: new Map(),
      visibleFrom: `${baseYear}-01-01`,
      visibleTo: `${baseYear}-01-31`,
      autoLocation: false,
      locationContext: { recentCities: [], savedPlaces: [], frequentArea: '' },
    })
    expect(wfRem.mode).toBe('workflow')
    if (wfRem.mode === 'workflow') {
      expect(wfRem.workflow.operations.map((o) => o.kind)).toEqual(['set_recurrence', 'set_reminder'])
      await executeCalendarWorkflow(wfRem.workflow, 'Asia/Shanghai')
    }
    expect((await db.tasks.get(id))?.recurrence).toContain(`until ${addDaysISO(firstMon, 16 * 7 - 1)}`)
    const activeAfter = (await db.reminders.where('task_id').equals(id).toArray()).filter((r) => !r.deleted_at)
    expect(activeAfter).toHaveLength(1)
    expect(activeAfter[0].kind).toBe('relative')
    expect(activeAfter[0].offset_minutes).toBe(-15)
    expect(activeAfter[0].urgent).toBe(true)

    expect(await rollbackCalendarWorkflow()).toBe(true)
    expect((await db.tasks.get(id))?.recurrence).toBe('every monday')
    const activeRestored = (await db.reminders.where('task_id').equals(id).toArray()).filter((r) => !r.deleted_at)
    expect(activeRestored).toHaveLength(1)
    expect(activeRestored[0].offset_minutes).toBe(-5)
    expect(activeRestored[0].urgent).toBe(false)
  })

  it('commits relative reminders and Chinese biweekly recurrence rules from MeteorTaskDetail on explicit Save', async () => {
    const today = logicalToday()
    const id = await createTask({
      title: '程序设计课',
      due: { date: addDaysISO(today, 2), time: '10:00', tz: 'Asia/Shanghai' },
    })

    const { container } = await render(
      <MeteorTaskDetail
        taskId={id}
        userId={USER_ID}
        projects={[]}
        labelMap={new Map()}
        variant="drawer"
        onClose={vi.fn()}
      />,
    )
    await waitFor(() => container.querySelector('[data-task-title]') !== null, 'task detail loaded')

    const freqSelect = container.querySelector<HTMLSelectElement>('select[aria-label="重复频率"]')!
    expect(freqSelect).toBeTruthy()
    await selectValue(freqSelect, 'biweekly')

    const remCard = container.querySelector('[data-testid="meteor-task-reminder-card"]')!
    const normalBtn = [...remCard.querySelectorAll('button')].find((b) => b.textContent?.includes('普通通知'))!
    await click(normalBtn)

    await waitFor(
      () => remCard.querySelector<HTMLSelectElement>('select[aria-label="重复事项提醒提前量"]') !== null,
      'relative lead select shown',
    )
    const leadSelect = remCard.querySelector<HTMLSelectElement>('select[aria-label="重复事项提醒提前量"]')!
    await selectValue(leadSelect, '30')

    // Still buffered until explicit Save
    expect((await db.tasks.get(id))?.recurrence).toBeNull()

    const saveBtn = container.querySelector<HTMLButtonElement>('[data-testid="meteor-task-save-btn"]')!
    expect(saveBtn.disabled).toBe(false)
    await click(saveBtn)

    await waitFor(async () => {
      const updated = await db.tasks.get(id)
      const rems = (await db.reminders.where('task_id').equals(id).toArray()).filter((r) => !r.deleted_at)
      return !!updated?.recurrence?.includes('every 2 weeks') && rems.length === 1 && rems[0].kind === 'relative' && rems[0].offset_minutes === -30
    }, 'buffered recurrence and relative reminder saved')
  })
})

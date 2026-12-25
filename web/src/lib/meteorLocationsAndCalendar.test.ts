// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, useDatabase } from './db'
import { createPlace } from './locations'
import {
  applyMarqueeSelection,
  buildGroupedCalendarSelection,
  executeCalendarWorkflow,
  meteorCalendarSelection,
  planCalendarAgentRequest,
  rollbackCalendarWorkflow,
  toggleCalendarTaskSelection,
  toggleWholeDaySelection,
} from './meteorCalendarAgent'
import {
  DestinationChanged,
  TargetChanged,
  applyCapturePlan,
  captureError,
  isTaskWritableInScope,
} from './meteorCapture'
import {
  extractLocalLocation,
  inferLocationContext,
  meteorMapsExternalHref,
  meteorMapsSearchHref,
  rankLocationCandidates,
  wgs84ToGCJ02,
} from './meteorLocations'
import { analyzeDraftBatch, type ReviewedDraft } from './meteorMatch'
import { readMeteorPrefs, serializeMeteorPrefs } from './meteorPrefs'
import { createProject, createTask, resetDeviceId, updateTask } from './ops'
import type { Membership } from './types'
import { parseCapture } from '../meteor/parse'

let seq = 0
beforeEach(() => {
  useDatabase(`meteor-r25-lib-${Date.now()}-${seq++}`)
  resetDeviceId()
  meteorCalendarSelection.set({
    selectedDays: [],
    selectedTaskIds: [],
    boxMode: 'day',
    multiSelectMode: false,
    visibleFrom: '2026-12-01',
    visibleTo: '2026-12-31',
  })
})

describe('meteorPrefs autoLocation & meteorLocations context disambiguation', () => {
  it('defaults autoLocation to true and persists false cleanly', () => {
    expect(readMeteorPrefs(null).autoLocation).toBe(true)
    expect(serializeMeteorPrefs(readMeteorPrefs(null))).toBe('')
    const off = serializeMeteorPrefs({ ...readMeteorPrefs(null), autoLocation: false })
    expect(off).toContain('"autoLocation":false')
    expect(readMeteorPrefs({ meteor_prefs: off }).autoLocation).toBe(false)
  })

  it('converts WGS-84 to GCJ-02 for desktop Amap marker links and extracts Chinese venues', () => {
    const gcj = wgs84ToGCJ02(30.658, 104.066)
    expect(Math.abs(gcj.lat - 30.658)).toBeGreaterThan(0.001)
    expect(Math.abs(gcj.lat - 30.658)).toBeLessThan(0.01)
    const href = meteorMapsExternalHref(30.658, 104.066, false, '天府广场')
    expect(href).toContain('https://uri.amap.com/marker?')
    expect(href).toContain(encodeURIComponent('天府广场'))

    const searchHref = meteorMapsSearchHref('萍姐火锅·公路夜市(总店) 成都市成华区玉双路9号')
    expect(searchHref).toContain('https://uri.amap.com/search?keyword=')
    expect(searchHref).toContain(encodeURIComponent('萍姐火锅·公路夜市(总店) 成都市成华区玉双路9号'))
    expect(meteorMapsSearchHref('   ')).toBe('')

    const approxRanked = rankLocationCandidates(
      '萍姐火锅·公路夜市(总店)（四川省成都市成华区玉双路9号3栋1层）',
      undefined,
      { recentCities: [], frequentArea: '', savedPlaces: [] },
      [],
      [{ name: '萍姐火锅·公路夜市(总店)', address: '四川省成都市成华区玉双路9号3栋1层', lat: 30.656219, lon: 104.096021, approximate: true }],
    )
    expect(approxRanked).toHaveLength(1)
    expect(approxRanked[0].approximate).toBe(true)
    expect(approxRanked[0].reasonTag).toBe('approximate')

    expect(extractLocalLocation('明天下午三点去光谷广场开会')).toEqual({ location: '光谷广场' })
    expect(extractLocalLocation('周五早上在成都郫都区犀浦站集合')).toEqual({
      location: '成都郫都区犀浦站',
      locationHint: '成都郫都区',
    })
    expect(extractLocalLocation('明晚八点在腾讯会议开组会')).toBeNull()
  })

  it('ranks homonym locations using recent trip (+/-3 days) over distant cities and falls back to frequent area', async () => {
    await createPlace({ name: '犀浦校区办公室', address: '成都市郫都区犀安路999号', geo: { lat: 30.76, lon: 103.98 } })
    await createTask({ title: '去成都郫都区打印材料', due: { date: '2026-12-05' } })
    await createTask({ title: '乘高铁去武汉出差', due: { date: '2026-12-20' } })
    const tasks = await db.tasks.toArray()
    const places = await db.places.toArray()

    const wuhanCtx = inferLocationContext(tasks, places, [], '2026-12-21', '2026-12-21')
    expect(wuhanCtx.recentCity).toBe('武汉')
    expect(wuhanCtx.frequentArea).toContain('成都')

    const homonyms = [
      { name: '南湖公园', address: '成都市双流区南湖公园', lat: 30.51, lon: 104.05 },
      { name: '南湖公园', address: '武汉市洪山区南湖公园', lat: 30.49, lon: 114.33 },
      { name: '南湖公园', address: '北京市朝阳区南湖公园', lat: 39.98, lon: 116.46 },
    ]
    const rankedDuringTrip = rankLocationCandidates('南湖公园', undefined, wuhanCtx, places, homonyms)
    expect(rankedDuringTrip[0].address).toContain('武汉')
    expect(rankedDuringTrip[0].reasonTag).toBe('recent')

    // Two weeks later (far from the Wuhan trip), frequent Chengdu area wins.
    const laterCtx = inferLocationContext(tasks, places, [], '2027-01-10', '2027-01-10')
    expect(laterCtx.recentCity).toBeUndefined()
    const rankedAtHome = rankLocationCandidates('南湖公园', undefined, laterCtx, places, homonyms)
    expect(rankedAtHome[0].address).toContain('成都')
    expect(rankedAtHome[0].reasonTag).toBe('frequent')
  })
})

describe('location confirmation gate & hard scoped write boundaries', () => {
  it('requires explicit location confirmation before saving a draft with a detected venue', async () => {
    const parsed = await parseCapture({
      text: '明天下午三点去光谷广场开组会',
      projects: ['科研'],
      autoClassify: true,
      autoLocation: true,
      defaultMinutes: null,
      defaultUrgent: false,
      useAI: false,
      zone: 'Asia/Shanghai',
    })
    expect(parsed.tasks).toHaveLength(1)
    const draft = parsed.tasks[0]
    expect(draft.locationQuery).toBe('光谷广场')
    expect(draft.locationState).toBe('pending')
    expect(captureError(draft)).toContain('确认或关闭识别到的地点')

    // Confirming the location clears the error and persists TaskLocation on save.
    const confirmed = {
      ...draft,
      locationState: 'confirmed' as const,
      resolvedLocation: { name: '光谷广场', address: '武汉市洪山区珞喻路', lat: 30.506, lon: 114.397 },
    }
    expect(captureError(confirmed)).toBe('')
    const item: ReviewedDraft = {
      id: 'd-0',
      task: confirmed,
      relation: 'new',
      action: 'create',
      candidates: [],
      reason: '',
      diffs: [],
      noteMode: 'append',
    }
    const res = await applyCapturePlan([item])
    expect(res.created).toBe(1)
    const saved = await db.tasks.get(res.ids[0])
    expect(saved?.location).toEqual({
      name: '光谷广场',
      address: '武汉市洪山区珞喻路',
      lat: 30.506,
      lon: 114.397,
    })
  })

  it('enforces read-only boundaries outside current project and outside shared collaborative projects', async () => {
    const projA = await createProject({ name: '论文项目' })
    const projShared = await createProject({ name: '实验室共享' })
    const outsideTaskId = await createTask({ title: '修改摘要', due: { date: '2026-12-22' } })
    const insideTaskId = await createTask({ title: '修改实验章节', project_id: projA, due: { date: '2026-12-22' } })

    const memberships = new Map<string, Membership>([
      [projShared, { projectId: projShared, ownerId: 'u1', role: 'editor', members: [] }],
    ])
    const allTasks = await db.tasks.toArray()
    const outsideTask = allTasks.find((t) => t.id === outsideTaskId)!
    const insideTask = allTasks.find((t) => t.id === insideTaskId)!

    expect(isTaskWritableInScope(outsideTask, memberships, { kind: 'project', projectId: projA })).toBe(false)
    expect(isTaskWritableInScope(insideTask, memberships, { kind: 'project', projectId: projA })).toBe(true)
    expect(isTaskWritableInScope(insideTask, memberships, { kind: 'collab' })).toBe(false)

    // Matching an outside-project task in project scope marks it read-only (never 'update').
    const analyzed = analyzeDraftBatch(
      [{ title: '修改摘要', notes: '加上英文翻译', project: '', due: '2026-12-23', projectId: projA, reminderMinutes: null, urgent: false }],
      {
        rawText: '把修改摘要改到明天，加上英文翻译',
        tasks: allTasks,
        memberships,
        labelNames: new Map(),
        zone: 'Asia/Shanghai',
        targetTaskId: outsideTaskId,
        writeScope: { kind: 'project', projectId: projA },
      },
    )
    expect(analyzed[0].matchedSnapshot?.readOnly).toBe(true)
    expect(analyzed[0].action).not.toBe('update')

    // Forcing an update or create outside writeScope is hard-rejected by applyCapturePlan.
    await expect(
      applyCapturePlan(
        [{
          id: 'u-0',
          task: { title: '修改摘要', notes: '', project: '', due: '2026-12-24', projectId: projA, reminderMinutes: null, urgent: false },
          relation: 'update',
          action: 'update',
          matchedTaskId: outsideTaskId,
          candidates: [],
          reason: '',
          diffs: [],
          noteMode: 'append',
        }],
        undefined,
        undefined,
        { kind: 'project', projectId: projA },
      ),
    ).rejects.toBeInstanceOf(TargetChanged)

    // Collab scope refuses personal non-shared creates (both at captureError and spoofed shared flag at verifyDestinations).
    expect(
      captureError(
        { title: '个人买牛奶', notes: '', project: '', due: '2026-12-22', reminderMinutes: null, urgent: false },
        { kind: 'collab' },
      ),
    ).toContain('共享')
    await expect(
      applyCapturePlan(
        [{
          id: 'c-0',
          task: { title: '个人买牛奶', notes: '', project: '', due: '2026-12-22', projectId: projA, shared: true, reminderMinutes: null, urgent: false },
          relation: 'new',
          action: 'create',
          candidates: [],
          reason: '',
          diffs: [],
          noteMode: 'append',
        }],
        undefined,
        undefined,
        { kind: 'collab' },
      ),
    ).rejects.toBeInstanceOf(DestinationChanged)
  })
})

describe('Calendar selection, agent workflows, clarify & short-window rollback', () => {
  it('supports whole-day vs partial-task selection, marquee, grouped-by-day summary, and multi-day clarify', async () => {
    const t1 = await createTask({ title: '上午组会', due: { date: '2026-12-24', time: '09:30', tz: 'Asia/Shanghai' } })
    const t2 = await createTask({ title: '下午答辩彩排', due: { date: '2026-12-24', time: '15:00', tz: 'Asia/Shanghai' } })
    const t3 = await createTask({ title: '提交终稿', due: { date: '2026-12-25' } })
    const tasks = await db.tasks.toArray()

    toggleWholeDaySelection('2026-12-24', false)
    expect(meteorCalendarSelection.get().selectedDays).toEqual(['2026-12-24'])

    // Splitting whole-day selection by deselecting t1 leaves t2 as a partial selection.
    toggleCalendarTaskSelection(t1, '2026-12-24', [t1, t2], true)
    expect(meteorCalendarSelection.get().selectedDays).toEqual([])
    expect(meteorCalendarSelection.get().selectedTaskIds).toEqual([t2])

    // Marquee day selection across Dec 24 & Dec 25 groups tasks by day.
    applyMarqueeSelection('day', ['2026-12-25', '2026-12-24'], [], false)
    const grouped = buildGroupedCalendarSelection(meteorCalendarSelection.get(), tasks, 'Asia/Shanghai')
    expect(grouped.totalDays).toBe(2)
    expect(grouped.totalTasks).toBe(3)
    expect(grouped.groups.map((g) => [g.date, g.tasks.length])).toEqual([
      ['2026-12-24', 2],
      ['2026-12-25', 1],
    ])

    const emptyCtx = inferLocationContext(tasks, [], [], '2026-12-24', '2026-12-21')

    // Multi-day selected + undated task triggers clarify instead of guessing!
    const clarifyOut = await planCalendarAgentRequest({
      text: '跟导师核对胶片',
      useAI: false,
      zone: 'Asia/Shanghai',
      selectedDays: ['2026-12-24', '2026-12-25'],
      selectedTasks: grouped.allSelectedTasks,
      allTasks: tasks,
      projects: [],
      labels: [],
      places: [],
      memberships: new Map(),
      visibleFrom: '2026-12-01',
      visibleTo: '2026-12-31',
      autoLocation: true,
      locationContext: emptyCtx,
    })
    expect(clarifyOut.mode).toBe('clarify')
    if (clarifyOut.mode === 'clarify') {
      expect(clarifyOut.suggestedDays).toEqual(['2026-12-24', '2026-12-25'])
    }

    // Single day selected defaults undated input to that selected day!
    const createOut = await planCalendarAgentRequest({
      text: '晚上七点整理实验记录',
      useAI: false,
      zone: 'Asia/Shanghai',
      selectedDays: ['2026-12-25'],
      selectedTasks: [tasks.find((x) => x.id === t3)!],
      allTasks: tasks,
      projects: [],
      labels: [],
      places: [],
      memberships: new Map(),
      visibleFrom: '2026-12-01',
      visibleTo: '2026-12-31',
      autoLocation: true,
      locationContext: emptyCtx,
    })
    expect(createOut.mode).toBe('create')
    if (createOut.mode === 'create') {
      expect(createOut.drafts[0].due).toBe('2026-12-25T19:00')
    }
  })

  it('executes batch workflows, supports single-step rollback, and auto-invalidates rollback on any subsequent edit', async () => {
    const projId = await createProject({ name: '毕业论文' })
    const t1 = await createTask({ title: '整理图表', due: { date: '2026-12-24' } })
    const t2 = await createTask({ title: '校对参考文献', due: { date: '2026-12-25' } })
    const tasks = await db.tasks.toArray()
    const projects = await db.projects.toArray()
    const emptyCtx = inferLocationContext(tasks, [], [], '2026-12-24', '2026-12-21')

    const wfOut = await planCalendarAgentRequest({
      text: '归入毕业论文项目',
      useAI: false,
      zone: 'Asia/Shanghai',
      selectedDays: ['2026-12-24', '2026-12-25'],
      selectedTasks: tasks,
      allTasks: tasks,
      projects,
      labels: [],
      places: [],
      memberships: new Map(),
      visibleFrom: '2026-12-01',
      visibleTo: '2026-12-31',
      autoLocation: true,
      locationContext: emptyCtx,
    })
    expect(wfOut.mode).toBe('workflow')
    if (wfOut.mode !== 'workflow') return

    const count = await executeCalendarWorkflow(wfOut.workflow, 'Asia/Shanghai')
    expect(count).toBe(2)
    expect((await db.tasks.get(t1))?.project_id).toBe(projId)
    expect((await db.tasks.get(t2))?.project_id).toBe(projId)

    // Immediate rollback succeeds and restores project_id === null.
    expect(await rollbackCalendarWorkflow()).toBe(true)
    expect((await db.tasks.get(t1))?.project_id).toBeNull()
    expect((await db.tasks.get(t2))?.project_id).toBeNull()

    // Re-execute workflow, then make an unrelated edit -> rollback must immediately invalidate!
    await executeCalendarWorkflow(wfOut.workflow, 'Asia/Shanghai')
    expect((await db.tasks.get(t1))?.project_id).toBe(projId)
    await updateTask(t1, { title: '整理图表（已重命名）' })
    expect(await rollbackCalendarWorkflow()).toBe(false)
    expect((await db.tasks.get(t1))?.title).toBe('整理图表（已重命名）')
    expect((await db.tasks.get(t1))?.project_id).toBe(projId)
  })
})

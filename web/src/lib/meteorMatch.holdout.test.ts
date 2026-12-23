import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, useDatabase } from './db'
import { TargetChanged, applyCapturePlan } from './meteorCapture'
import {
  analyzeDraftBatch,
  hasQualifierConflict,
  selectUpdateTarget,
  shortlistCandidatesForAI,
} from './meteorMatch'
import { createProject, createTask, mutate, resetDeviceId } from './ops'
import type { Membership, Task } from './types'
import type { CaptureTask } from '../meteor/parse'

const ZONE = 'Asia/Shanghai'

function makeTask(id: string, title: string, extra: Partial<Task> = {}): Task {
  return {
    id,
    title,
    description: '',
    project_id: null,
    parent_id: null,
    priority: 4,
    due: null,
    labels: [],
    position: 0,
    created_at: 1,
    completed_at: null,
    deleted_at: null,
    estimate_minutes: null,
    recurrence: null,
    series_id: null,
    assignee_id: null,
    section_id: null,
    ical_extra: null,
    blocked_by: [],
    schedule_link: '',
    waiting_for: '',
    _clock: {},
    ...extra,
  }
}

function makeDraft(title: string, extra: Partial<CaptureTask> = {}): CaptureTask {
  return {
    title,
    notes: '',
    project: '',
    due: '',
    zone: ZONE,
    reminderMinutes: null,
    urgent: false,
    ...extra,
  }
}

let seq = 0
beforeEach(() => {
  useDatabase('meteor-holdout-' + Date.now() + '-' + seq++)
  resetDeviceId()
})

describe('meteorMatch independent holdout evaluation', () => {
  it('achieves high recall on Chinese paraphrase duplicates and defaults to create with warning', () => {
    const pairs: [string, string, string][] = [
      ['准备毕业答辩PPT', '准备毕业答辩幻灯片', '2026-12-22'],
      ['提交差旅费报销单', '把出差费用报了', '2026-12-22'],
      ['牙齿洁治', '洗牙', '2026-12-23'],
      ['课题组会', '小组例会', '2026-12-24'],
      ['整理审稿意见', '整理修改意见', '2026-12-25'],
      ['取快递', '拿包裹', '2026-12-22'],
    ]
    let hits = 0
    for (let i = 0; i < pairs.length; i++) {
      const [existingTitle, incomingTitle, date] = pairs[i]
      const existing = makeTask('t-' + i, existingTitle, { due: { date } })
      const [reviewed] = analyzeDraftBatch([makeDraft(incomingTitle, { due: date })], {
        rawText: incomingTitle,
        tasks: [existing],
        memberships: new Map(),
        labelNames: new Map(),
        zone: ZONE,
      })
      if (reviewed.relation === 'duplicate' && reviewed.action === 'create') hits++
    }
    expect(hits / pairs.length).toBeGreaterThanOrEqual(0.85)
    expect(hits).toBe(pairs.length)
  })

  it('never misclassifies same-day identical titles at different clock times (e.g. timetable periods) as duplicates', () => {
    const drafts = [
      makeDraft('初一23班生物课', { due: '2026-12-28T08:00', recurrence: 'every monday' }),
      makeDraft('初一23班生物课', { due: '2026-12-28T08:50', recurrence: 'every monday' }),
      makeDraft('初一23班生物课', { due: '2026-12-28T18:40', recurrence: 'every monday' }),
      makeDraft('初一23班生物课', { due: '2026-12-28T19:40', recurrence: 'every monday' }),
    ]
    const existing = makeTask('bio-1', '初一23班生物课', {
      due: { date: '2026-12-28', time: '14:20', tz: ZONE },
      recurrence: 'every monday',
    })
    const reviewed = analyzeDraftBatch(drafts, {
      rawText: '课表识别',
      tasks: [existing],
      memberships: new Map(),
      labelNames: new Map(),
      zone: ZONE,
    })
    for (const item of reviewed) {
      expect(item.relation).toBe('new')
      expect(item.action).toBe('create')
    }

    // Same title within 30 minutes on the same day IS flagged as suspected duplicate (defaulting to create).
    const nearDup = analyzeDraftBatch(
      [
        makeDraft('初一23班生物课', { due: '2026-12-28T08:00' }),
        makeDraft('初一23班生物课', { due: '2026-12-28T08:20' }),
      ],
      {
        rawText: '生物课',
        tasks: [],
        memberships: new Map(),
        labelNames: new Map(),
        zone: ZONE,
      },
    )
    expect(nearDup[1].relation).toBe('duplicate')
    expect(nearDup[1].action).toBe('create')
  })

  it('never misclassifies distinct follow-up actions as duplicates (0% false merge rate)', () => {
    const pairs: [string, string][] = [
      ['预约洗牙', '去诊所洗牙'],
      ['提交差旅报销', '核对差旅报销是否到账'],
      ['准备答辩PPT', '答辩PPT彩排试讲'],
      ['产品评审会', '整理产品评审会纪要'],
      ['机场接客户', '送客户去机场'],
      ['打印开题报告', '提交开题报告'],
      ['购买实验耗材', '实验耗材退货'],
    ]
    for (let i = 0; i < pairs.length; i++) {
      const [existingTitle, incomingTitle] = pairs[i]
      const existing = makeTask('f-' + i, existingTitle, { due: { date: '2026-12-22' } })
      const [reviewed] = analyzeDraftBatch([makeDraft(incomingTitle, { due: '2026-12-22' })], {
        rawText: incomingTitle,
        tasks: [existing],
        memberships: new Map(),
        labelNames: new Map(),
        zone: ZONE,
      })
      expect(reviewed.relation, `${existingTitle} vs ${incomingTitle}`).not.toBe('duplicate')
      expect(reviewed.action, `${existingTitle} vs ${incomingTitle}`).not.toBe('skip')
    }
  })

  it('vetoes qualifier conflicts (different cities, people, ordinals) while allowing same-surname teacher synonyms', () => {
    expect(hasQualifierConflict('北京出差汇报', '上海出差汇报')).toBe(true)
    expect(hasQualifierConflict('找张老师讨论开题', '找李老师讨论开题')).toBe(true)
    expect(hasQualifierConflict('小王论文评审', '小陈论文评审')).toBe(true)
    expect(hasQualifierConflict('修改第1章初稿', '修改第2章初稿')).toBe(true)
    // Same surname teacher/professor should NOT veto.
    expect(hasQualifierConflict('找张老师讨论开题', '找张教授讨论开题')).toBe(false)

    const existing = makeTask('city-1', '北京出差汇报', { due: { date: '2026-12-22' } })
    const [reviewed] = analyzeDraftBatch([makeDraft('上海出差汇报', { due: '2026-12-22' })], {
      rawText: '上海出差汇报',
      tasks: [existing],
      memberships: new Map(),
      labelNames: new Map(),
      zone: ZONE,
    })
    expect(reviewed.relation).toBe('new')
    expect(reviewed.action).toBe('create')
  })

  it('keeps recurring series untouched when user asks to schedule another occurrence', () => {
    const series = makeTask('rec-1', '每周课题组会', {
      due: { date: '2026-12-22', time: '15:00', tz: ZONE },
      recurrence: 'every week',
    })
    const [reviewed] = analyzeDraftBatch(
      [makeDraft('课题组会', { due: '2026-12-29T15:00' })],
      {
        rawText: '下周同一时间再开一次课题组会',
        tasks: [series],
        memberships: new Map(),
        labelNames: new Map(),
        zone: ZONE,
      },
    )
    expect(reviewed.relation).toBe('related')
    expect(reviewed.action).toBe('related')
    expect(reviewed.matchedTaskId).toBe('rec-1')
  })

  it('detects time conflict across timezones without suggesting a merge', () => {
    // 2026-12-22 23:00 in America/Los_Angeles (UTC-8) = 2026-12-23 15:00 in Asia/Shanghai (UTC+8).
    const existing = makeTask('tz-1', '海外客户电话', {
      due: { date: '2026-12-22', time: '23:00', tz: 'America/Los_Angeles' },
    })
    const [reviewed] = analyzeDraftBatch(
      [makeDraft('牙科复查', { due: '2026-12-23T15:00', zone: ZONE })],
      {
        rawText: '明天下午三点牙科复查',
        tasks: [existing],
        memberships: new Map(),
        labelNames: new Map(),
        zone: ZONE,
      },
    )
    expect(reviewed.relation).toBe('conflict')
    expect(reviewed.action).toBe('create')
    expect(reviewed.conflictTask?.id).toBe('tz-1')
  })

  it('protects read-only shared tasks and completed tasks from overwrite', () => {
    const memberships = new Map<string, Membership>([
      ['proj-ro', { projectId: 'proj-ro', role: 'viewer', ownerId: 'other', members: [] }],
    ])
    const roTask = makeTask('ro-1', '实验室例会', {
      project_id: 'proj-ro',
      due: { date: '2026-12-23', time: '14:00', tz: ZONE },
    })
    const doneTask = makeTask('done-1', '提交开题报告', {
      due: { date: '2026-12-20' },
      completed_at: Date.now() - 1000,
    })

    const [roReviewed] = analyzeDraftBatch([makeDraft('实验室例会', { due: '2026-12-24T14:00' })], {
      rawText: '实验室例会改到周四下午两点',
      tasks: [roTask, doneTask],
      memberships,
      labelNames: new Map(),
      zone: ZONE,
    })
    expect(roReviewed.relation).toBe('related')
    expect(roReviewed.action).toBe('related')

    const [doneReviewed] = analyzeDraftBatch([makeDraft('提交开题报告', { due: '2026-12-25' })], {
      rawText: '提交开题报告',
      tasks: [roTask, doneTask],
      memberships,
      labelNames: new Map(),
      zone: ZONE,
    })
    expect(doneReviewed.relation).toBe('new')
    expect(doneReviewed.action).toBe('create')
  })

  it('detects within-batch duplicates and supports partial batch save around ambiguous items', async () => {
    const m1Id = await createTask({ title: '产品同步会议', due: { date: '2026-12-22', time: '10:00', tz: ZONE } })
    const m2Id = await createTask({ title: '产品评审会议', due: { date: '2026-12-22', time: '15:00', tz: ZONE } })
    const tasks = await db.tasks.toArray()

    const reviewed = analyzeDraftBatch(
      [
        makeDraft('产品会议', { due: '2026-12-23T16:00' }),
        makeDraft('去医院体检', { due: '2026-12-24' }),
        makeDraft('去医院身体检查', { due: '2026-12-24' }),
      ],
      {
        rawText: '产品会议改到明天下午四点。后天去医院体检。后天去医院身体检查。',
        tasks,
        memberships: new Map(),
        labelNames: new Map(),
        zone: ZONE,
      },
    )

    expect(reviewed[0].relation).toBe('ambiguous')
    expect(reviewed[0].action).toBe('resolve')
    expect(reviewed[0].candidates.map(c => c.id).sort()).toEqual([m1Id, m2Id].sort())
    expect(reviewed[1].relation).toBe('new')
    expect(reviewed[1].action).toBe('create')
    expect(reviewed[2].relation).toBe('duplicate')
    expect(reviewed[2].action).toBe('create')
    expect(reviewed[2].withinBatchIndex).toBe(1)

    // User opts to skip item 2, then commits partial batch: saves item 1, skips item 2, keeps item 0 unresolved!
    const adjusted = reviewed.map((r, i) => i === 2 ? { ...r, action: 'skip' as const } : r)
    const res = await applyCapturePlan(adjusted)
    expect(res.created).toBe(1)
    expect(res.updated).toBe(0)
    expect(res.remaining).toHaveLength(1)
    expect(res.remaining[0].id).toBe(reviewed[0].id)
    expect((await db.tasks.toArray()).filter(t => t.title === '去医院体检')).toHaveLength(1)

    // User then resolves ambiguous item to m2Id and commits update.
    const chosen = selectUpdateTarget(
      res.remaining[0],
      res.remaining[0].candidates.find(c => c.id === m2Id)!,
      '产品会议改到明天下午四点',
      await db.tasks.toArray(),
      new Map(),
      ZONE,
    )
    expect(chosen.action).toBe('update')
    expect(chosen.diffs.some(d => d.field === 'due')).toBe(true)
    const res2 = await applyCapturePlan([chosen])
    expect(res2.updated).toBe(1)
    expect((await db.tasks.get(m2Id))?.due?.date).toBe('2026-12-23')
    expect((await db.tasks.get(m2Id))?.due?.time).toBe('16:00')
  })

  it('refuses stale target overwrite with TargetChanged if task changed concurrently', async () => {
    const id = await createTask({ title: '周会', due: { date: '2026-12-22', time: '15:00', tz: ZONE } })
    const beforeTasks = await db.tasks.toArray()
    const [reviewed] = analyzeDraftBatch([makeDraft('周会', { due: '2026-12-23T15:00' })], {
      rawText: '周会改到明天下午三点',
      tasks: beforeTasks,
      memberships: new Map(),
      labelNames: new Map(),
      zone: ZONE,
    })
    expect(reviewed.action).toBe('update')

    // Concurrent edit on another device changes the task title before confirmation.
    await mutate('task', id, { title: '临时取消的周会' })

    await expect(applyCapturePlan([reviewed])).rejects.toThrow(TargetChanged)
    // Original concurrent edit stays untouched.
    expect((await db.tasks.get(id))?.title).toBe('临时取消的周会')
    expect((await db.tasks.get(id))?.due?.date).toBe('2026-12-22')
  })

  it('caps AI shortlisted candidates at 5 and strips ciphertext and internal identifiers', async () => {
    const projId = await createProject({ name: '绝密项目' })
    const tasks: Task[] = []
    for (let i = 0; i < 8; i++) {
      tasks.push(makeTask('cand-' + i, `论文答辩准备第${i + 1}步`, {
        project_id: projId,
        assignee_id: 'secret-user-id',
        due: { date: '2026-12-2' + (i % 9) },
      }))
    }
    tasks.push(makeTask('enc-1', 'enc:v2:AAAAAAAAAAAAAAAA', {
      description: 'enc:v1:BBBBBBBBBBBB',
    }))

    const { candidates, refToTaskId } = shortlistCandidatesForAI(
      '论文答辩准备',
      tasks,
      new Map(),
      new Map(),
      ZONE,
    )
    expect(candidates.length).toBeLessThanOrEqual(5)
    expect(refToTaskId.size).toBe(candidates.length)
    const raw = JSON.stringify(candidates)
    expect(raw).not.toContain('enc:v')
    expect(raw).not.toContain('secret-user-id')
    expect(raw).not.toContain(projId)
    expect(raw).not.toContain('绝密项目')
    expect(candidates.every(c => /^c[1-5]$/.test(c.ref))).toBe(true)
  })
})

// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, useDatabase } from './db'
import { readMeteorPrefs, writeMeteorPrefs } from './meteorPrefs'
import {
  addWaitCategory,
  allWaitCategories,
  BUILTIN_WAIT_CATEGORIES,
  DEFAULT_WAIT_GROUP,
  guessLocalWaitGroup,
  isWaitlistTask,
  matchPersonalProject,
  moveTaskToWaitlist,
  removeWaitCategory,
  resolveWaitGroupId,
  scheduleWaitlistTask,
  setTaskWaitGroup,
} from './meteorWaitlist'
import { createProject, createTask, resetDeviceId } from './ops'
import { parseCapture } from '../meteor/parse'
import { saveCapture } from './meteorCapture'
import { USER_PREFS_ID } from './userPrefs'

let seq = 0

beforeEach(() => {
  useDatabase('meteor-waitlist-' + Date.now() + '-' + seq++)
  resetDeviceId()
})

describe('meteorWaitlist helpers', () => {
  it('defines four Eisenhower quadrants defaulting to green not_urgent_not_important', () => {
    expect(BUILTIN_WAIT_CATEGORIES).toHaveLength(4)
    expect(DEFAULT_WAIT_GROUP).toBe('not_urgent_not_important')
    const def = BUILTIN_WAIT_CATEGORIES.find((c) => c.id === DEFAULT_WAIT_GROUP)
    expect(def?.name).toBe('不紧急且不重要')
    expect(def?.color).toBe('green')
    expect(resolveWaitGroupId(undefined, { waitCategories: [] })).toBe(DEFAULT_WAIT_GROUP)
    expect(resolveWaitGroupId('', { waitCategories: [] })).toBe(DEFAULT_WAIT_GROUP)
    expect(resolveWaitGroupId('missing_custom', { waitCategories: [] })).toBe(DEFAULT_WAIT_GROUP)
  })

  it('adds and removes synced custom categories and falls back cleanly on removal', async () => {
    const base = readMeteorPrefs(await db.userPrefs.get(USER_PREFS_ID))
    const added = await addWaitCategory(base, '灵感备忘', 'blue')
    expect(added?.name).toBe('灵感备忘')
    expect(added?.color).toBe('blue')

    const reloaded = readMeteorPrefs(await db.userPrefs.get(USER_PREFS_ID))
    expect(allWaitCategories(reloaded).map((c) => c.name)).toContain('灵感备忘')
    expect(resolveWaitGroupId(added!.id, reloaded)).toBe(added!.id)

    // Duplicate name rejected
    const dup = await addWaitCategory(reloaded, '灵感备忘', 'pink')
    expect(dup).toBeNull()

    await removeWaitCategory(reloaded, added!.id)
    const afterRemove = readMeteorPrefs(await db.userPrefs.get(USER_PREFS_ID))
    expect(resolveWaitGroupId(added!.id, afterRemove)).toBe(DEFAULT_WAIT_GROUP)
  })

  it('moves tasks bidirectionally between scheduled calendar and Waitlist while preserving metadata', async () => {
    const projId = await createProject({ name: '毕业论文' })
    const taskId = await createTask({
      title: '整理参考文献',
      description: 'IEEE 格式',
      project_id: projId,
      due: { date: '2026-12-25' },
    })

    let task = (await db.tasks.get(taskId))!
    expect(isWaitlistTask(task)).toBe(false)

    await moveTaskToWaitlist(taskId, 'not_urgent_important')
    task = (await db.tasks.get(taskId))!
    expect(isWaitlistTask(task)).toBe(true)
    expect(task.due).toBeNull()
    expect(task.wait_group).toBe('not_urgent_important')
    expect(task.project_id).toBe(projId)
    expect(task.description).toBe('IEEE 格式')

    await setTaskWaitGroup(taskId, 'urgent_important')
    expect((await db.tasks.get(taskId))?.wait_group).toBe('urgent_important')

    await scheduleWaitlistTask(taskId, { date: '2026-12-26', time: '09:30', tz: 'Asia/Shanghai' })
    task = (await db.tasks.get(taskId))!
    expect(isWaitlistTask(task)).toBe(false)
    expect(task.due?.date).toBe('2026-12-26')
    expect(task.due?.time).toBe('09:30')
  })

  it('conservatively matches personal projects and guesses local wait groups without forcing', () => {
    expect(matchPersonalProject('毕业论文写完摘要', ['论文', '毕业论文', '健身'])).toBe('毕业论文')
    expect(matchPersonalProject('买牛奶', ['毕业论文', '健身'])).toBe('')
    expect(matchPersonalProject('看书', ['书'])).toBe('')

    expect(guessLocalWaitGroup('随便看看电影')).toBe('not_urgent_not_important')
    expect(guessLocalWaitGroup('非常紧急且重要的线上故障')).toBe('urgent_important')
    expect(guessLocalWaitGroup('重要但长期规划')).toBe('not_urgent_important')
    expect(guessLocalWaitGroup('马上顺手回复快递')).toBe('urgent_not_important')
    expect(guessLocalWaitGroup('不紧急也不重要的杂事')).toBe('not_urgent_not_important')
  })

  it('persists default green wait_group and optional matched personal project on capture save', async () => {
    await writeMeteorPrefs({ ...readMeteorPrefs(undefined), waitCategories: [] })
    const projId = await createProject({ name: '毕业论文' })

    const parsedMatched = await parseCapture({
      text: '毕业论文补充实验图',
      projects: ['工作', '学习'],
      personalProjects: ['毕业论文'],
      autoClassify: true,
      defaultMinutes: null,
      defaultUrgent: false,
      zone: 'Asia/Shanghai',
      useAI: false,
    })
    expect(parsedMatched.tasks).toHaveLength(1)
    expect(parsedMatched.tasks[0].due).toBe('')
    expect(parsedMatched.tasks[0].targetProject).toBe('毕业论文')
    expect(parsedMatched.tasks[0].waitGroup).toBe(DEFAULT_WAIT_GROUP)

    const parsedPlain = await parseCapture({
      text: '买两支黑笔',
      projects: ['工作', '学习'],
      personalProjects: ['毕业论文'],
      autoClassify: true,
      defaultMinutes: null,
      defaultUrgent: false,
      zone: 'Asia/Shanghai',
      useAI: false,
    })
    expect(parsedPlain.tasks[0].targetProject ?? '').toBe('')
    expect(parsedPlain.tasks[0].waitGroup).toBe(DEFAULT_WAIT_GROUP)

    const saved = await saveCapture([
      { ...parsedMatched.tasks[0], projectId: projId },
      parsedPlain.tasks[0],
    ])
    expect(saved.ids).toHaveLength(2)

    const all = await db.tasks.toArray()
    const thesis = all.find((t) => t.title.includes('毕业论文'))!
    const pen = all.find((t) => t.title.includes('黑笔'))!
    expect(thesis.project_id).toBe(projId)
    expect(thesis.wait_group).toBe(DEFAULT_WAIT_GROUP)
    expect(pen.project_id).toBeNull()
    expect(pen.wait_group).toBe(DEFAULT_WAIT_GROUP)
  })
})

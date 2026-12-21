// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { click, render, type, waitFor } from '../../ui/test-utils'
import { db, useDatabase } from '../../lib/db'
import { pin } from '../../lib/favourites'
import { requestConfirmDelete, requestMoveToWaitlist, closeMeteorTaskAction } from '../../lib/meteorTaskActions'
import { createProject, createTask, deleteTask, mutate, resetDeviceId } from '../../lib/ops'
import type { Task, User } from '../../lib/types'
import { MeteorBackContext, PageHeader } from '../../ui'
import { PhoneRow } from '../../phone/components/PhoneRow'
import { TaskRow } from '../TaskRow'
import DesktopNav from './DesktopNav'
import Hub from './Hub'
import MeteorActionDialogs from './MeteorActionDialogs'
import MeteorTrashView from './MeteorTrashView'
import WaitlistView from './WaitlistView'

let seq = 0
const user: User = { id: 'u1', email: 'u1@example.com', name: '流星用户', role: 'owner', createdAt: 1 }

beforeEach(() => {
  localStorage.clear()
  useDatabase('meteor-r24-ui-' + Date.now() + '-' + seq++)
  resetDeviceId()
  closeMeteorTaskAction()
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('R24 Waitlist, Trash, Hub, Sidebar Pins & Right-Check UI', () => {
  it('renders Waitlist with explanation, 4 quadrants, search filter, custom category, schedule and right-side completion', async () => {
    const projId = await createProject({ name: '毕业论文' })
    const labelId = 'lbl-study'
    await mutate('label', labelId, { name: '学习', color: 'blue' })
    const t1 = await createTask({ title: '整理文献目录', project_id: projId, labels: [labelId], wait_group: 'not_urgent_important' })
    const t2 = await createTask({ title: '买咖啡豆' }) // defaults to green not_urgent_not_important

    const r = await render(<WaitlistView />)
    await waitFor(() => r.container.textContent?.includes('整理文献目录'), 'waitlist loaded')

    // Explanation note present without rename copy
    const note = r.container.querySelector('[data-testid="meteor-waitlist-note"]')
    expect(note?.textContent).toContain('存放尚未安排时间的待办事项')
    expect(note?.textContent).not.toContain('收件箱')

    // All 4 quadrant tabs rendered
    expect(r.container.textContent).toContain('紧急且重要')
    expect(r.container.textContent).toContain('不紧急但重要')
    expect(r.container.textContent).toContain('紧急但不重要')
    expect(r.container.textContent).toContain('不紧急且不重要')

    // Right-side completion circles exist on rows
    const row1 = r.container.querySelector(`[data-waitlist-row="${t1}"]`)!
    expect(row1.querySelector('[data-meteor-check-right]')).not.toBeNull()

    // Filter by quadrant tab (green default)
    const greenTab = [...r.container.querySelectorAll('[role="tab"]')].find((el) => el.textContent?.includes('不紧急且不重要'))!
    await click(greenTab)
    expect(r.container.querySelector(`[data-waitlist-row="${t2}"]`)).not.toBeNull()
    expect(r.container.querySelector(`[data-waitlist-row="${t1}"]`)).toBeNull()

    // Back to All and search inline
    const allTab = [...r.container.querySelectorAll('[role="tab"]')].find((el) => el.textContent?.includes('全部'))!
    await click(allTab)
    const search = r.container.querySelector<HTMLInputElement>('input[type="search"]')!
    await type(search, '文献')
    expect(r.container.querySelector(`[data-waitlist-row="${t1}"]`)).not.toBeNull()
    expect(r.container.querySelector(`[data-waitlist-row="${t2}"]`)).toBeNull()
    await type(search, '')

    // Add a custom category
    const manageBtn = [...r.container.querySelectorAll('button')].find((b) => b.textContent?.includes('自定义类别'))!
    await click(manageBtn)
    const catInput = document.querySelector<HTMLInputElement>('#mt-wait-cat-name')!
    await type(catInput, '长期灵感')
    const addBtn = [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('添加类别'))!
    await click(addBtn)
    await waitFor(() => r.container.textContent?.includes('长期灵感'), 'custom category rendered')
  })

  it('separates Personal vs Shared Trash, hides viewer-only shared trash, and supports multi-select restore', async () => {
    const personalTask = await createTask({ title: '个人旧日程' })
    const sharedEditorProj = await createProject({ name: '研发团队' })
    const sharedViewerProj = await createProject({ name: '只读公告' })
    await db.memberships.put({ projectId: sharedEditorProj, role: 'editor', ownerId: 'u2', members: [] })
    await db.memberships.put({ projectId: sharedViewerProj, role: 'viewer', ownerId: 'u2', members: [] })

    const sharedEditableTask = await createTask({ title: '团队接口联调', project_id: sharedEditorProj })
    const sharedReadOnlyTask = await createTask({ title: '只读周报', project_id: sharedViewerProj })

    await deleteTask(personalTask)
    await deleteTask(sharedEditableTask)
    await deleteTask(sharedReadOnlyTask)

    const r = await render(<MeteorTrashView />)
    await waitFor(() => r.container.textContent?.includes('个人旧日程'), 'trash loaded')

    // Viewer-only shared project task MUST be hidden; editor shared task & personal task visible
    expect(r.container.textContent).toContain('个人旧日程')
    expect(r.container.textContent).toContain('来自：日程')
    expect(r.container.textContent).toContain('团队接口联调')
    expect(r.container.textContent).toContain('来自：研发团队')
    expect(r.container.textContent).not.toContain('只读周报')

    // Switch to Shared tab
    const sharedTab = [...r.container.querySelectorAll('[role="tab"]')].find((el) => el.textContent?.includes('共享项目'))!
    await click(sharedTab)
    expect(r.container.textContent).toContain('团队接口联调')
    expect(r.container.textContent).not.toContain('个人旧日程')

    // Select & batch restore
    const cb = r.container.querySelector<HTMLInputElement>(`[data-trash-id="${sharedEditableTask}"] input[type="checkbox"]`)!
    await click(cb)
    const restoreBtn = [...r.container.querySelectorAll('button')].find((b) => b.textContent?.includes('撤回恢复'))!
    await click(restoreBtn)
    await waitFor(async () => (await db.tasks.get(sharedEditableTask))?.deleted_at === null, 'shared task restored')
  })

  it('runs confirmed delete and move-to-waitlist via MeteorActionDialogs', async () => {
    const tid = await createTask({ title: '周五汇报', due: { date: '2026-12-25' } })
    await render(<MeteorActionDialogs />)

    requestMoveToWaitlist({ id: tid, title: '周五汇报' })
    await waitFor(() => !!document.querySelector('[data-testid="meteor-move-waitlist-dialog"]'), 'waitlist dialog open')
    const urgentRadio = [...document.querySelectorAll('[role="radio"]')].find((el) => el.textContent?.includes('紧急且重要'))!
    await click(urgentRadio)
    const confirmMove = [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('确认移回'))!
    await click(confirmMove)
    await waitFor(async () => {
      const t = await db.tasks.get(tid)
      return t?.due === null && t?.wait_group === 'urgent_important'
    }, 'task moved to waitlist')

    requestConfirmDelete({ id: tid, title: '周五汇报', shared: true })
    await waitFor(() => !!document.querySelector('[data-testid="meteor-confirm-delete-dialog"]'), 'delete dialog open')
    expect(document.body.textContent).toContain('30 天内')
    expect(document.body.textContent).toContain('共享项目')
    const confirmDel = [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('移入回收站'))!
    await click(confirmDel)
    await waitFor(async () => !!(await db.tasks.get(tid))?.deleted_at, 'task soft-deleted')
  })

  it('shows 4 Lists hub shortcut cards without 更多清单 and renders DesktopNav pinned projects', async () => {
    const pid = await createProject({ name: '重要科研' })
    await pin('project', pid)

    const hub = await render(<Hub view="projects" user={user} onMenu={() => {}} onSearch={() => {}} />)
    await waitFor(() => hub.container.textContent?.includes('近期安排'), 'hub loaded')
    expect(hub.container.textContent).toContain('近期安排')
    expect(hub.container.textContent).toContain('待安排')
    expect(hub.container.textContent).toContain('已完成')
    expect(hub.container.textContent).toContain('回收站')
    expect(hub.container.textContent).not.toContain('更多清单')
    expect(hub.container.textContent).not.toContain('自定义视图')
    expect(hub.container.textContent).not.toContain('整理收件箱')

    const nav = await render(
      <DesktopNav user={user} route={{ view: 'today' }} folded={false} toggle={() => {}} search={() => {}} close={() => {}} onShortcuts={() => {}} onFeedback={() => {}} />,
    )
    await waitFor(() => nav.container.textContent?.includes('已固定'), 'pinned section loaded')
    expect(nav.container.textContent).toContain('重要科研')
  })

  it('injects fallback back navigation via MeteorBackContext and places checkboxes on the right in Meteor builds', async () => {
    vi.stubEnv('VITE_METEOR_STABLE', '1')
    const onBack = vi.fn()
    const header = await render(
      <MeteorBackContext value={{ label: '返回', onClick: onBack }}>
        <PageHeader title="项目" />
      </MeteorBackContext>,
    )
    const backBtn = header.container.querySelector<HTMLButtonElement>('[data-page-back]')!
    expect(backBtn).not.toBeNull()
    await click(backBtn)
    expect(onBack).toHaveBeenCalledTimes(1)

    const sampleTask: Task = {
      id: 't-right', title: '测试右侧完成', description: '', project_id: null, section_id: null,
      parent_id: null, position: 1, priority: 4, due: null, deadline: null, start: null,
      labels: [], completed_at: null, deleted_at: null, created_at: 1, updated_at: 1, assignee_id: null,
    } as unknown as Task

    const tr = await render(
      <ul>
        <TaskRow task={sampleTask} selected={false} showProject={false} onToggle={() => {}} onOpen={() => {}} />
      </ul>,
    )
    const trLi = tr.container.querySelector('li')!
    const trCheck = trLi.querySelector('[data-meteor-check-right]')!
    const trOpen = trLi.querySelector('[data-row-open]')!
    expect(trCheck).not.toBeNull()
    // Right completion button must come AFTER the title open button in DOM order
    expect(trOpen.compareDocumentPosition(trCheck) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    const pr = await render(
      <ul>
        <PhoneRow row={{ id: 'p1', title: '手机日程', priority: 4 }} onToggle={() => {}} onOpen={() => {}} />
      </ul>,
    )
    const prLi = pr.container.querySelector('li')!
    const prCheck = prLi.querySelector('[data-phone-check]')!
    const prOpen = prLi.querySelector('[data-phone-open]')!
    expect(prCheck.hasAttribute('data-meteor-check-right')).toBe(true)
    expect(prOpen.compareDocumentPosition(prCheck) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})

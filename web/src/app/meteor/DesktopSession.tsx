// One signed-in web view owns all reads and writes. The bundled desktop panel
// only receives today's rows, suggested destinations and the current review.
import { useEffect, useMemo, useRef, useState } from 'react'
import { categories, changed, currentScope, desktopTask, fail, notificationAction, reviewedTasks,
  type DesktopRequest, type Review } from '../../lib/meteorDesktop'
import { useEncryption } from '../../lib/e2ee'
import { uuid } from '../../lib/ids'
import { useLabels, useWorkspaceStateLoaded } from '../../lib/localData'
import { schedule } from '../../lib/meteorAgenda'
import { capturePrefs, DestinationChanged, saveCapture } from '../../lib/meteorCapture'
import { meteorSelection } from '../../lib/meteorRequest'
import { reviewKey } from '../../lib/meteorReview'
import { useOnline } from '../../lib/online'
import { canEditTask } from '../../lib/sharing'
import { requestSync, useSyncStatus } from '../../lib/sync'
import type { User } from '../../lib/types'
import { workspaceLabel } from '../../lib/workspaces'
import { questionTitle } from '../../meteor/intake'
import { parseCapture } from '../../meteor/parse'
import { showBulkToast } from '../bulk/toastStore'
import { openTaskPanel } from '../panel'
import { navigate } from '../router'
import { completeWithUndo } from '../undoable'
import { useLook } from './Elements'
import { targetChoices } from './targets'
import { useAgenda } from './useAgenda'
import { refreshCaptureAccess, useCaptureAccess } from './useCaptureAccess'

export type DesktopBridge = {
  browser?: import('./desktopAuthorization').BrowserLogin
  protocol: 1
  authorize?: (url: string) => Promise<string>
  publish: (data: Record<string, unknown>) => Promise<unknown>
}
declare global {
  interface Window { meteorDesktop?: DesktopBridge }
}

export default function DesktopSession({ user }: { user: User }) {
  const space = useWorkspaceStateLoaded()
  const enc = useEncryption()
  if (!space || enc.recordMissing || enc.migration || (enc.enabled && !enc.unlocked)) return null
  const key = reviewKey(user.id, space.current, space.all)
  const current = space.list.find(w => w.id === space.current)
  const name = current ? workspaceLabel(current.name, current.default) : '个人'
  return <Session key={key} user={user} scope={key} name={name} combined={!!space.all} />
}

function Session({ user, scope, name, combined }: { user: User; scope: string; name: string; combined: boolean }) {
  const [session] = useState(uuid)
  const { personal, today, zone, projects, memberships, loaded } = useAgenda(user.id)
  const labels = useLabels()
  const { mode, accent } = useLook()
  const online = useOnline(), { pending } = useSyncStatus()
  const { available, choice, connection } = useCaptureAccess(user)
  const ai = choice === 'ai' && available
  const review = useRef<Review | null>(null)
  const working = useRef<AbortController | null>(null)
  const alive = useRef(false)
  const options = useMemo(() => [...new Set([...categories, ...labels.map(l => l.name).filter(s => s.length <= 48)])], [labels])
  const targets = useMemo(() => targetChoices(projects ?? [], memberships, options).projects.slice(0, 300), [projects, memberships, options])
  // WKWebView may have no offline service worker. Cache project defaults in
  // the running JS session while online so shared captures work after a drop.
  const hasTargets = targets.length > 0
  useEffect(() => {
    if (online && hasTargets) void import('../../lib/fields').catch(() => undefined)
  }, [online, hasTargets])
  const agenda = useMemo(() => schedule(personal, today, today, zone, false), [personal, today, zone])
  const summary = useMemo(() => ({
    kind: 'state', session, workspace: name, combined, ai, online, pending, today, mode, accent, zone,
    targets: targets.map(({ key, name, hint }) => ({ key, name, hint })), labels: options.slice(0, 200),
    total: agenda.open.length, completed: agenda.done.length,
    rows: agenda.open.slice(0, 50).map(({ task, time, date, late, deadline }) => ({
      id: task.id, title: task.title.slice(0, 256), time, date, late, deadline,
      editable: !!memberships && canEditTask(task, memberships),
    })),
  }), [session, name, combined, ai, online, pending, today, mode, accent, zone, targets, options, agenda, memberships])

  useEffect(() => {
    const bridge = window.meteorDesktop
    alive.current = true
    return () => {
      alive.current = false
      working.current?.abort()
      review.current = null
      void bridge?.publish({ kind: 'clear', session }).catch(() => undefined)
    }
  }, [session])

  useEffect(() => {
    if (loaded) void import('../../lib/shellPublish').then(m => m.publishReminders()).catch(() => undefined)
  }, [loaded, session])

  useEffect(() => {
    const bridge = window.meteorDesktop
    if (!bridge || !loaded) return
    const send = (data: Record<string, unknown>) => { void bridge.publish(data).catch(() => undefined) }
    const run = async (req: DesktopRequest, signal: AbortSignal) => {
      if (!await currentScope(scope) || !alive.current || signal.aborted) return fail(changed)
      switch (req.action) {
        case 'parse': {
          const text = req.text?.trim()
          if (!text || text.length > 2000) return fail('请输入 1 到 2000 字的安排。')
          const target = req.target ? targets.find(t => t.key === req.target) : undefined
          if ((req.target && !target) || (req.label && !options.includes(req.label))) return fail('项目或分类有变化，请重新选择。')
          // Protocol 1 keeps the editable text on an error reply. Never issue a
          // save ticket for a question or a failed AI request.
          const prefs = capturePrefs(user.id)
          const useAI = req.ai === true
          if (useAI && !ai) return fail('AI 整理暂不可用，输入已保留。请检查流星 API 连接，或选择本地整理。')
          const suggestions = await parseCapture({
            ...prefs, text, signal, zone, useAI, connection,
            projects: !prefs.autoClassify || req.label ? [] : combined && useAI ? categories : options,
          })
          if (signal.aborted || !await currentScope(scope)) return fail(changed)
          if (suggestions.kind === 'clarify') {
            const hint = suggestions.actions?.includes('attach') ? ' 图片请在日程主窗口添加。' : ''
            return { ...fail(`${questionTitle(suggestions.source)} · ${suggestions.question}${hint}`), resultKind: 'clarify', reason: suggestions.reason }
          }
          if (suggestions.kind === 'error' || (useAI && suggestions.source !== 'ai')) {
            refreshCaptureAccess()
            return { ...fail(`${suggestions.warning || 'AI 整理未完成。'} 输入已保留，可选择本地整理。`), resultKind: 'error' }
          }
          if (!suggestions.tasks.length) return fail(suggestions.answer || suggestions.followUp || '还没找到事项，请补充要做的事。')
          const ticket = uuid()
          review.current = { ticket, destination: target?.patch ?? {}, zone, count: suggestions.tasks.length }
          return { ...suggestions, ticket, tasks: suggestions.tasks.map(t => ({ ...t, project: req.label || t.project })) }
        }
        case 'save': {
          const current = review.current
          if (!current || current.ticket !== req.ticket) return fail('这份预览已经失效，请重新整理。')
          const tasks = reviewedTasks(current, req.tasks)
          if (!tasks) return fail('请检查标题、日期和提醒时间。')
          const added = await saveCapture(tasks, scope)
          review.current = null
          showBulkToast(added.label, added.undoId)
          return { saved: added.ids.length, offline: !online }
        }
        case 'open':
          if (!req.id || !(await desktopTask(req.id)) || !alive.current) return fail('事项已变更。')
          openTaskPanel(req.id)
          return { opened: true }
        case 'complete': {
          const row = summary.rows.find(r => r.id === req.id)
          const t = row?.editable && await desktopTask(row.id, true)
          if (!t || t.completed_at || t.deleted_at) return fail('事项或权限有变化，请刷新。')
          await completeWithUndo(t.id, true)
          return { completed: true }
        }
        case 'today':
          meteorSelection.set({ day: null })
          navigate({ view: 'today' })
          return { opened: true }
        case 'notifications':
          navigate({ view: 'settings', section: 'notifications', page: 'push' })
          return { opened: true }
        case 'dismiss':
        case 'snooze': return notificationAction(req)
        default: return fail('请重新打开日程。')
      }
    }
    const receive = (e: Event) => {
      const req = (e as CustomEvent<DesktopRequest>).detail
      if (!req || req.session !== session) return
      if (req.action === 'refresh') { send(summary); requestSync(0); return }
      if (req.action === 'cancel') {
        if (working.current && review.current === null) working.current.abort()
        review.current = null
        return
      }
      const reply = (data: Record<string, unknown>) => {
        if (alive.current) send({ ...data, kind: 'reply', session, request: req.request })
      }
      if (working.current) { reply(fail('上一项操作还在进行中。')); return }
      if (req.action === 'parse') review.current = null
      const controller = new AbortController()
      working.current = controller
      void run(req, controller.signal).then(answer => { if (!controller.signal.aborted) reply(answer) })
        .catch(err => { if (!controller.signal.aborted) reply(fail(err instanceof DestinationChanged ? changed : '操作未完成，请检查日程后重试。')) })
        .finally(() => { if (working.current === controller) working.current = null })
    }
    window.addEventListener('meteor:desktop', receive)
    send(summary)
    return () => window.removeEventListener('meteor:desktop', receive)
  }, [loaded, session, scope, ai, connection, combined, options, targets, summary, user.id, online, zone])
  return null
}

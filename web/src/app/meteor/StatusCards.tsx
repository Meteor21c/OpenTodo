import { lazy } from '../../lib/lazy'
import { Suspense, useEffect, useState } from 'react'
import { useOnline } from '../../lib/online'
import { has } from '../../lib/shell'
import type { User } from '../../lib/types'
import { Icon } from '../../ui'
import type { Route } from '../router'
import { memoryTitle } from './memoryCopy'
import * as words from './messages'
import * as smart from './smartMessages'
import { SchedulePrefsSheet } from './SchedulePrefsSheet'
import { useCaptureAccess } from './useCaptureAccess'

const MemorySheet = lazy(() => import('./MeteorMemorySheet'))
const ConnectionCard = lazy(() => import('./ConnectionCard'))

// Reading the cards never asks for permission, schedules a reminder or sends a test.
export function StatusCards({ user, visit }: { user: User; visit: (route: Route) => void }) {
  const [expanded, setExpanded] = useState(false)
  const [showPrefs, setShowPrefs] = useState(false)
  const [showMemory, setShowMemory] = useState(false)
  const [notify, setNotify] = useState('正在检查…')
  const online = useOnline()
  const { available, label, privacy, choose, choice } = useCaptureAccess(user)
  useEffect(() => {
    let alive = true
    async function check() {
      if (has('reminders')) {
        const { shellNotificationsEnabled } = await import('../../lib/shellPublish')
        const enabled = await shellNotificationsEnabled()
        if (window.meteorDesktop && enabled) return '桌面提醒 · 查看设置'
        return enabled ? '已启用 · 检查闹钟权限' : '本机提醒未启用'
      }
      const { loadPushState } = await import('../../lib/push')
      const state = await loadPushState()
      if (!state.supported) return '此浏览器不支持推送'
      if (state.permission === 'denied') return '系统通知已关闭'
      if (state.serverUnreachable) return '暂时无法核实'
      if (!state.available) return '服务端推送未开启'
      if (state.needsRenewal) return '需要重新订阅'
      return state.permission === 'granted' && state.enabled && state.notify.reminder && state.serviceWorker
        ? '已开启网页提醒' : '网页提醒未开启'
    }
    void check().then(text => { if (alive) setNotify(text) }, () => { if (alive) setNotify('暂时无法核实') })
    return () => { alive = false }
  }, [online])
  return <>
    <Suspense fallback={null}><ConnectionCard key={user.id} compact manage={() => visit({ view: 'settings', section: 'ai' })} /></Suspense>
    <div className="mt-status-cards">
      <button aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        <Icon name="sparkles" size={18} /><strong>{words.smartStatus}</strong><span>{label}</span></button>
      <button onClick={() => visit({ view: 'settings', section: 'notifications', page: 'push' })}>
        <Icon name="bell" size={18} /><strong>{words.notificationStatus}</strong><span>{notify}</span></button>
    </div>
    {expanded && <div className="mt-options mt-access">
      <p className="mt-note">{privacy}</p>
      {available && <button className="mt-option" role="switch" aria-checked={choice === 'ai'}
        onClick={() => choose(choice === 'ai' ? 'local' : 'ai')}>{words.useAI}<span className="mt-switch" /></button>}
      <button type="button" className="mt-option" onClick={() => setShowPrefs(true)}>
        <Icon name="sliders-horizontal" size={17} />{smart.trackingPrefsTitle}<Icon name="chevron-right" size={16} />
      </button>
      <p className="mt-note">{words.entryHint}</p>
    </div>}
    <div className="mt-options">
      <button className="mt-option" type="button" onClick={() => setShowMemory(true)} data-testid="meteor-memory-open">
        <Icon name="notebook-pen" size={18} />{memoryTitle}<Icon name="chevron-right" size={16} />
      </button>
    </div>
    {showMemory && <Suspense fallback={null}><MemorySheet key={user.id} userId={user.id} onClose={() => setShowMemory(false)} /></Suspense>}
    {showPrefs && <SchedulePrefsSheet userId={user.id} onClose={() => setShowPrefs(false)} />}
  </>
}

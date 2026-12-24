import { useEffect, useState, useSyncExternalStore } from 'react'
import { request } from '../../lib/api'
import { readEnum, writeString } from '../../lib/deviceStorage'
import { useEncryption } from '../../lib/e2ee'
import { useOnline } from '../../lib/online'
import { platform } from '../../lib/platform'
import { createSignal } from '../../lib/store'
import type { User } from '../../lib/types'

const changes = createSignal()
const accessChanges = createSignal()
export function needsAccessRefresh(reason?: string) {
  return !!reason && ['connection_rejected', 'connection_required', 'provider_changed', 'assistant_disabled', 'provider_forbidden'].includes(reason)
}
export function refreshCaptureAccess() {
  accessChanges.notify()
}
function subscribe(refresh: () => void) {
  const off = changes.subscribe(refresh)
  const other = platform.prefs.onChange(key => { if (!key || key.startsWith('ot.meteor.consent.')) refresh() })
  return () => { off(); other() }
}

type Status = { available: boolean; connection?: string; standalone?: boolean; reason?: 'check' }
type Access = 'loading' | 'connect' | 'check' | 'error' | 'ready' | 'offline' | 'encrypted'
const labels = {
  loading: '正在检查连接…', connect: '请先连接流星 API', check: '请检查流星 API 连接',
  error: '暂时无法读取连接状态', offline: '离线 · 本地整理', encrypted: '加密 · 仅本地',
}

// Both the bottom field and My Settings read the same account-specific choice.
// Checking availability must never submit user text or initiate a model call.
export function useCaptureAccess(user: Pick<User, 'id' | 'role'>) {
  const online = useOnline(), enc = useEncryption()
  const encrypted = enc.enabled || enc.recordMissing || !!enc.migration
  const eligible = !encrypted && online
  const account = 'ot.meteor.consent.' + user.id
  const [status, setStatus] = useState<{ account: string; result?: Status }>()
  const current = status?.account === account ? status : undefined
  const result = current?.result
  const connection = result?.available && typeof result.connection === 'string' ? result.connection : undefined
  // An old availability bit by itself is never authority to bill anyone.
  const standalone = user.role === 'owner' && result?.available && result.standalone === true
  const access: Access = encrypted ? 'encrypted' : !online ? 'offline' : !current ? 'loading' :
    !result ? 'error' : connection || standalone ? 'ready' : result.reason === 'check' ? 'check' : 'connect'
  const available = access === 'ready'
  const key = account + (connection ? '.personal' : '')
  const choice = useSyncExternalStore(subscribe, () => readEnum(key, ['ask', 'local', 'ai'] as const, connection ? 'ai' : 'ask'))
  function choose(next: 'local' | 'ai') {
    if (!available) return
    writeString(key, next)
    changes.notify()
  }
  useEffect(() => {
    if (!eligible) { setStatus(undefined); return }
    let controller: AbortController | undefined
    function update() {
      controller?.abort()
      controller = new AbortController()
      const signal = controller.signal
      void request<Status>('GET', '/api/meteor/status', undefined, false, { signal, timeoutMs: 6000 })
        .then(r => {
          if (!signal.aborted) setStatus({ account, result: typeof r?.available === 'boolean' ? r : undefined })
        })
        .catch(() => { if (!signal.aborted) setStatus({ account }) })
    }
    function visible() { if (document.visibilityState === 'visible') update() }
    update()
    const off = accessChanges.subscribe(update)
    document.addEventListener('visibilitychange', visible)
    window.addEventListener('focus', visible)
    return () => {
      controller?.abort()
      off()
      document.removeEventListener('visibilitychange', visible)
      window.removeEventListener('focus', visible)
    }
  }, [eligible, account])
  const label = access === 'ready' ? choice === 'ai' ? '已启用 AI' : 'AI 可用 · 未启用' : labels[access]
  const privacy = available ? '提交时发送本次文字、所附图片与日期时区。核对和规划按设置参考相关日程。综合规划可用地点查询天气和路线。本地整理无需联网。' :
    encrypted ? '加密账号仅在本机整理。' : !online ? '设备已离线，仍可在本机整理。' :
    access === 'loading' ? label : label + '。仍可在本机整理。'
  return { access, available, choice, choose, label, privacy, connection }
}

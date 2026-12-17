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
export function refreshCaptureAccess() {
  accessChanges.notify()
}
function subscribe(refresh: () => void) {
  const off = changes.subscribe(refresh)
  const other = platform.prefs.onChange(key => { if (!key || key.startsWith('ot.meteor.consent.')) refresh() })
  return () => { off(); other() }
}

// Both the bottom field and My Settings read the same account-specific choice.
// Checking availability must never submit user text or initiate a model call.
export function useCaptureAccess(user: Pick<User, 'id' | 'role'>, check = true) {
  const online = useOnline(), enc = useEncryption()
  const encrypted = enc.enabled || enc.recordMissing || !!enc.migration
  const eligible = !encrypted && online
  const account = 'ot.meteor.consent.' + user.id
  const [status, setStatus] = useState<{ account: string; available: boolean; connection?: string } | null>(null)
  const connection = status?.account === account && status.available ? status.connection : undefined
  const key = account + (connection ? '.personal' : '')
  const choice = useSyncExternalStore(subscribe, () => readEnum(key, ['ask', 'local', 'ai'] as const, connection ? 'ai' : 'ask'))
  function choose(next: 'local' | 'ai') {
    writeString(key, next)
    changes.notify()
  }
  useEffect(() => {
    if (!eligible) return
    let controller: AbortController | undefined
    function update() {
      controller?.abort()
      controller = new AbortController()
      const signal = controller.signal
      void request<{ available: boolean; connection?: string }>('GET', '/api/meteor/status', undefined, false, { signal })
        .then(r => { if (!signal.aborted) setStatus({ account, available: r?.available === true, connection: r?.connection }) })
        .catch(() => { if (!signal.aborted) setStatus({ account, available: false }) })
    }
    function visible() { if (document.visibilityState === 'visible') update() }
    update()
    const off = accessChanges.subscribe(update)
    document.addEventListener('visibilitychange', visible)
    return () => { controller?.abort(); off(); document.removeEventListener('visibilitychange', visible) }
  }, [eligible, account])
  // A member must have a personal revision. Never interpret the owner's
  // legacy availability flag as permission to spend the owner's quota.
  const available = eligible && (!!connection || (user.role === 'owner' && (!check || (status?.account === account && status.available))))
  const label = encrypted ? '加密 · 仅本地' : !online ? '离线 · 本地整理' : !eligible ? '仅本地整理' :
    status?.account !== account ? '正在检查…' : !available ? '本地整理' : choice === 'ai' ? '已启用 AI' : 'AI 可用 · 未启用'
  const privacy = available ? '启用后，提交时会将本段文字、启用的分类名称、所选日期、时区和提醒偏好发送给已配置的模型。本地整理无需联网。' :
    encrypted ? '加密账号仅在本机整理。' : !online ? '设备已离线，仍可在本机整理。' :
    eligible ? '当前未检测到可用的智能录入服务，提交后会在本机整理。' : '当前账号使用本机整理，无需连接模型。'
  return { available, choice, choose, label, privacy, connection }
}

import { compareVersions, MANIFEST_PATH, parseList, sha256Hex, verifyList } from '../../lib/appCode'
import type { UpdateProgress } from '../../lib/appInstall'
import { loadTrust, type TrustRecord } from '../../lib/appTrust'
import { readString, writeString } from '../../lib/deviceStorage'
import { createStore } from '../../lib/store'
import current from './release.json'

declare const __APP_KEYS__: string[]
export { current }
export type Release = typeof current
export type Result = Release | 'current' | 'unknown' | 'offline' | 'refused'
export const available = createStore<Release | null>('meteorStableRelease', null)
export const updateProgress = createStore<UpdateProgress | null>('meteorUpdateProgress', null)
export const releaseText = {
  desktop: '桌面客户端', settings: '桌面偏好设置', review: '查看桌面更新',
  nativeFound: (v: string) => '可更新桌面客户端至 ' + v,
  okay: '好', updates: '更新内容', check: '检查更新', checking: '正在检查…', now: '刷新更新', updating: '正在更新界面…', later: '稍后',
  downloading: (done: number, total: number) => '正在下载更新（' + done + ' / ' + total + ' 个文件）',
  verifying: '正在校验并准备更新…',
  offline: '当前离线，联网后再试。', unknown: '暂时无法检查，请稍后重试。',
  current: '已是最新版本', refused: '未通过版本校验，请稍后重试。',
  anyway: '仍然刷新', unsaved: '还有草稿或未同步的修改。建议先保存并完成同步。',
  hint: '请先保存正在编辑的内容。', updatingHint: '正在加载并切换至新版界面，请稍候…', source: '查看源码', collapse: '收起', brand: '流星日程',
  found: (v: string) => '流星日程 ' + v + ' 已就绪', installed: (v: string) => '已更新到 ' + v,
}
const DEFERRED = 'meteor.updateDeferred'
const SEEN = 'meteor.releaseSeen'
export function deferRelease(build: string, now = Date.now()) {
  writeString(DEFERRED, build + '/' + (now + 6 * 60 * 60 * 1000))
}
export function deferred(build: string, now = Date.now()) {
  const [id, until] = (readString(DEFERRED) ?? '').split('/')
  return id === build && Number(until) > now
}
export function markSeen() {
  const last = readString(SEEN)
  writeString(SEEN, current.build)
  return !!last && compareVersions(current.build.slice(1), last.slice(1)) > 0
}

// The display version and build must both move forward. Only text crosses the
// release boundary, never a document, action URL or HTML from the server.
export function candidate(raw: unknown, version: string): Result {
  const data = raw as Partial<Release> | null
  if (!data || data.product !== current.product || data.channel !== 'stable' ||
      data.build !== 'v' + version || !/^\d+\.\d+\.\d+-meteor\.[1-9]\d*$/.test(version) ||
      typeof data.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(data.version) ||
      typeof data.date !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(data.date) ||
      !Array.isArray(data.notes) || !data.notes.length || data.notes.length > 6 ||
      !data.notes.every(n => typeof n === 'string' && n.trim() && n.length <= 128)) return 'refused'
  if (data.build === current.build && data.version === current.version) return 'current'
  if (compareVersions(version, current.build.slice(1)) <= 0 ||
      compareVersions(data.version, current.version) <= 0) return 'refused'
  return data as Release
}

export function fromTrust(r: TrustRecord | null): Result {
  if (!r?.current) return 'unknown'
  if (r.mode !== 'signed' || !r.verified || r.verified.payloadHash !== r.current.payloadHash ||
      r.verified.version !== r.current.version || !r.lastCheck?.passed) return 'refused'
  return candidate(r.current.meteor, r.current.version)
}

export async function installed(): Promise<Result> {
  return fromTrust(await loadTrust().catch(() => null))
}

const CHECK_STALL_MS = 45_000
const CHECK_MAX_MS = 5 * 60_000

async function ask(worker: ServiceWorker): Promise<Result> {
  const outcome = await new Promise<string>(resolve => {
    const workers = navigator.serviceWorker
    let channel: MessageChannel
    let stallTimer: ReturnType<typeof setTimeout>
    const finish = (value: string) => {
      clearTimeout(stallTimer)
      clearTimeout(maxTimer)
      workers.removeEventListener('controllerchange', changed)
      workers.removeEventListener('message', onMessage)
      channel.port1.close()
      resolve(value)
    }
    const resetStall = () => {
      clearTimeout(stallTimer)
      stallTimer = setTimeout(() => finish('unavailable'), CHECK_STALL_MS)
    }
    const send = (target: ServiceWorker) => {
      channel = new MessageChannel()
      channel.port1.onmessage = e => finish(e.data)
      try {
        target.postMessage({ type: 'opentodo-app', check: true }, [channel.port2])
      } catch { finish('unavailable') }
    }
    const onMessage = (e: Event) => {
      const data = (e as MessageEvent).data as { type?: string; state?: string; progress?: UpdateProgress | null } | undefined
      if (data?.type !== 'opentodo-app' || data.state !== 'progress') return
      updateProgress.set(data.progress ?? null)
      if (data.progress) resetStall()
    }
    const changed = () => {
      channel.port1.close()
      resetStall()
      if (workers.controller) send(workers.controller)
      else finish('unavailable')
    }
    stallTimer = setTimeout(() => finish('unavailable'), CHECK_STALL_MS)
    const maxTimer = setTimeout(() => finish('unavailable'), CHECK_MAX_MS)
    workers.addEventListener('controllerchange', changed)
    workers.addEventListener('message', onMessage)
    send(worker)
  })
  if (outcome === 'refused') return 'refused'
  if (outcome !== 'unchanged' && outcome !== 'installed') return 'unknown'
  return installed()
}

// A web view with no worker can still check the exact same operator signature.
// Installed PWAs only offer a reload once the signed assets are actually staged.
export async function checkRelease(): Promise<Result> {
  if (navigator.onLine === false) return 'offline'
  try {
    const workers = navigator.serviceWorker
    // The previous worker recognizes 'check' but cannot reply on a message port.
    // During handover bind the signed response to the exact staged bytes.
    const record = workers?.controller ? await loadTrust() : null
    const worker = workers?.controller
    if (worker && (!record?.current || record.current.meteor !== undefined)) return await ask(worker)
    const response = await fetch('/' + MANIFEST_PATH, {
      cache: 'no-store', credentials: 'same-origin', redirect: 'error', signal: AbortSignal.timeout(15_000),
    })
    if (!response.ok) return 'unknown'
    const list = parseList(await response.text())
    const trusted = worker && record ? record.keys : __APP_KEYS__
    if (!list || list.manifest.build || !('signer' in await verifyList(list, trusted))) return 'refused'
    if (worker && record?.current) {
      if (await sha256Hex(list.payload) !== record.current.payloadHash) {
        worker.postMessage({ type: 'opentodo-app', check: true })
        return 'unknown'
      }
      return fromTrust({ ...record, current: { ...record.current, meteor: list.manifest.meteor } })
    }
    return candidate(list.manifest.meteor, list.manifest.version)
  } catch { return 'unknown' }
}

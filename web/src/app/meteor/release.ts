import { compareVersions, MANIFEST_PATH, parseList, verifyList } from '../../lib/appCode'
import { loadTrust, type TrustRecord } from '../../lib/appTrust'
import { readString, writeString } from '../../lib/deviceStorage'
import { createStore } from '../../lib/store'
import current from './release.json'

declare const __APP_KEYS__: string[]
export { current }
export type Release = typeof current
export type Result = Release | 'current' | 'unknown' | 'offline' | 'refused'
export const available = createStore<Release | null>('meteorStableRelease', null)
export const releaseText = {
  okay: '好', updates: '更新内容', check: '检查更新', checking: '正在检查…', now: '刷新更新', later: '稍后',
  offline: '当前离线，联网后再试。', unknown: '暂时无法检查，请稍后重试。',
  current: '已是最新版本', refused: '未通过版本校验，请稍后重试。',
  anyway: '仍然刷新', unsaved: '还有草稿或未同步的修改。建议先保存并完成同步。',
  hint: '请先保存正在编辑的内容。', source: '查看源码', collapse: '收起', brand: '流星日程',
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

async function ask(worker: ServiceWorker): Promise<Result> {
  const channel = new MessageChannel()
  const outcome = await new Promise<string>(resolve => {
    const finish = (value: string) => {
      clearTimeout(timeout)
      channel.port1.close()
      resolve(value)
    }
    const timeout = setTimeout(() => finish('unavailable'), 25_000)
    channel.port1.onmessage = e => finish(e.data)
    try {
      worker.postMessage({ type: 'opentodo-app', check: true }, [channel.port2])
    } catch { finish('unavailable') }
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
    const worker = navigator.serviceWorker?.controller
    if (worker) return await ask(worker)
    const response = await fetch('/' + MANIFEST_PATH, {
      cache: 'no-store', credentials: 'same-origin', redirect: 'error', signal: AbortSignal.timeout(15_000),
    })
    if (!response.ok) return 'unknown'
    const list = parseList(await response.text())
    if (!list || list.manifest.build || !('signer' in await verifyList(list, __APP_KEYS__))) return 'refused'
    return candidate(list.manifest.meteor, list.manifest.version)
  } catch { return 'unknown' }
}

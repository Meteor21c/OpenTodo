import { useLiveQuery } from 'dexie-react-hooks'
import { db, localEpoch } from './db'
import { encryptionSnapshot } from './e2ee'
import { shareCandidatesPref } from './meteorCapture'
import { uuid } from './ids'
import { getDeviceId, mutate, mutationTables } from './ops'
import { currentUserId } from './sharing'
import { readWorkspaceState } from './workspaces'
import { memoryLabel, normalizeRule, selectHints, type MemoryRule, type ScheduleMemory, type ScheduleHint } from './meteorMemoryRules'

export { memoryLabel, memoryStatus, type MemoryRule, type ScheduleMemory } from './meteorMemoryRules'

export async function readScheduleMemories(): Promise<ScheduleMemory[]> {
  const rows = await db.meteorMemories.toArray()
  return rows.flatMap(row => {
    if (row.deleted_at != null || !row.value || row.value.length > 4096) return []
    try {
      const data = JSON.parse(row.value)
      const rule = data.v === 1 && normalizeRule(data)
      return rule ? [{ ...rule, id: row.id, createdAt: row.created_at }] : []
    } catch { return [] }
  }).sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id))
}

export function useScheduleMemories(): ScheduleMemory[] {
  return useLiveQuery(readScheduleMemories, [], [])
}

async function write<T>(fn: (owner: string) => Promise<T>): Promise<T> {
  const epoch = localEpoch()
  const owner = await currentUserId()
  await getDeviceId()
  return db.transaction('rw', mutationTables(), async () => {
    const enc = encryptionSnapshot()
    if (!owner || epoch !== localEpoch() || owner !== await currentUserId() || (enc.enabled && !enc.unlocked) || enc.recordMissing || enc.migration || enc.updateRequired) throw new Error('Schedule memory unavailable')
    return fn(owner)
  })
}

export async function saveScheduleMemory(input: MemoryRule, id?: string): Promise<string> {
  const rule = normalizeRule(input)
  if (!rule) throw new Error('Invalid schedule rule')
  const value = JSON.stringify({ v: 1, ...rule })
  return write(async () => {
    const rows = await readScheduleMemories()
    const existing = rows.find(r => r.id === id)
    if (id && !existing) throw new Error('Schedule rule removed')
    const duplicate = rows.find(r => r.id !== id && JSON.stringify({ v: 1, ...normalizeRule(r) }) === value)
    if (!id && duplicate) return duplicate.id
    const key = id ?? uuid()
    await mutate('meteor_memory', key, { value, ...(!id ? { created_at: Date.now(), deleted_at: null } : {}) })
    return key
  })
}

export async function deleteScheduleMemory(id: string): Promise<() => Promise<void>> {
  return write(async owner => {
    const before = await db.meteorMemories.get(id)
    if (!before || before.deleted_at != null) throw new Error('Schedule rule removed')
    await mutate('meteor_memory', id, { deleted_at: Date.now() })
    const removed = await db.meteorMemories.get(id)
    return () => write(async current => {
      const row = await db.meteorMemories.get(id)
      if (current !== owner || row?.deleted_at == null || row.value !== before.value || JSON.stringify(row._clock.deleted_at) !== JSON.stringify(removed?._clock.deleted_at)) throw new Error('Schedule rule changed')
      await mutate('meteor_memory', id, { deleted_at: null })
    })
  })
}

export function memoryMarkdown(rows: ScheduleMemory[]) {
  const lines = rows.filter(r => r.source !== 'blocked').map(r => {
    const days = r.weekdays?.length ? '周' + r.weekdays.map(d => '一二三四五六日'[d - 1]).join('、') : '每天'
    const range = [r.from && r.from + ' 起', r.until && r.until + ' 止'].filter(Boolean).join(' ')
    return '- ' + [memoryLabel(r), days, range, r.paused && '已暂停', r.source === 'learned' ? '学习后确认' : '手动设置', r.share ? '允许综合规划参考' : '只在设备上使用'].filter(Boolean).join(' · ')
  })
  return ['# 日程记忆', '', ...lines, ''].join('\n')
}

export function usePersonalRules(enabled: boolean) {
  const rows = useScheduleMemories()
  const personal = useLiveQuery(async () => enabled && rows.length > 0 && await personalMemorySpace(), [enabled, rows.length], false)
  return enabled && personal ? rows : []
}

async function personalMemorySpace(verified = false) {
  const owner = await currentUserId()
  const state = await readWorkspaceState()
  const space = state.list.find(w => w.id === state.current)
  if (!owner || state.all || (verified && !space)) return false
  return !space || (space.ownerId === owner && !(await db.workspaceMembers.where('workspaceId').equals(space.id).toArray()).some(m => m.userId !== owner))
}

export async function planningHints(text: string, range: { from: string; to: string }): Promise<ScheduleHint[]> {
  try {
    const epoch = localEpoch()
    const { memorySyncReady } = await import('./sync')
    const safe = () => {
      const enc = encryptionSnapshot()
      return !enc.enabled && !enc.recordMissing && !enc.migration && !enc.updateRequired && memorySyncReady() && epoch === localEpoch()
    }
    const owner = await currentUserId()
    if (!owner || !safe() || !await personalMemorySpace(true)) return []
    const rows = await readScheduleMemories()
    return owner === await currentUserId() && shareCandidatesPref(owner) && safe() ? selectHints(rows, text, range.from, range.to) : []
  } catch { return [] } // Optional context must never block the original request.
}

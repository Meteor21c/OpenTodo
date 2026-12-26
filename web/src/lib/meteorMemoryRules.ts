// Rules are data, never a free-form system prompt. The model sees only a
// projection of a matching rule, never the user's keyword or usage history.
import { addDaysISO, logicalToday } from './dates'
import { learningActivity } from './meteorActivity'

export interface MemoryRule {
  kind: 'duration' | 'reminder' | 'hours' | 'break' | 'buffer' | 'prefer'
  activity: string
  minutes?: number
  start?: string
  end?: string
  period?: 'morning' | 'afternoon' | 'evening'
  weekdays?: number[]
  from?: string
  until?: string
  paused: boolean
  share: boolean
  source: 'manual' | 'learned' | 'blocked'
}
export type ScheduleMemory = MemoryRule & { id: string; createdAt: number }
export type ScheduleHint = Pick<MemoryRule, 'kind' | 'minutes' | 'start' | 'end' | 'period'> & { activity?: string }
const validDate = (s: string) => typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s
const time = (s?: string) => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s)
const limits = { duration: [5, 720], reminder: [0, 1440], buffer: [0, 180] } as const

export function normalizeRule(r: MemoryRule): MemoryRule | null {
  if (!r || typeof r.activity !== 'string' || r.activity.length > 16 || /[\u0000-\u001f<>]/u.test(r.activity) ||
    typeof r.paused !== 'boolean' || typeof r.share !== 'boolean' || !['manual', 'learned', 'blocked'].includes(r.source)) return null
  const { kind, source } = r
  const activity = ['duration', 'reminder', 'prefer'].includes(kind) ? r.activity.trim() : ''
  if (source !== 'manual' && (!(kind === 'duration' || kind === 'reminder') || !activity || learningActivity(activity) !== activity)) return null
  if (source === 'blocked') return { kind, activity, source, paused: true, share: false }
  if ((r.from && !validDate(r.from)) || (r.until && !validDate(r.until)) || (r.from && r.until && r.from > r.until)) return null
  if (r.weekdays != null && (!Array.isArray(r.weekdays) || r.weekdays.length > 7 || r.weekdays.some(d => !Number.isInteger(d) || d < 1 || d > 7))) return null
  const rule: MemoryRule = { kind, activity, source, paused: r.paused, share: r.share,
    ...(r.weekdays?.length ? { weekdays: [...new Set(r.weekdays)].sort() } : {}), ...(r.from ? { from: r.from } : {}), ...(r.until ? { until: r.until } : {}) }
  if (kind === 'hours' || kind === 'break') return time(r.start) && time(r.end) && r.start! < r.end! ? { ...rule, start: r.start, end: r.end } : null
  if (kind === 'prefer') return r.period && ['morning', 'afternoon', 'evening'].includes(r.period) ? { ...rule, period: r.period } : null
  if (kind !== 'duration' && kind !== 'reminder' && kind !== 'buffer') return null
  const [min, max] = limits[kind]
  return r.minutes != null && Number.isInteger(r.minutes) && r.minutes >= min && r.minutes <= max ? { ...rule, minutes: r.minutes } : null
}

export function memoryStatus(r: MemoryRule, day = logicalToday()) {
  if (r.source === 'blocked') return 'blocked'
  if (r.until && r.until < day) return 'expired'
  if (r.paused) return 'paused'
  if (r.from && r.from > day) return 'future'
  return 'active'
}

export function memoryLabel(r: ScheduleHint & { source?: MemoryRule['source'] }) {
  const prefix = r.activity ? r.activity + ' · ' : ''
  if (r.source === 'blocked') return prefix + (r.kind === 'duration' ? '预计时长' : '提前提醒')
  const label = {
    duration: '预留 ' + r.minutes + ' 分钟', reminder: r.minutes === 0 ? '准时提醒' : '提前 ' + r.minutes + ' 分钟提醒',
    buffer: '通勤多留 ' + r.minutes + ' 分钟', hours: '工作 ' + r.start + '–' + r.end, break: '休息 ' + r.start + '–' + r.end,
    prefer: '优先安排在' + (r.period === 'morning' ? '上午' : r.period === 'afternoon' ? '下午' : '晚上'),
  }
  return prefix + label[r.kind]
}

function applies(r: MemoryRule, day: string) {
  return memoryStatus(r, day) === 'active' && (!r.weekdays?.length || r.weekdays.includes(new Date(day + 'T12:00:00Z').getUTCDay() || 7))
}

// More specific rules win. Resolve before filtering consent: a private exception
// also prevents an older, shareable default from reaching the model.
export function matchingRules(rows: readonly ScheduleMemory[], day: string, title: string, request: string) {
  const category = learningActivity(title)
  const weight = (r: MemoryRule) => Number(!!r.activity) * 8 + Number(!!r.from || !!r.until) * 4 + Number(!!r.weekdays?.length) * 2 + Number(r.source === 'manual')
  return rows.filter(r => applies(r, day) && (!r.activity || title.toLowerCase().includes(r.activity.toLowerCase()) || category === r.activity) &&
    !(r.kind === 'reminder' && /提醒|闹钟|通知|remind/i.test(request)) &&
    !(r.kind === 'duration' && /半小时|刻钟|[\d一二两三四五六七八九十]+\s*(?:分钟|小时|个小时|min\b|hours?\b)/i.test(request)) &&
    !((r.kind === 'prefer' || r.kind === 'hours') && /早上|上午|中午|下午|晚上|傍晚|凌晨|\d{1,2}[:：点时]/.test(request)) &&
    !(r.kind === 'buffer' && !/通勤|骑车|驾车|步行|开车|出发|坐车|公交|地铁|路上|车程|出行|赶往|往返/.test(title)))
    .sort((a, b) => weight(b) - weight(a) || b.createdAt - a.createdAt || a.id.localeCompare(b.id))
    .filter((r, i, all) => r.kind === 'break' || all.findIndex(o => o.kind === r.kind) === i)
}

export function selectHints(rows: readonly ScheduleMemory[], text: string, from: string, to: string): ScheduleHint[] {
  if (!validDate(from) || !validDate(to) || to < from || to > addDaysISO(from, 6)) return []
  let matches = matchingRules(rows, from, text, text).filter(r => r.share)
  for (let d = addDaysISO(from, 1); d <= to && matches.length; d = addDaysISO(d, 1)) {
    const applicable = new Set(matchingRules(rows, d, text, text))
    matches = matches.filter(r => applicable.has(r))
  }
  return matches.flatMap(r => {
    // User-defined keywords are exclusively local. Only the closed activity
    // vocabulary may be supplied as model context.
    if (r.activity && learningActivity(r.activity) !== r.activity) return []
    const { kind, minutes, start, end, period } = r
    return [{ kind, ...(r.activity ? { activity: r.activity } : {}), ...(minutes != null ? { minutes } : {}),
      ...(start && end ? { start, end } : {}), ...(period ? { period } : {}) }]
  }).slice(0, 3)
}

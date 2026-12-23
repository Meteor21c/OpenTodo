// Pure Chinese recurrence formatting, structured rule builder, offline Chinese
// recurrence extraction, and batch timetable week-span helpers built directly on
// OpenTodo's canonical recurrence grammar (web/src/lib/recurrence.ts).
import { addDaysISO, daysBetweenISO } from './dates'
import { MAX_PROJECTIONS } from './occurrences'
import { canonicalOf, parseRule, type Rule } from './recurrence'

/** ISO weekday 1 (Monday) .. 7 (Sunday) for a YYYY-MM-DD civil date. */
function dayOfWeek(isoDate: string): number {
  return new Date(isoDate + 'T12:00:00Z').getUTCDay() || 7
}

export type RepeatFrequency = 'none' | 'daily' | 'weekday' | 'weekly' | 'biweekly' | 'monthly' | 'yearly'
export type RepeatEndMode = 'forever' | 'until' | 'count'
export type WeekParity = 'all' | 'odd' | 'even'

export interface StructuredRecurrence {
  frequency: RepeatFrequency
  /** ISO weekday numbers 1 (Mon) .. 7 (Sun), sorted ascending. Used for weekly / biweekly. */
  weekdays: number[]
  endMode: RepeatEndMode
  until: string
  count: number
  /** Preserves exotic upstream canonical rules (e.g. "every 2nd tuesday") untouched until edited. */
  customRaw?: string
}

const WEEKDAY_EN = ['', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] as const
export const WEEKDAY_CN = ['', '一', '二', '三', '四', '五', '六', '日'] as const

const MONTH_CN = ['', '1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'] as const

function maskToWeekdays(mask: number): number[] {
  const out: number[] = []
  for (let wd = 1; wd <= 7; wd++) {
    if (mask & (1 << wd)) out.push(wd)
  }
  return out
}

function weekdaysToMask(wds: readonly number[]): number {
  let mask = 0
  for (const wd of wds) {
    if (wd >= 1 && wd <= 7) mask |= 1 << wd
  }
  return mask
}

function formatWeekdaysCn(wds: readonly number[]): string {
  return wds.map((wd) => WEEKDAY_CN[wd]).filter(Boolean).join('、')
}

function formatEndSuffix(rule: Rule): string {
  if (rule.until) return ` · 至 ${rule.until}`
  if (rule.count > 0) return ` · 共 ${rule.count} 次`
  return ''
}

function formatOrdinalCn(ord: number): string {
  return ord < 0 ? '最后一个' : `第${ord}个`
}

/** Render any canonical OpenTodo recurrence rule in concise Chinese. */
export function formatRecurrenceChinese(raw: string | null | undefined): string {
  const s = (raw ?? '').trim()
  if (!s) return '不重复'
  const parsed = parseRule(s)
  if (!parsed.ok) return s
  const r = parsed.rule
  let head = ''
  switch (r.kind) {
    case 'interval': {
      const unitCn = r.unit === 'day' ? '天' : r.unit === 'week' ? '周' : r.unit === 'month' ? '个月' : '年'
      if (r.interval === 1) {
        head = r.unit === 'month' ? '每月' : `每${unitCn}`
      } else if (r.interval === 2 && r.unit === 'week') {
        head = '每两周（隔周）'
      } else {
        head = `每 ${r.interval} ${unitCn}`
      }
      if (r.afterCompletion) head += '（完成后）'
      break
    }
    case 'weekday':
      head = '每个工作日'
      break
    case 'weekdays': {
      const wds = maskToWeekdays(r.days)
      const daysText = formatWeekdaysCn(wds)
      if (r.interval <= 1) head = `每周${daysText}`
      else if (r.interval === 2) head = `每两周（隔周）周${daysText}`
      else head = `每 ${r.interval} 周的周${daysText}`
      break
    }
    case 'monthDay':
      head = `每月 ${r.monthDays.map((d) => `${d}日`).join('、')}`
      break
    case 'lastDay':
      head = '每月最后一天'
      break
    case 'workday':
      head = `${r.interval && r.interval > 1 ? `每 ${r.interval} 个月` : '每月'}${formatOrdinalCn(r.ordinal)}工作日`
      break
    case 'nthWeekday': {
      const wdCn = `周${WEEKDAY_CN[r.weekday] ?? ''}`
      if (r.month) head = `每年${MONTH_CN[r.month] ?? ''}${formatOrdinalCn(r.ordinal)}${wdCn}`
      else head = `${r.interval && r.interval > 1 ? `每 ${r.interval} 个月` : '每月'}${formatOrdinalCn(r.ordinal)}${wdCn}`
      break
    }
  }
  return head + formatEndSuffix(r)
}

/** Convert a canonical rule string into editable structured form for Chinese UI controls. */
export function toStructuredRecurrence(raw: string | null | undefined, fallbackDueDate?: string): StructuredRecurrence {
  const defaultWd = fallbackDueDate && /^\d{4}-\d\d-\d\d$/.test(fallbackDueDate) ? [dayOfWeek(fallbackDueDate)] : [1]
  const s = (raw ?? '').trim()
  if (!s) return { frequency: 'none', weekdays: defaultWd, endMode: 'forever', until: '', count: 8 }
  const parsed = parseRule(s)
  if (!parsed.ok) return { frequency: 'none', weekdays: defaultWd, endMode: 'forever', until: '', count: 8, customRaw: s }
  const r = parsed.rule
  const endMode: RepeatEndMode = r.until ? 'until' : r.count > 0 ? 'count' : 'forever'
  const until = r.until ?? ''
  const count = r.count > 0 ? r.count : 8

  if (r.kind === 'interval' && !r.afterCompletion) {
    if (r.interval === 1 && r.unit === 'day') return { frequency: 'daily', weekdays: defaultWd, endMode, until, count }
    if (r.interval === 1 && r.unit === 'week') return { frequency: 'weekly', weekdays: defaultWd, endMode, until, count }
    if (r.interval === 2 && r.unit === 'week') return { frequency: 'biweekly', weekdays: defaultWd, endMode, until, count }
    if (r.interval === 1 && r.unit === 'month') return { frequency: 'monthly', weekdays: defaultWd, endMode, until, count }
    if (r.interval === 1 && r.unit === 'year') return { frequency: 'yearly', weekdays: defaultWd, endMode, until, count }
  }
  if (r.kind === 'weekday') {
    return { frequency: 'weekday', weekdays: [1, 2, 3, 4, 5], endMode, until, count }
  }
  if (r.kind === 'weekdays' && (r.interval <= 1 || r.interval === 2)) {
    const wds = maskToWeekdays(r.days)
    return {
      frequency: r.interval === 2 ? 'biweekly' : 'weekly',
      weekdays: wds.length ? wds : defaultWd,
      endMode,
      until,
      count,
    }
  }
  return { frequency: 'none', weekdays: defaultWd, endMode, until, count, customRaw: parsed.canonical }
}

/** Build a canonical OpenTodo recurrence rule string from structured Chinese UI controls. */
export function buildCanonicalRecurrence(spec: StructuredRecurrence, fallbackDueDate?: string): string | null {
  if (spec.frequency === 'none') return null
  const defaultWd = fallbackDueDate && /^\d{4}-\d\d-\d\d$/.test(fallbackDueDate) ? dayOfWeek(fallbackDueDate) : 1
  const cleanWds = [...new Set(spec.weekdays.filter((w) => w >= 1 && w <= 7))].sort((a, b) => a - b)
  const wds = cleanWds.length ? cleanWds : [defaultWd]
  let base = ''
  switch (spec.frequency) {
    case 'daily':
      base = 'every day'
      break
    case 'weekday':
      base = 'every weekday'
      break
    case 'weekly':
      base = `every ${wds.map((w) => WEEKDAY_EN[w]).join(', ')}`
      break
    case 'biweekly':
      base = `every 2 weeks on ${wds.map((w) => WEEKDAY_EN[w]).join(', ')}`
      break
    case 'monthly':
      base = 'every month'
      break
    case 'yearly':
      base = 'every year'
      break
  }
  if (spec.endMode === 'until' && /^\d{4}-\d\d-\d\d$/.test(spec.until)) {
    base += ` until ${spec.until}`
  } else if (spec.endMode === 'count' && Number.isInteger(spec.count) && spec.count >= 1 && spec.count <= 10000) {
    base += ` for ${spec.count} times`
  }
  const parsed = parseRule(base)
  return parsed.ok ? parsed.canonical : null
}

/** Return the Monday (ISO YYYY-MM-DD) of the week containing `isoDate`. */
export function weekMondayOf(isoDate: string): string {
  const wd = dayOfWeek(isoDate) // 1..7
  return addDaysISO(isoDate, -(wd - 1))
}

/** Given Week 1 Monday and total active weeks (e.g. 8 or 16), compute inclusive end date (Sunday of final week). */
export function endDateForWeeks(startMonday: string, weeks: number): string {
  const safeWeeks = Math.max(1, Math.min(260, Math.trunc(weeks)))
  return addDaysISO(weekMondayOf(startMonday), safeWeeks * 7 - 1)
}

/** Replace or clear the end condition (`until` / `for N times`) on any canonical rule string. */
export function rewriteRecurrenceEnd(
  raw: string,
  end: { mode: 'forever' } | { mode: 'until'; until: string } | { mode: 'count'; count: number },
): string | null {
  const parsed = parseRule(raw.trim())
  if (!parsed.ok) return null
  const r: Rule = {
    ...parsed.rule,
    until: end.mode === 'until' && /^\d{4}-\d\d-\d\d$/.test(end.until) ? end.until : null,
    count: end.mode === 'count' && Number.isInteger(end.count) && end.count >= 1 && end.count <= 10000 ? end.count : 0,
  }
  return canonicalOf(r)
}

/** Switch a weekly/biweekly rule between every-week (interval 1) and biweekly (interval 2), preserving weekdays and end bounds. */
export function rewriteRecurrenceInterval(raw: string, weekInterval: 1 | 2, fallbackDueDate?: string): string | null {
  const parsed = parseRule(raw.trim())
  if (!parsed.ok) return null
  const r = parsed.rule
  const defaultWd = fallbackDueDate && /^\d{4}-\d\d-\d\d$/.test(fallbackDueDate) ? dayOfWeek(fallbackDueDate) : 1
  if (r.kind === 'weekdays') {
    const next: Rule = { ...r, interval: weekInterval }
    return canonicalOf(next)
  }
  if (r.kind === 'interval' && r.unit === 'week' && !r.afterCompletion) {
    const next: Rule = {
      kind: 'weekdays',
      days: weekdaysToMask([defaultWd]),
      interval: weekInterval,
      afterCompletion: false,
      until: r.until,
      count: r.count,
    }
    return canonicalOf(next)
  }
  return parsed.canonical
}

/** Align a course/repeating draft's first due date to Week 1 (all/odd) or Week 2 (even) from `startMonday`, preserving weekday & clock time. */
export function alignDueToStartWeek(due: string, startMonday: string, parity: WeekParity = 'all'): string {
  if (!due || !/^\d{4}-\d\d-\d\d/.test(startMonday)) return due
  const [datePart, timePart = ''] = due.split('T')
  if (!/^\d{4}-\d\d-\d\d$/.test(datePart)) return due
  const wd = dayOfWeek(datePart) // 1..7
  const baseMonday = weekMondayOf(startMonday)
  const weekOffset = parity === 'even' ? 7 : 0
  const nextDate = addDaysISO(baseMonday, weekOffset + (wd - 1))
  return timePart ? `${nextDate}T${timePart}` : nextDate
}

const CN_WD_MAP: Record<string, number> = {
  '一': 1, '1': 1,
  '二': 2, '2': 2,
  '三': 3, '3': 3,
  '四': 4, '4': 4,
  '五': 5, '5': 5,
  '六': 6, '6': 6,
  '日': 7, '天': 7, '7': 7,
}

/** Uniform projection cap for any [from, to] calendar/agenda/agent window (P1-7):
 *  never truncates a 35/42-day month grid or full-year overview at 31 occurrences. */
export function rangeProjectionCap(from: string, to: string): number {
  if (!/^\d{4}-\d\d-\d\d$/.test(from) || !/^\d{4}-\d\d-\d\d$/.test(to) || to < from) return MAX_PROJECTIONS
  return Math.max(MAX_PROJECTIONS, Math.min(400, daysBetweenISO(from, to) + 2))
}

/** Parse Chinese or Arabic positive integers (e.g. "16", "十六", "二十五", "两", "一百二十"). */
export function parseCnNumber(raw: string): number | null {
  const s = raw.trim()
  if (!s) return null
  if (/^\d+$/.test(s)) return Number(s)
  const digits: Record<string, number> = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }
  if (s in digits) return digits[s]
  let total = 0
  let cur = 0
  let seenUnit = false
  for (const ch of s) {
    if (ch in digits) {
      cur = digits[ch]
    } else if (ch === '百') {
      total += (cur || 1) * 100
      cur = 0
      seenUnit = true
    } else if (ch === '十') {
      total += (cur || 1) * 10
      cur = 0
      seenUnit = true
    } else {
      return null
    }
  }
  total += cur
  return seenUnit || total > 0 ? total : null
}

/** Lightweight local Chinese recurrence extractor for offline smart capture & Calendar Agent fallback (P1-6). */
export function extractLocalChineseRecurrence(
  rawText: string,
  todayIso: string,
  anchorDueDate?: string,
): { recurrence: string; weekParity?: WeekParity; stripped: string } | null {
  // 1. Protect clock expressions (e.g. "14:00", "09:00", "下午3点半") before matching
  //    weekday lists so digits in "每周三 14:00 上课" are never eaten as weekdays!
  const protectedTokens: string[] = []
  const mask = (m: string) => {
    const token = `\uE000${protectedTokens.length}\uE001`
    protectedTokens.push(m)
    return token
  }
  const restore = (s: string) =>
    s.replace(/\uE000(\d+)\uE001/g, (_, idx) => protectedTokens[Number(idx)] ?? '')

  let text = rawText
    .replace(/\b\d{1,2}\s*[:：]\s*\d{2}(?:\s*[:：]\s*\d{2})?\b/g, mask)
    .replace(/(?:凌晨|清晨|早上|早晨|上午|中午|下午|傍晚|晚上|今晚|今早)?\s*[0-9零〇一二两三四五六七八九十]{1,3}\s*[点时](?:半|一刻|三刻|[0-9零一二三四五六七八九十]{1,3}分?)?/g, mask)

  let frequency: RepeatFrequency | null = null
  let weekdays: number[] = []
  let weekParity: WeekParity | undefined

  // Only allow Chinese weekday characters freely adjacent; digits 1-7 require an explicit
  // prefix or separator and must never be followed by another digit/time/date suffix.
  const wdAtom = '(?:[一二三四五六日天]|[1-7](?![0-9:：点时分周天月年号日]))'
  const wdSep = `(?:[、,，和及与]+\\s*(?:周|星期|礼拜)?${wdAtom}|(?:周|星期|礼拜)${wdAtom}|(?<=[一二三四五六日天])[一二三四五六日天])`
  const biweekDays = new RegExp(`(?:每两周|隔周|单双周|单周|双周)\\s*(?:的)?(?:周|星期|礼拜)?(${wdAtom}(?:${wdSep})*)`)
  const weeklyDays = new RegExp(`每(?:个)?(?:周|星期|礼拜)(${wdAtom}(?:${wdSep})*)`)
  const weekdayRe = /每(?:个)?工作日/
  const dailyRe = /每(?:一)?天|每日/
  const biweekOnlyRe = /每两周|隔周|单周|双周/
  const weekOnlyRe = /每周|每星期/
  const monthOnlyRe = /每月/
  const yearOnlyRe = /每年/

  const parseWdList = (chunk: string): number[] => {
    const out: number[] = []
    for (const ch of chunk) {
      const wd = CN_WD_MAP[ch]
      if (wd && !out.includes(wd)) out.push(wd)
    }
    return out.sort((a, b) => a - b)
  }

  const mBiDays = text.match(biweekDays)
  const mWeekDays = text.match(weeklyDays)
  if (mBiDays) {
    frequency = 'biweekly'
    weekdays = parseWdList(mBiDays[1])
    if (mBiDays[0].includes('单周')) weekParity = 'odd'
    else if (mBiDays[0].includes('双周')) weekParity = 'even'
    text = text.replace(mBiDays[0], ' ')
  } else if (weekdayRe.test(text)) {
    frequency = 'weekday'
    text = text.replace(weekdayRe, ' ')
  } else if (mWeekDays) {
    frequency = 'weekly'
    weekdays = parseWdList(mWeekDays[1])
    text = text.replace(mWeekDays[0], ' ')
  } else if (dailyRe.test(text)) {
    frequency = 'daily'
    text = text.replace(dailyRe, ' ')
  } else if (biweekOnlyRe.test(text)) {
    frequency = 'biweekly'
    const matched = text.match(biweekOnlyRe)?.[0] ?? ''
    if (matched === '单周') weekParity = 'odd'
    else if (matched === '双周') weekParity = 'even'
    text = text.replace(biweekOnlyRe, ' ')
  } else if (weekOnlyRe.test(text)) {
    frequency = 'weekly'
    text = text.replace(weekOnlyRe, ' ')
  } else if (monthOnlyRe.test(text)) {
    frequency = 'monthly'
    text = text.replace(monthOnlyRe, ' ')
  } else if (yearOnlyRe.test(text)) {
    frequency = 'yearly'
    text = text.replace(yearOnlyRe, ' ')
  }

  if (!frequency) return null

  let endMode: RepeatEndMode = 'forever'
  let until = ''
  let count = 0

  const untilIsoRe = /(?:直到|截至|截止到?|至|到)\s*(\d{4})[年./-](\d{1,2})[月./-](\d{1,2})[日号]?/
  const untilMdRe = /(?:直到|截至|截止到?|至|到)\s*(\d{1,2})[月./-](\d{1,2})[日号]?/
  const weeksSpanRe = /(?:只?启用|持续|一共|总共|共|连上|重复)\s*([0-9一二两三四五六七八九十百]{1,4})\s*(?:个)?周/
  const countTimesRe = /(?:一共|总共|共|重复)\s*([0-9一二两三四五六七八九十百]{1,5})\s*次/

  const mUntilIso = text.match(untilIsoRe)
  const mUntilMd = !mUntilIso ? text.match(untilMdRe) : null
  const mWeeks = text.match(weeksSpanRe)
  const mTimes = text.match(countTimesRe)

  if (mUntilIso) {
    until = `${mUntilIso[1]}-${mUntilIso[2].padStart(2, '0')}-${mUntilIso[3].padStart(2, '0')}`
    endMode = 'until'
    text = text.replace(mUntilIso[0], ' ')
  } else if (mUntilMd) {
    const year = Number(todayIso.slice(0, 4))
    const mm = mUntilMd[1].padStart(2, '0')
    const dd = mUntilMd[2].padStart(2, '0')
    let cand = `${year}-${mm}-${dd}`
    if (cand < todayIso) cand = `${year + 1}-${mm}-${dd}`
    until = cand
    endMode = 'until'
    text = text.replace(mUntilMd[0], ' ')
  } else if (mWeeks) {
    const n = parseCnNumber(mWeeks[1])
    if (n && n >= 1 && n <= 260) {
      const base = anchorDueDate && /^\d{4}-\d\d-\d\d$/.test(anchorDueDate) ? anchorDueDate : todayIso
      until = endDateForWeeks(base, n)
      endMode = 'until'
      text = text.replace(mWeeks[0], ' ')
    }
  } else if (mTimes) {
    const n = parseCnNumber(mTimes[1])
    if (n && n >= 1 && n <= 10000) {
      count = n
      endMode = 'count'
      text = text.replace(mTimes[0], ' ')
    }
  }

  const rule = buildCanonicalRecurrence(
    { frequency, weekdays, endMode, until, count },
    anchorDueDate || todayIso,
  )
  if (!rule) return null
  return { recurrence: rule, ...(weekParity ? { weekParity } : {}), stripped: restore(text).replace(/\s+/g, ' ').trim() }
}

import { memoryLabel, type ScheduleHint } from '../lib/meteorMemoryRules'
import { intakeMode, missingMaterial, validActions, type ClarifyAction, type IntakeMode } from './intake'
import { ApiError } from '../lib/api'
import { NetworkError, RequestTimeoutError } from '../lib/http'
import { resumeMeteorJob, submitAndPollMeteorJob, type JobPollPhase } from './jobClient'
import { addDaysISO, instantToLocalDue } from '../lib/dates'
import { encryptionSnapshot } from '../lib/e2ee'
import { computeRelativeDate, extractLinkHints } from '../lib/meteorLinks'
import { extractLocalLocation } from '../lib/meteorLocations'
import { extractLocalChineseRecurrence, type WeekParity } from '../lib/meteorRecurrence'
import { firstOccurrence, parseRule } from '../lib/recurrence'
import type { TaskLocation } from '../lib/types'
import {
  DEFAULT_WAIT_GROUP,
  guessLocalWaitGroup,
  isBuiltinWaitGroup,
  matchPersonalProject,
} from '../lib/meteorWaitlist'

export interface CaptureCandidate {
  fixedDate?: boolean
  durationMinutes?: number
  priority?: number
  blockedByRefs?: string[]
  location?: string
  ref: string
  title: string
  due?: string
  deadline?: string
  category?: string
  notes?: string
  recurring?: boolean
  readOnly?: boolean
}

export interface CaptureRelativeHint {
  targetRef: string
  offsetDays: number
  workdays?: boolean
}

export interface CaptureTask {
  durationMinutes?: number
  needsAnswer?: boolean
  title: string
  notes: string
  project: string
  /** Civil time in the reviewed zone, YYYY-MM-DD, YYYY-MM-DDTHH:mm or empty. */
  due: string
  /** A hard calendar deadline is independent of the work session. */
  deadline?: string
  /** Canonical OpenTodo recurrence rule (e.g. "every monday", "every 2 weeks on wednesday until 2027-01-15"). */
  recurrence?: string
  /** Optional timetable week-parity hint for batch odd/even week alignment. */
  weekParity?: WeekParity
  zone?: string
  /** Set only by a person in this client, never by a model. */
  projectId?: string
  assigneeId?: string
  shared?: boolean
  /** Minutes BEFORE the due time. Null disables reminders unless `reminderAt` is set. */
  reminderMinutes: number | null
  /** Explicit absolute reminder civil time YYYY-MM-DDTHH:mm in `zone` (meteor-reminders-and-urgent-push). */
  reminderAt?: string
  /** Delivery scope for this reminder: local client only or sync to eligible devices. */
  reminderScope?: 'device' | 'sync'
  /** Optional personal non-shared project name matched during capture (resolved to projectId by UI). */
  targetProject?: string
  /** Optional Waitlist quadrant or custom category id for undated tasks (defaults to green). */
  waitGroup?: string
  /** Optional detected or user-entered location query before explicit confirmation. */
  locationQuery?: string
  /** Optional region/city disambiguation hint from context or AI. */
  locationHint?: string
  /** User-confirmed concrete TaskLocation written on save. */
  resolvedLocation?: TaskLocation | null
  /** Location confirmation state: 'pending' requires explicit user confirmation before save. */
  locationState?: 'pending' | 'confirmed' | 'off'
  /** Shared-project collaborative urgent push flag chosen at creation/review. */
  collabUrgentPush?: boolean
  urgent: boolean
  /** Optional waiting condition text such as "导师确认". */
  waitingFor?: string
  /** External fixed schedule/deadline lock that does not follow cascade shifts. */
  fixedDate?: boolean
  /** Relative offset rule referencing an existing candidate ("c1") or batch item ("batch:0"). */
  relative?: CaptureRelativeHint
  /** Explicit blocker refs ("c1" or "batch:0") resolved to same-scope task IDs on save. */
  blockedByRefs?: string[]
  /** Non-blocking related existing task IDs resolved locally on device. */
  relatedTaskIds?: string[]
  /** Optional relation hints returned by AI over shortlisted candidates. */
  aiRelation?: 'new' | 'duplicate' | 'update' | 'related' | 'conflict'
  aiCandidateRef?: string
  aiReason?: string
}

export function validDraft(value: unknown): value is CaptureTask {
  const t = value as Partial<CaptureTask> | null
  return !!t && typeof t.title === 'string' && !!t.title.trim() &&
    (t.durationMinutes === undefined || (Number.isInteger(t.durationMinutes) && t.durationMinutes >= 1 && t.durationMinutes <= 10080)) &&
    (t.needsAnswer === undefined || typeof t.needsAnswer === 'boolean') && typeof t.notes === 'string' && typeof t.project === 'string' &&
    typeof t.due === 'string' && (t.deadline === undefined || typeof t.deadline === 'string') &&
    (t.recurrence === undefined || typeof t.recurrence === 'string') &&
    (t.weekParity === undefined || t.weekParity === 'all' || t.weekParity === 'odd' || t.weekParity === 'even') &&
    (t.reminderMinutes === null || Number.isInteger(t.reminderMinutes)) && typeof t.urgent === 'boolean' &&
    (t.reminderAt === undefined || typeof t.reminderAt === 'string') &&
    (t.reminderScope === undefined || t.reminderScope === 'device' || t.reminderScope === 'sync') &&
    (t.targetProject === undefined || typeof t.targetProject === 'string') &&
    (t.waitGroup === undefined || typeof t.waitGroup === 'string') &&
    ((t as { location?: unknown }).location === undefined || typeof (t as { location?: unknown }).location === 'string') &&
    (t.locationQuery === undefined || typeof t.locationQuery === 'string') &&
    (t.locationHint === undefined || typeof t.locationHint === 'string') &&
    (t.locationState === undefined || t.locationState === 'pending' || t.locationState === 'confirmed' || t.locationState === 'off') &&
    (t.collabUrgentPush === undefined || typeof t.collabUrgentPush === 'boolean') &&
    (t.projectId === undefined || typeof t.projectId === 'string') && (t.assigneeId === undefined || typeof t.assigneeId === 'string') &&
    (t.shared === undefined || typeof t.shared === 'boolean') && (t.zone === undefined || typeof t.zone === 'string') &&
    (t.waitingFor === undefined || typeof t.waitingFor === 'string') &&
    (t.fixedDate === undefined || typeof t.fixedDate === 'boolean') &&
    (t.relative === undefined || (typeof t.relative === 'object' && !!t.relative && typeof t.relative.targetRef === 'string' && Number.isInteger(t.relative.offsetDays))) &&
    (t.blockedByRefs === undefined || (Array.isArray(t.blockedByRefs) && t.blockedByRefs.every(x => typeof x === 'string'))) &&
    (t.relatedTaskIds === undefined || (Array.isArray(t.relatedTaskIds) && t.relatedTaskIds.every(x => typeof x === 'string')))
}

export interface CaptureImage {
  media_type: string
  data: string
}

export interface CaptureDraftSummary {
  durationMinutes?: number
  title: string
  due?: string
  deadline?: string
  recurrence?: string
  weekParity?: WeekParity
  project?: string
  notes?: string
  reminderMinutes: number | null
  urgent?: boolean
}

export interface CaptureTurn {
  role: 'user' | 'assistant'
  text: string
}

export interface CaptureOptions {
  scheduleHints?: ScheduleHint[]
  mode?: IntakeMode
  shareCandidates?: boolean
  selectedOnly?: boolean
  sourceProvided?: boolean
  shareNotes?: boolean
  connection?: string
  text: string
  /** Optional client-prepared images (at most 4, memory-only) for vision extraction. */
  images?: CaptureImage[]
  projects: string[]
  /** Optional personal non-shared project names that capture may suggest without forcing. */
  personalProjects?: string[]
  autoClassify: boolean
  /** Whether smart capture should automatically extract locations for explicit user confirmation. */
  autoLocation?: boolean
  /** Sanitized recent trip & frequent area hints for homonym disambiguation. */
  locationContext?: {
    recentCities?: string[]
    frequentArea?: string
    savedPlaces?: string[]
  }
  defaultMinutes: number | null
  defaultUrgent: boolean
  useAI: boolean
  zone?: string
  selectedDay?: string
  candidates?: CaptureCandidate[]
  categoryRules?: Record<string, string>
  /** Optional multi-round refinement inputs (round 2+). */
  currentDrafts?: CaptureDraftSummary[]
  history?: CaptureTurn[]
  instruction?: string
  signal?: AbortSignal
  /** Invoked as soon as the server creates a detached background job. */
  onJobId?: (jobId: string) => void
  /** Invoked when polling switches between normal running and transient reconnect. */
  onPhase?: (phase: JobPollPhase) => void
}

export interface CaptureResult {
  kind?: 'clarify' | 'drafts' | 'answer' | 'plan' | 'error'
  mode?: IntakeMode
  question?: string
  reason?: string
  actions?: ClarifyAction[]
  answer?: string
  disclosure?: string
  effort?: string
  hasImages?: boolean
  lockedQuick?: boolean
  tasks: CaptureTask[]
  source: 'ai' | 'local'
  warning?: string
  /** True when the selected AI model rejected attached images (HTTP 422 images_unsupported). */
  imagesUnsupported?: boolean
  /** Optional short Chinese clarifying prompt, only when input is genuinely ambiguous. */
  followUp?: string
  /** Optional quick-reply chips accompanying followUp. */
  quickReplies?: string[]
  /** Optional short summary of what changed in a multi-round refinement. */
  summary?: string
}

const dayMs = 86_400_000
const chineseDigits = '零一二三四五六七八九'
const numberWord = '[0-9零〇一二两三四五六七八九十百]+'
const duration = '(' + numberWord + '个半|' + numberWord + '|半)\\s*个?\\s*(分钟|分|小时|钟头|天|刻钟)'
const before = new RegExp('提前\\s*' + duration)
const later = new RegExp(duration + '\\s*(?:之)?后')
const clock = new RegExp('(凌晨|清晨|早上|早晨|上午|中午|下午|傍晚|晚上|今晚|今早|夜里)?\\s*(' + numberWord + ')\\s*(?:[:：]\\s*([0-9]{1,2})(?![0-9])|[时点](?:\\s*(半|一刻|三刻|' + numberWord + ')\\s*分?)?)')
const relative = /大后天|今天|今日|明天|明日|后天|今晚|明晚|今早|明早/
const weekday = /(下下|下|本|这)?(?:个)?(?:周|星期|礼拜)([一二三四五六日天末1-7])/
const calendar = /(?:(\d{4})[年./-])?(\d{1,2})[月./-](\d{1,2})[日号]?/
const dayOfMonth = /(?:^|[^\d年./-])(\d{1,2})[日号](?!\d)/
const hasSchedule = /^(?:大后天|今天|今日|明天|明日|后天|今晚|明晚|今早|明早|(?:下下|下|本|这)?个?(?:周|星期|礼拜)|凌晨|早上|上午|中午|下午|傍晚|晚上|[零一二两三四五六七八九十]{1,3}[时点]|\d{1,2}[:：点时月]|\d{4}[年./-])/
const urgentWords = /(?:强提醒|紧急提醒|响铃|闹钟|叫醒我|叫我)/
const clean = (s: string) => s.replace(/^[，,、\s。；;：:!！]+|[，,、\s。；;：:!！]+$/g, '').trim()

function numeric(raw: string): number {
  if (/^\d+$/.test(raw)) return Number(raw)
  if (raw === '半') return 0.5
  if (raw.endsWith('个半')) return numeric(raw.slice(0, -2)) + 0.5
  const s = raw.replaceAll('两', '二').replaceAll('〇', '零')
  for (const [unit, multiple] of [['百', 100], ['十', 10]] as const) {
    const i = s.indexOf(unit)
    if (i >= 0) {
      const left = s.slice(0, i)
      const right = s.slice(i + 1)
      if (right.includes(unit)) return NaN
      return (left ? numeric(left) : 1) * multiple + (right ? numeric(right) : 0)
    }
  }
  return Number([...s].map(c => chineseDigits.indexOf(c)).join(''))
}

function minutes(match: RegExpMatchArray): number {
  const factor = ({ 小时: 60, 钟头: 60, 天: 1440, 刻钟: 15 } as Record<string, number>)[match[2]] ?? 1
  return Math.floor(numeric(match[1]) * factor)
}

function parseDate(s: string, now: Date, options?: Pick<CaptureOptions, 'selectedDay' | 'zone'>): { rest: string; due: string; hasDate: boolean } {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  let when = today
  let hasDate = false
  let rest = s
  const after = s.match(later)
  if (after && minutes(after) <= 525600) {
    const due = instantToLocalDue(Date.now() + minutes(after) * 60_000, options?.zone ?? 'Asia/Shanghai')
    return { rest: s.replace(after[0], ''), due: due.date + 'T' + due.time, hasDate: true }
  }
  const day = s.match(relative)
  const week = s.match(weekday)
  const date = s.match(calendar)
  if (date) {
    const year = date[1] ? Number(date[1]) : now.getUTCFullYear()
    const month = Number(date[2]) - 1
    const d = Number(date[3])
    when = Date.UTC(year, month, d)
    if (!date[1] && when < today) when = Date.UTC(year + 1, month, d)
    const check = new Date(when)
    if (check.getUTCMonth() !== month || check.getUTCDate() !== d || year < 1000 || year >= 9999) return { rest: s, due: '', hasDate: false }
    rest = rest.replace(date[0], '')
    hasDate = true
  } else if (day) {
    const n = day[0] === '大后天' ? 3 : day[0] === '后天' ? 2 : day[0].startsWith('明') ? 1 : 0
    when += n * dayMs
    rest = rest.replace(day[0], day[0].endsWith('晚') ? '晚上' : day[0].endsWith('早') ? '早上' : '')
    hasDate = true
  } else if (week) {
    const target = '日天末'.includes(week[2]) ? (week[2] === '末' ? 6 : 7) : numeric(week[2])
    const delta = target - (now.getUTCDay() || 7)
    const weeks = week[1] === '下下' ? 2 : week[1] === '下' || (!week[1] && delta < 0) ? 1 : 0
    when += (delta + weeks * 7) * dayMs
    rest = rest.replace(week[0], '')
    hasDate = true
  } else {
    const dom = s.match(dayOfMonth)
    if (dom) {
      const d = Number(dom[1])
      if (d >= 1 && d <= 31) {
        let year = now.getUTCFullYear()
        let month = now.getUTCMonth()
        if (d < now.getUTCDate()) {
          month += 1
          if (month > 11) { month = 0; year += 1 }
        }
        const candidate = Date.UTC(year, month, d)
        const check = new Date(candidate)
        if (check.getUTCMonth() === month && check.getUTCDate() === d) {
          when = candidate
          const token = dom[1] + (dom[0].endsWith('日') ? '日' : '号')
          rest = rest.replace(token, '')
          hasDate = true
        }
      }
    }
  }
  const hasExplicitDate = hasDate
  const time = rest.match(clock)
  let suffix = ''
  if (time) {
    const part = time[1] ?? ''
    let h = numeric(time[2])
    let m = 0
    if (time[3]) m = Number(time[3])
    if (time[4]) m = ({ 半: 30, 一刻: 15, 三刻: 45 } as Record<string, number>)[time[4]] ?? numeric(time[4].replace('分', ''))
    if (/下午|傍晚|晚上|夜里|今晚/.test(part) && h < 12) h += 12
    if (part === '中午' && h < 6) h += 12
    if (part === '凌晨' && h === 12) h = 0
    if (!(h >= 0 && h < 24 && m >= 0 && m < 60)) return { rest: s, due: '', hasDate: false }
    if (!hasDate && options?.selectedDay) {
      when = Date.parse(options.selectedDay + 'T00:00Z')
      hasDate = true
    }
    if (!hasDate && h * 60 + m <= now.getUTCHours() * 60 + now.getUTCMinutes()) when += dayMs
    suffix = 'T' + String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0')
    rest = rest.replace(time[0], '')
  }
  if (!hasDate && !time) return { rest: s, due: '', hasDate: false }
  return { rest: clean(rest).replace(/^(?:之前|以前|前(?!往|进|台|后)|当天|的时候要|的时候)/, ''), due: new Date(when).toISOString().slice(0, 10) + suffix, hasDate: hasExplicitDate }
}

const categoryRules: [string, RegExp][] = [
  ['科研', /论文|科研|实验|组会|导师|课题|投稿|答辩|文献|研究|消融|开题/],
  ['教学', /上课|学生|辅导|备课|授课|讲课|课件|助教|批改/],
  ['学习', /课程|学习|考试|复习|作业|背单词|刷题|听课|阅读|预习|看书/],
  ['工作', /面试|实习|汇报|工作|周报|开会|会议|客户|报销|开发|项目|上线|部署|代码/],
  ['生活', /取件|快递|买|吃|喝|水电|交费|缴费|洗|打扫|预约|医院|运动|健身|游泳|跑步|睡|起床|回家|出门|旅行|车票|机票/],
]

function classify(text: string, options: CaptureOptions): string {
  if (!options.autoClassify) return ''
  const available = options.projects.filter(Boolean)
  if (options.categoryRules) {
    const lower = text.toLowerCase()
    const custom = Object.entries(options.categoryRules)
      .filter(([k, v]) => k && v && available.includes(v))
      .sort(([a], [b]) => b.length - a.length)
      .find(([k]) => lower.includes(k.toLowerCase()))
    if (custom) return custom[1]
  }
  const exact = [...available].sort((a, b) => b.length - a.length).find(p => text.includes(p))
  return exact ?? categoryRules.find(([name, rule]) => available.includes(name) && rule.test(text))?.[0] ?? (available.includes('其他') ? '其他' : '')
}

// Restrict deadline markers to a date, so phrases such as 提前半小时
// and 前往实验室 cannot turn an ordinary appointment into a deadline.
const dateToken = '(?:' + [relative, weekday, calendar].map(r => r.source).join('|') + ')'
const hardDate = new RegExp('(?:截止(?:到|日期)?[：:\\s]*' + dateToken + '|' + dateToken + '\\s*(?:之前|以前|前(?!往|进|台|后)|截止))')
function splitDeadline(text: string, now: Date) {
  const match = text.match(hardDate)
  if (!match) return { subject: text }
  const deadline = parseDate(match[0], now).due
  if (!deadline) return { subject: text }
  return { subject: clean(text.replace(match[0], '')), deadline }
}

function localTask(raw: string, now: Date, options: CaptureOptions): CaptureTask {
  const hints = extractLinkHints(raw)
  const without = /不(?:用|要|需|需要)?提醒|无需提醒|取消提醒/.test(raw)
  const normal = /普通提醒|不(?:用|要)?(?:响铃|闹钟)|勿响铃/.test(raw)
  const alarm = urgentWords.test(raw)
  const isRelativeDayOnly = !!hints.relative && !/提醒|闹钟|响铃|叫醒|叫我/.test(raw)
  const lead = isRelativeDayOnly ? null : raw.match(before)
  let reminderMinutes = options.defaultMinutes
  if (lead) reminderMinutes = minutes(lead)
  else if ((!hints.relative && later.test(raw)) || /准时|到时|到点|正点/.test(raw) || ((alarm || raw.includes('提醒')) && reminderMinutes === null)) reminderMinutes = 0
  const main = lead ? raw.replace(lead[0], '') : raw
  const [subject, ...note] = main.split(/(?:[，,\s]*备注(?:是|为)?[：:\s]*)/)
  const todayIso = now.toISOString().slice(0, 10)
  const localRec = extractLocalChineseRecurrence(subject, todayIso)
  const subjectForDate = localRec ? localRec.stripped : subject
  const split = splitDeadline(subjectForDate, now)
  const parsed = hints.relative
    ? { rest: split.subject, due: '', hasDate: false }
    : parseDate(split.subject, now, localRec ? { zone: options.zone } : options)
  const rest = parsed.rest
  let due = parsed.due || (!split.deadline && !hints.relative && options.selectedDay) || ''
  let recurrence: string | undefined
  let weekParity: WeekParity | undefined
  if (localRec) {
    const tPart = due.includes('T') ? due.slice(11, 16) : ''
    const initialRule = parseRule(localRec.recurrence)
    if (initialRule.ok) {
      let occ: string
      if (parsed.hasDate && /^\d{4}-\d\d-\d\d/.test(due)) {
        occ = firstOccurrence(initialRule.rule, due.slice(0, 10))
      } else {
        const startDay = options.selectedDay && options.selectedDay >= todayIso ? options.selectedDay : todayIso
        occ = firstOccurrence(initialRule.rule, startDay)
        if (tPart && occ === todayIso) {
          const nowClock = now.toISOString().slice(11, 16)
          if (tPart <= nowClock) {
            occ = firstOccurrence(initialRule.rule, addDaysISO(todayIso, 1))
          }
        }
        if (localRec.weekParity === 'even') {
          occ = addDaysISO(occ, 7)
        }
      }
      due = tPart ? `${occ}T${tPart}` : occ
      const spanAnchor = localRec.weekParity === 'even' ? addDaysISO(occ, -7) : occ
      const anchored = extractLocalChineseRecurrence(subject, todayIso, spanAnchor) ?? localRec
      recurrence = anchored.recurrence
      weekParity = anchored.weekParity
    } else {
      recurrence = localRec.recurrence
      weekParity = localRec.weekParity
    }
  }
  const deadline = split.deadline
  if (due.length === 10 && !lead) reminderMinutes = alarm || raw.includes('提醒') ? 0 : null
  let title = clean(rest)
    .replace(/(?:设置|设个|设为|设|用)?(?:不要|不用|不需要|无需|不需|取消|不|勿|普通|紧急|强|到时|到点|准时|正点)?(?:闹钟|提醒|响铃|叫醒我|叫我)(?:一下)?(?:我)?/g, '')
    .replace(/^(?:请|帮我|我要|记得|记一下|安排|给我|让我|需要|要|把)+/, '')
  if (hints.relative) {
    title = title
      .replace(/(?:提前|前)\s*[0-9零〇一二两三四五六七八九十]+\s*(?:个)?(?:工作日|天)(?:前)?/, '')
      .replace(/(?:后|之后)\s*[0-9零〇一二两三四五六七八九十]+\s*(?:个)?(?:工作日|天)/, '')
      .replace(/[0-9零〇一二两三四五六七八九十]+\s*(?:个)?(?:工作日|天)(?:之)?后/, '')
      .replace(/(?:前一天|前一日|次日|后一天|第二天|翌日)/, '')
  }
  if (hints.waitingFor) {
    const stripped = title.replace(/^(?:等(?:到)?\s*)?[^，,。；;]{2,40}?(?:确认|批准|通过|盖章|签字|回复|审核|同意|完成|结束)(?:之)?后\s*(?:再|才|就|去|开始)?/, '')
    if (clean(stripped)) title = stripped
  }
  if (deadline && due) title = title.replace(/[，,]\s*开始(?:写|做|准备|处理|安排)?(?=[，,]|$)/, '')
  title = clean(title)
  if (/[，,]/.test(title) && /[，,]\s*(?:提前|提醒|闹钟|叫我)/.test(raw)) {
    const parts = title.split(/[，,]/)
    if (parts[0].trim() && parts.slice(1).join('').trim()) {
      title = parts[0]
      note.unshift(parts.slice(1).join('，'))
    }
  }
  if (without || !due || (reminderMinutes !== null && !(reminderMinutes >= 0 && reminderMinutes <= 525600))) reminderMinutes = null
  const finalTitle = clean(title) || clean(raw)
  const targetProject = matchPersonalProject(raw, options.personalProjects)
  const detectedLoc = options.autoLocation === true
    ? extractLocalLocation(raw, options.locationContext?.savedPlaces)
    : null
  return {
    ...(options.zone ? { zone: options.zone } : {}),
    ...(deadline ? { deadline } : {}),
    ...(recurrence ? { recurrence } : {}),
    ...(weekParity ? { weekParity } : {}),
    title: finalTitle,
    notes: clean(note.join('，')),
    project: classify(raw, options),
    ...(targetProject ? { targetProject } : {}),
    ...(!due && !deadline ? { waitGroup: guessLocalWaitGroup(raw) } : {}),
    ...(detectedLoc ? {
      locationQuery: detectedLoc.location,
      ...(detectedLoc.locationHint ? { locationHint: detectedLoc.locationHint } : {}),
      locationState: 'pending' as const,
    } : {}),
    due,
    reminderMinutes,
    urgent: reminderMinutes !== null && !normal && (alarm || options.defaultUrgent),
    ...(hints.waitingFor ? { waitingFor: hints.waitingFor } : {}),
    ...(hints.fixedDate ? { fixedDate: true } : {}),
  }
}

const isReminderClause = /^(?:提前\s*[0-9零〇一二两三四五六七八九十半个]+\s*(?:分钟|分|小时|钟头|刻钟|天)\s*(?:用|设|开|发|给|以|帮|请|叫|响|闹|提)|备注|无需提醒|不用提醒|设为闹钟|到点提醒)/
const isLinkedSubClause = (clause: string): boolean => {
  if (isReminderClause.test(clause)) return false
  const h = extractLinkHints(clause)
  return !!h.relative || !!h.waitingFor || h.fixedDate
}

function localCapture(options: CaptureOptions, warning?: string): CaptureResult {
  // Use civil calendar arithmetic. Durations are added to real instants above,
  // so crossing a daylight-saving transition still takes the requested time.
  const wall = instantToLocalDue(Date.now(), options.zone ?? 'Asia/Shanghai')
  const now = new Date(wall.date + 'T' + wall.time + 'Z')
  const pieces: string[] = []
  for (const sentence of options.text.split(/[\n。；;！？!?]+/)) {
    const clauses = sentence.replace(/^\s*(?:[-*•]|\d+[.、])\s*/, '').split(/[，,]/)
    let part = ''
    for (const clause of clauses) {
      const current = clean(clause)
      if (!current) continue
      const continues = (hardDate.test(part) && /开始|着手/.test(current)) ||
        (hardDate.test(current) && (current.endsWith('截止') || current.startsWith('截止')))
      const startsNew = !continues && (hasSchedule.test(current) || isLinkedSubClause(current))
      if (part && startsNew && !/^(?:备注|提醒|记得|请|帮我|给我)$/.test(part) &&
        clean(parseDate(part, now).rest)) {
        pieces.push(part)
        part = ''
      }
      part += (part ? '，' : '') + current
    }
    if (!part) continue
    if (pieces.length && isReminderClause.test(part)) pieces[pieces.length - 1] += '，' + part
    else pieces.push(part)
  }
  const tasks = pieces.map(raw => localTask(raw, now, options))
  // Resolve intra-batch relative offsets (e.g. "12月25日答辩，提前两天彩排，答辩次日整理修改意见").
  for (let i = 0; i < tasks.length; i++) {
    const hints = extractLinkHints(pieces[i])
    if (!hints.relative) continue
    let anchorIdx = -1
    if (hints.relative.anchorHint) {
      anchorIdx = tasks.findIndex((t, idx) => idx !== i && t.due && (t.title.includes(hints.relative!.anchorHint) || hints.relative!.anchorHint.includes(t.title)))
    }
    if (anchorIdx < 0 && i > 0) {
      for (let j = i - 1; j >= 0; j--) {
        if (tasks[j].due && !tasks[j].fixedDate) { anchorIdx = j; break }
      }
    }
    if (anchorIdx >= 0) {
      const anchorDue = tasks[anchorIdx].due
      const computed = computeRelativeDate(anchorDue.slice(0, 10), hints.relative.offsetDays, hints.relative.workdays)
      tasks[i] = {
        ...tasks[i],
        due: tasks[i].due && tasks[i].due !== (options.selectedDay ?? '') ? tasks[i].due : computed.date,
        relative: { targetRef: 'batch:' + anchorIdx, offsetDays: hints.relative.offsetDays, ...(hints.relative.workdays ? { workdays: true } : {}) },
      }
    }
  }
  return { tasks, source: 'local', warning }
}

const errorHints: Record<string, string> = {
  assistant_disabled: '服务器尚未配置 AI。', provider_changed: '流星 API 连接已更改，请核对连接。',
  connection_rejected: '流星 API 授权已失效，请重新连接。', connection_required: '请先连接流星 API。',
  provider_forbidden: '请检查所选分组和模型的使用权限。', provider_limited: '流星 API 请求受限，请稍后再试。',
  upstream_timeout: '模型服务等待超时。请先核对用量，再决定是否重新整理。',
  submission_unconfirmed: '未能确认提交，暂未查到原任务。没有重复发送，请先核对用量。',
  job_wait_timeout: '已提交，但暂时无法取回整理结果。没有重复发送，请先核对用量。',
  response_timeout: '等待服务响应超时，提交状态未知。请先核对用量，避免重复提交。',
  job_expired: '后台整理记录已过期，未再次提交。', upstream_failed: 'AI 未能返回有效结果，请检查输入或稍后重试。',
  encryption_enabled: '加密账户仅使用本地解析。', rate_limited: 'AI 请求次数已达上限。',
  assistant_busy: 'AI 正在处理另一条输入。', forbidden: '此账户无权调用服务端模型。',
  output_truncated: '输出被截断，无法核实剩余条目。请分段补充或分批识别。',
  model_refused: '模型未接受本次请求，请调整输入。',
  images_unsupported: '当前所选模型不支持图片识别，请更换支持识图的模型后重试，或移除图片改用文字输入。',
}

interface ServerTask extends CaptureTask {
  location?: string
  relation?: CaptureTask['aiRelation']
  candidateRef?: string
  reason?: string
}

interface ServerResponse {
  kind?: CaptureResult['kind']
  question?: string
  answer?: string
  actions?: ClarifyAction[]
  reason?: string
  requiredIndices?: number[]
  warning?: string
  effort?: string
  tasks: ServerTask[]
  followUp?: string
  quickReplies?: string[]
  summary?: string
}

function hydrateServerDrafts(
  data: ServerResponse | null | undefined,
  options: CaptureOptions,
  projects: string[],
  personalProjects: string[],
): CaptureResult | null {
  if (!Array.isArray(data?.tasks) || data.tasks.length > 60 || !data.tasks.every(validDraft)) return null
  const replies = Array.isArray(data.quickReplies) ? data.quickReplies.filter(t => typeof t === 'string' && t.trim()).slice(0, 4).map(t => t.slice(0, 32)) : []
  const meta = { mode: options.mode, source: 'ai' as const, hasImages: !!options.images?.length,
    effort: typeof data.effort === 'string' ? data.effort : undefined, warning: typeof data.warning === 'string' ? data.warning : undefined }
  if (data.kind === 'clarify') {
    if (data.tasks.length || !validActions(data.actions) || typeof data.question !== 'string' || !data.question.trim()) return null
    return { ...meta, kind: 'clarify', tasks: [], question: data.question.trim().slice(0, 240), actions: data.actions,
      quickReplies: replies, reason: data.reason === 'missing_source' ? data.reason : undefined }
  }
  const answer = options.mode === 'plan' && typeof data.answer === 'string' ? data.answer.trim().slice(0, 1200) : ''
  if (!data.tasks.length) {
    if (!answer || (data.kind !== 'plan' && data.kind !== 'answer')) return null
    return { ...meta, kind: data.kind, answer, tasks: [], quickReplies: replies }
  }
  if (data.kind && data.kind !== 'drafts' && !(data.kind === 'plan' && options.mode === 'plan')) return null
  if (data.requiredIndices !== undefined && (!Array.isArray(data.requiredIndices) || data.requiredIndices.some(i => !Number.isInteger(i) || !data.tasks[i]) || (data.requiredIndices.length && !data.followUp?.trim()))) return null
  const autoLocation = options.autoLocation === true
  const todayWall = instantToLocalDue(Date.now(), options.zone ?? 'Asia/Shanghai').date
  // Whitelist model fields. A network response can only suggest a personal project, never a shared project or a person.
  const tasks = data.tasks.map(({
    title, notes, project, targetProject, waitGroup, location, locationHint, due, deadline, recurrence, weekParity, reminderMinutes, urgent,
    relation, candidateRef, reason, waitingFor, fixedDate, relative, blockedByRefs, durationMinutes,
  }, index) => {
    const parsedRec = typeof recurrence === 'string' && recurrence.trim() ? parseRule(recurrence.trim()) : null
    const cleanRec = parsedRec?.ok ? parsedRec.canonical : ''
    const finalDue = due || (cleanRec && parsedRec?.ok ? firstOccurrence(parsedRec.rule, todayWall) : '') || (!deadline && !waitingFor && options.selectedDay) || ''
    const locQuery = autoLocation && typeof location === 'string' ? location.trim().slice(0, 120) : ''
    const locHint = autoLocation && typeof locationHint === 'string' ? locationHint.trim().slice(0, 64) : ''
    const disableReminder = /(?:不要|不需要|取消|关闭|无需|不设)提醒/.test(options.instruction || options.text)
    const useDefault = options.mode === 'quick' && !options.instruction && !!finalDue && reminderMinutes === null && !disableReminder
    return {
      title, notes, project: projects.includes(project) ? project : classify(title, options),
      ...(data.requiredIndices?.includes(index) ? { needsAnswer: true } : {}),
      ...(durationMinutes ? { durationMinutes } : {}),
      ...(targetProject && personalProjects.includes(targetProject) ? { targetProject } : {}),
      ...(!finalDue ? { waitGroup: isBuiltinWaitGroup(waitGroup) ? waitGroup : DEFAULT_WAIT_GROUP } : {}),
      ...(locQuery ? {
        locationQuery: locQuery,
        ...(locHint ? { locationHint: locHint } : {}),
        locationState: 'pending' as const,
      } : {}),
      due: finalDue,
      ...(cleanRec ? { recurrence: cleanRec } : {}),
      ...(cleanRec && (weekParity === 'all' || weekParity === 'odd' || weekParity === 'even') ? { weekParity } : {}),
      zone: options.zone, deadline,
      reminderMinutes: useDefault ? options.defaultMinutes : reminderMinutes,
      urgent: useDefault && options.defaultMinutes !== null ? options.defaultUrgent || urgent : urgent,
      ...(waitingFor ? { waitingFor } : {}),
      ...(fixedDate ? { fixedDate: true } : {}),
      ...(relative ? { relative } : {}),
      ...(blockedByRefs?.length ? { blockedByRefs } : {}),
      ...(relation ? { aiRelation: relation } : {}),
      ...(candidateRef ? { aiCandidateRef: candidateRef } : {}),
      ...(reason ? { aiReason: reason } : {}),
    }
  })
  for (let i = 0; i < tasks.length; i++) {
    const rel = tasks[i].relative
    if (rel && !tasks[i].due && rel.targetRef.startsWith('batch:')) {
      const idx = Number(rel.targetRef.slice(6))
      const anchorDue = tasks[idx]?.due
      if (anchorDue) tasks[i].due = computeRelativeDate(anchorDue.slice(0, 10), rel.offsetDays, !!rel.workdays).date
    }
  }
  const followUp = typeof data.followUp === 'string' ? data.followUp.trim().slice(0, 220) : ''
  const quickReplies = followUp && Array.isArray(data.quickReplies)
    ? data.quickReplies.filter((x): x is string => typeof x === 'string' && !!x.trim()).map(x => x.trim().slice(0, 32)).slice(0, 4)
    : undefined
  const summary = typeof data.summary === 'string' ? data.summary.trim().slice(0, 140) : ''
  return {
    ...meta, kind: data.kind || 'drafts', ...(answer ? { answer } : {}),
    tasks,
    ...(followUp ? { followUp } : {}),
    ...(quickReplies?.length ? { quickReplies } : {}),
    ...(summary ? { summary } : {}),
  }
}

export function classifyCaptureFailure(err: unknown, hasImages: boolean, hasRefine: boolean): CaptureResult {
  const code = err instanceof ApiError ? err.code : err instanceof RequestTimeoutError ? 'response_timeout' : ''
  const hint = err instanceof NetworkError ? '网络连接中断，结果未知。未自动重新提交。' : errorHints[code] ||
    (hasImages ? '图片识别暂时失败，请补充清晰的图片或文字。' : errorHints.upstream_failed)
  return { tasks: [], source: 'ai', kind: 'error', reason: code || undefined, warning: hint + (hasRefine ? '上一轮结果已保留。' : ''),
    ...(code === 'images_unsupported' ? { imagesUnsupported: true } : {}) }
}

/** Resumes polling an existing server-side detached parse job after reload or reconnection. */
export async function resumeCaptureJob(
  jobId: string,
  options: CaptureOptions,
): Promise<CaptureResult> {
  const hasImages = !!options.images?.length
  const hasRefine = !!options.instruction?.trim() && !!options.currentDrafts?.length
  const projects = options.autoClassify ? [...new Set(options.projects.map(p => p.trim()).filter(p => p && p.length <= 48))].slice(0, 32) : []
  const personalProjects = [...new Set((options.personalProjects ?? []).map(p => p.trim()).filter(p => p && p.length <= 64))].slice(0, 32)
  try {
    const data = await resumeMeteorJob<ServerResponse>({
      jobsPath: '/api/meteor/parse/jobs',
      jobId,
      onJobId: options.onJobId,
      signal: options.signal,
      onPhase: options.onPhase,
    })
    options.signal?.throwIfAborted()
    const hydrated = hydrateServerDrafts(data, options, projects, personalProjects)
    if (hydrated) return hydrated
  } catch (err) {
    options.signal?.throwIfAborted()
    return classifyCaptureFailure(err, hasImages, hasRefine)
  }
  return classifyCaptureFailure(null, hasImages, hasRefine)
}

/** No mutation is made until the user reviews the returned drafts. */
export async function parseCapture(options: CaptureOptions): Promise<CaptureResult> {
  options.signal?.throwIfAborted()
  const hasImages = !!options.images?.length
  const hasRefine = !!options.instruction?.trim() && !!options.currentDrafts?.length
  if (!options.text.trim() && !hasImages && !hasRefine) return { tasks: [], source: 'local' }
  if (!options.useAI) {
    const missing = missingMaterial(options.text, hasImages || hasRefine || options.sourceProvided)
    if (missing) return missing
    if (hasImages) return { tasks: [], source: 'local', warning: '图片识图需要开启 AI 整理并连接支持识图的流星 API 模型。' }
    if (hasRefine) return { tasks: [], source: 'local', warning: '多轮微调需要开启 AI 整理。' }
    return localCapture(options)
  }
  const enc = encryptionSnapshot()
  if (enc.enabled || enc.migration || enc.recordMissing) {
    if (hasImages) return { tasks: [], source: 'local', warning: '加密账户无法将图片发送至云端模型，请改用文字本地整理。' }
    return localCapture(options, errorHints.encryption_enabled)
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { tasks: [], kind: 'error', source: 'ai', warning: '当前离线，输入已保留。请联网后再试。' }
  }
  if (options.text.length > 2000) return { tasks: [], kind: 'error', source: 'ai', warning: '输入超过 2000 字，请分批处理。' }
  const { text, signal } = options
  const mode = options.mode ?? intakeMode('auto', text)
  const share = mode !== 'quick' && options.shareCandidates === true
  const location = share && options.autoLocation === true
  const library = share && !options.selectedOnly
  const projects = options.autoClassify ? [...new Set(options.projects.map(p => p.trim()).filter(p => p && p.length <= 48))].slice(0, 32) : []
  const personalProjects = library ? [...new Set((options.personalProjects ?? []).map(p => p.trim()).filter(p => p && p.length <= 64))].slice(0, 32) : []
  const candidates = share ? options.candidates?.slice(0, mode === 'plan' ? 12 : 5).map(c => ({
    ref: c.ref, title: c.title, due: c.due, deadline: c.deadline, recurring: c.recurring, readOnly: c.readOnly,
    durationMinutes: c.durationMinutes, fixedDate: c.fixedDate, priority: c.priority, blockedByRefs: c.blockedByRefs,
    ...(location && c.location ? { location: c.location } : {}), ...(options.shareNotes && c.notes ? { notes: c.notes } : {}),
  })) : undefined
  try {
    const payload: Record<string, unknown> = {
      text, consent: true, resultVersion: 2, mode, shareCandidates: share, shareLocation: location,
      shareNotes: share && !!options.shareNotes, selectedOnly: !!options.selectedOnly, sourceProvided: !!options.sourceProvided,
      zone: options.zone, selectedDay: options.selectedDay, connection: options.connection,
    }
    const hints = library && mode === 'plan' ? options.scheduleHints?.slice(0, 3) : undefined
    if (hints?.length) { payload.scheduleHints = hints; payload.shareMemory = true }
    if (hasImages) payload.images = options.images
    if (options.autoLocation) payload.autoLocation = true
    if (library && location && options.locationContext && mode === 'check') payload.locationContext = options.locationContext
    if (library && projects.length && mode === 'check') { payload.projects = projects; payload.autoClassify = true }
    if (personalProjects.length && mode === 'check') payload.personalProjects = personalProjects
    if (mode !== 'quick') { payload.defaultMinutes = options.defaultMinutes; payload.defaultUrgent = options.defaultUrgent }
    if (candidates?.length) payload.candidates = candidates
    if (hasRefine) {
      payload.currentDrafts = options.currentDrafts!.slice(0, 60).map(t => ({ title: t.title, due: t.due, deadline: t.deadline,
        recurrence: t.recurrence, weekParity: t.weekParity, durationMinutes: t.durationMinutes, reminderMinutes: t.reminderMinutes, urgent: t.urgent,
        ...(t.notes && options.shareNotes && share ? { notes: t.notes } : {}), ...(library && t.project ? { project: t.project } : {}) }))
      payload.instruction = options.instruction!.trim().slice(0, 1000)
      if (mode === 'plan' && library && location && options.shareNotes && options.history?.length) payload.history = options.history.slice(-4)
    }
    const data = await submitAndPollMeteorJob<ServerResponse>({
      jobsPath: '/api/meteor/parse/jobs',
      syncPath: '/api/meteor/parse',
      payload,
      syncTimeoutMs: hasImages || hasRefine ? 105_000 : 55_000,
      signal,
      onJobId: options.onJobId,
      onPhase: options.onPhase,
    })
    signal?.throwIfAborted()
    const hydrated = hydrateServerDrafts(data, { ...options, mode }, projects, personalProjects)
    if (hydrated) {
      const shared = [hints?.length ? '日程记忆 ' + hints.length + ' 条（' + hints.map(memoryLabel).join('、') + '）' : '', hasImages ? `图片 ${options.images!.length} 张` : '', hasRefine ? `草稿 ${options.currentDrafts!.length} 条` : '',
        candidates?.length ? `候选 ${candidates.length} 条` : '未发送已有日程', candidates?.some(c => c.location) ? '地点标签' : '',
        candidates?.some(c => c.notes) ? '备注' : '', payload.locationContext ? '地点提示' : '', payload.projects ? '分类' : '',
        payload.personalProjects ? '个人项目名' : '', payload.history ? '本次近期对话' : '']
      return { ...hydrated, disclosure: shared.filter(Boolean).join(' · ') }
    }
  } catch (err) {
    signal?.throwIfAborted()
    return classifyCaptureFailure(err, hasImages, hasRefine)
  }
  return classifyCaptureFailure(null, hasImages, hasRefine)
}

// Local-first candidate retrieval, semantic alias matching, action-stage
// separation, bounded AI candidate shortlisting and reviewed draft diffs
// (OpenSpec change meteor-dedup-links-tracking).
import { formatTime, localDueOf } from './dates'
import { PREFIX } from './crypto'
import { captureDue, isTaskWritableInScope, type CaptureWriteScope } from './meteorCapture'
import { reviewTimeConflicts, type ConflictKind } from './meteorIntervals'
import { computeReschedulePreview, hasLinkedDependents, type ReschedulePreview } from './meteorLinks'
import type { WeekendPolicy } from './meteorPrefs'
import { scopeOf } from './sharing'
import type { Due, Membership, Task } from './types'
import type { CaptureCandidate, CaptureTask } from '../meteor/parse'

export type DraftRelation = 'new' | 'duplicate' | 'update' | 'related' | 'conflict' | 'ambiguous'
export type DraftAction = 'create' | 'update' | 'related' | 'skip' | 'resolve'

export interface FieldDiff {
  field: 'title' | 'due' | 'deadline' | 'notes' | 'category' | 'waiting_for'
  label: string
  before: string
  after: string
}

export interface MatchSnapshot {
  id: string
  title: string
  due: Due | null
  dueText: string
  deadline: string | null
  description: string
  projectId: string | null
  labels: string[]
  recurring: boolean
  readOnly: boolean
  completed: boolean
  waitingFor: string
  scheduleLink: string
  score: number
  reason: string
}

export interface ReviewedDraft {
  id: string
  task: CaptureTask
  relation: DraftRelation
  action: DraftAction
  matchedTaskId?: string
  matchedSnapshot?: MatchSnapshot
  /** Candidate choices for disambiguation or switching matched target. */
  candidates: MatchSnapshot[]
  /** Unrelated task occupying the same date and overlapping time. */
  conflictTask?: MatchSnapshot
  conflictKind?: ConflictKind
  /** Index of an earlier draft in the same batch when duplicated within one submission. */
  withinBatchIndex?: number
  reason: string
  diffs: FieldDiff[]
  noteMode: 'append' | 'replace'
  /** Attached automatically when an update shifts an anchored task with dependents. */
  reschedulePreview?: ReschedulePreview
  /** Explicit user-triggered AI hint was applied. */
  fromAI?: boolean
}

const MAX_AI_CANDIDATES = 5

// General Chinese + bilingual synonym canonicalization (maps paraphrases to a canonical token).
const SYNONYMS: readonly [RegExp, string][] = [
  [/演示文稿|幻灯片|课件|ppt/gi, '幻灯片'],
  [/洗牙|洁牙|牙齿洁治|洁治/g, '洗牙'],
  [/差旅费|出差费用|出差费|旅费/g, '差旅费'],
  [/报销款|报销单|报销费用|报销|报了/g, '报销'],
  [/课题组会|小组例会|组会|例会/g, '组会'],
  [/评估/g, '评审'],
  [/论文汇报|毕业汇报|毕业答辩|论文答辩|答辩|汇报/g, '答辩'],
  [/修改意见|评审意见|审稿意见|批注/g, '修改意见'],
  [/会议纪要|会议记录|纪要/g, '纪要'],
  [/拿快递|取快递|取件|拿包裹|快递/g, '取快递'],
  [/交材料|提交材料|交论文|提交论文/g, '提交材料'],
  [/订机票|买机票|航班|机票/g, '机票'],
  [/体检|身体检查|医院检查/g, '体检'],
  [/补牙|看牙|牙科/g, '看牙'],
  [/线上会议|腾讯会议|视频会|视频会议|线上开|线上/g, '线上'],
  [/讲稿|演讲稿|发言稿|逐字稿/g, '讲稿'],
  [/彩排|预演|试讲|演练/g, '彩排'],
  [/核对|查收|确认到账|是否到账|到账/g, '核对到账'],
  [/签字|盖章|审批|批复|批准|确认/g, '确认'],
  [/发送|发给|寄出|提交|递交|上交/g, '提交'],
]

// Distinct action stages: high topic overlap across different stages means "related", never "duplicate".
type ActionStage =
  | 'book' | 'attend'
  | 'submit' | 'verify'
  | 'prepare' | 'rehearse' | 'print'
  | 'meeting' | 'followup'
  | 'pickup' | 'dropoff'
  | 'buy' | 'return'

const STAGE_RULES: readonly [ActionStage, RegExp][] = [
  ['verify', /核对|是否到账|到账|催回复|催一下|跟进结果|查收|确认收到|查询进度|追踪/],
  ['rehearse', /彩排|预演|试讲|演练|排练/],
  ['print', /打印|装订|复印|盖章/],
  ['followup', /纪要|整理修改意见|整理意见|总结会后|复盘|会后|结束后|完成后/],
  ['book', /预约|约个时间|约一下|挂号|预订|订一下/],
  ['attend', /去诊所|去医院|去口腔|去(?=看牙|洗牙|体检|检查|复查|复诊|面试|上课|开会)|赴约|前往|参加|出席|去做/],
  ['pickup', /接机|接人|接站|取件|取快递|拿快递|领取/],
  ['dropoff', /送机|送人|送站|寄快递|寄出|发快递/],
  ['return', /退货|退款|退票|退订|取消订单/],
  ['buy', /购买|买一下|下单|采购/],
  ['submit', /报销|提交|上交|递交|发给|发送|寄给|报了/],
  ['prepare', /准备|起草|写一下|做一下|制作|撰写|修改|润色/],
  ['meeting', /开会|开组会|评审|评估|答辩|汇报|面试|讨论|座谈/],
]

const CONFLICTING_STAGE_PAIRS = new Set([
  'book|attend', 'attend|book',
  'submit|verify', 'verify|submit',
  'prepare|rehearse', 'rehearse|prepare',
  'prepare|print', 'print|prepare',
  'rehearse|print', 'print|rehearse',
  'print|submit', 'submit|print',
  'meeting|followup', 'followup|meeting',
  'submit|followup', 'followup|submit',
  'pickup|dropoff', 'dropoff|pickup',
  'buy|return', 'return|buy',
  'prepare|meeting', 'meeting|prepare',
  'meeting|rehearse', 'rehearse|meeting',
])

const UPDATE_INTENT = /改成|改到|改为|推迟到|推迟|延后到|延后|提前到|顺延到|顺延|换成|换到|改时间|改期|时间不变|其他不变|加上备注|补充备注|补充一下|顺便带上|改为线上|换线上|改线上/
const REPEAT_INTENT = /再开一次|再来一次|再约一次|下周同一时间|补开一场|再办一次|重新约一次|再发一次|再交一次/
const KEEP_TIME_INTENT = /时间不变|点不变|原时间|其他不变/

const STOP_WORDS = /一下|那个|这个|事情|事项|安排|记得|记一下|帮我|请|需要|准备去|打算|关于|进行|开展|的|了|把|去|在|到|给|和|与/g

function plainText(v: unknown): string {
  if (typeof v !== 'string' || v.startsWith(PREFIX)) return ''
  return v.trim()
}

export function normalizeForMatch(raw: string): string {
  let s = raw.toLowerCase().replace(/[\s，,。；;：:！!？?（）()【】[\]「」『』“”"'·\-_/]+/g, ' ')
  for (const [re, canon] of SYNONYMS) s = s.replace(re, canon)
  s = s.replace(STOP_WORDS, '')
  return s.replace(/\s+/g, '').trim()
}

function bigrams(s: string): Set<string> {
  const out = new Set<string>()
  if (s.length <= 1) {
    if (s) out.add(s)
    return out
  }
  for (let i = 0; i < s.length - 1; i++) out.add(s.slice(i, i + 2))
  return out
}

function unigrams(s: string): Set<string> {
  return new Set([...s])
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0
  let inter = 0
  for (const x of a) if (b.has(x)) inter++
  return inter / (a.size + b.size - inter)
}

function dice(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0
  let inter = 0
  for (const x of a) if (b.has(x)) inter++
  return (2 * inter) / (a.size + b.size)
}

function containment(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0
  let inter = 0
  for (const x of a) if (b.has(x)) inter++
  return inter / Math.min(a.size, b.size)
}

export function actionStageOf(raw: string): ActionStage | null {
  for (const [stage, re] of STAGE_RULES) {
    if (re.test(raw)) return stage
  }
  return null
}

// Extract specific qualifiers (cities, person references, ordinals/numbers) to veto false merges.
const CITIES = /(北京|上海|广州|深圳|杭州|南京|武汉|成都|重庆|西安|天津|苏州|长沙|青岛|厦门|大连|沈阳|哈尔滨|济南|郑州|合肥|福州|昆明|香港|澳门|台北|东京|首尔|伦敦|纽约|旧金山|巴黎|新加坡)/g
const PEOPLE = /(?:小|老|大)[王李张刘陈杨黄赵周吴徐孙马朱胡郭林何高罗郑梁谢宋唐许邓冯韩曹曾彭萧蔡潘田董袁于余叶蒋杜苏魏程吕丁任沈姚卢姜崔钟谭陆汪范金石廖贾夏韦付方白邹孟熊秦邱江尹薛闫段雷侯龙史陶黎贺顾毛郝龚邵万钱严覃武戴莫孔向汤]|[王李张刘陈杨黄赵周吴徐孙马朱胡郭林何高罗郑梁谢宋唐许邓冯韩曹曾彭萧蔡潘田董袁于余叶蒋杜苏魏程吕丁任沈姚卢姜崔钟谭陆汪范金石廖贾夏韦付方白邹孟熊秦邱江尹薛闫段雷侯龙史陶黎贺顾毛郝龚邵万钱严覃武戴莫孔向汤](?:老师|教授|导师|博士|总|经理|医生|主任|同学|师兄|师姐|师弟|师妹)/g
const ORDINALS = /第[一二三四五六七八九十\d]+[章讲次节期轮版步]|v\d+(?:\.\d+)?|#[0-9]+/gi

function canonicalPerson(raw: string): string {
  if (/^(?:小|老|大)/.test(raw)) return raw
  const surname = raw[0] ?? raw
  if (/(?:老师|教授|导师|博士)$/.test(raw)) return surname + '师'
  if (/(?:同学|师兄|师姐|师弟|师妹)$/.test(raw)) return surname + '学'
  return raw
}

function extractQualifiers(raw: string): { cities: Set<string>; people: Set<string>; ordinals: Set<string> } {
  const cities = new Set<string>()
  const people = new Set<string>()
  const ordinals = new Set<string>()
  for (const m of raw.matchAll(CITIES)) cities.add(m[0])
  for (const m of raw.matchAll(PEOPLE)) people.add(canonicalPerson(m[0]))
  for (const m of raw.matchAll(ORDINALS)) ordinals.add(m[0].toLowerCase())
  return { cities, people, ordinals }
}

function hasDisjointSet(a: Set<string>, b: Set<string>): boolean {
  if (!a.size || !b.size) return false
  for (const x of a) if (b.has(x)) return false
  return true
}

export function hasQualifierConflict(a: string, b: string): boolean {
  const qa = extractQualifiers(a)
  const qb = extractQualifiers(b)
  return hasDisjointSet(qa.cities, qb.cities) || hasDisjointSet(qa.people, qb.people) || hasDisjointSet(qa.ordinals, qb.ordinals)
}

function parseMinutes(hhmm: string): number | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm)
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}

function formatDueText(due: Due | null, zone: string): string {
  const local = localDueOf(due, zone)
  if (!local) return ''
  return local.time ? local.date + 'T' + local.time : local.date
}

function nearClockTime(aDue: string, bDue: string, windowMin = 30): boolean {
  if (aDue.length < 16 || bDue.length < 16) return false
  if (aDue.slice(0, 10) !== bDue.slice(0, 10)) return false
  const ma = parseMinutes(aDue.slice(11, 16))
  const mb = parseMinutes(bDue.slice(11, 16))
  if (ma === null || mb === null) return false
  return Math.abs(ma - mb) <= windowMin
}

function hasDistinctClockTime(aDue: string, bDue: string): boolean {
  if (aDue.length < 16 || bDue.length < 16) return false
  if (aDue.slice(0, 10) !== bDue.slice(0, 10)) return true
  const ma = parseMinutes(aDue.slice(11, 16))
  const mb = parseMinutes(bDue.slice(11, 16))
  if (ma === null || mb === null) return false
  return Math.abs(ma - mb) > 30
}

function textSimilarity(aRaw: string, bRaw: string): number {
  const a = normalizeForMatch(aRaw)
  const b = normalizeForMatch(bRaw)
  if (!a || !b) return 0
  if (a === b) return 1
  const bi = jaccard(bigrams(a), bigrams(b))
  const biCont = containment(bigrams(a), bigrams(b))
  const uni = dice(unigrams(a), unigrams(b))
  const sub = a.includes(b) || b.includes(a) ? Math.min(a.length, b.length) / Math.max(a.length, b.length) : 0
  return Math.min(1, bi * 0.45 + biCont * 0.25 + uni * 0.2 + sub * 0.25)
}

function stripRescheduleBoilerplate(raw: string): string {
  return raw
    .replace(/改成|改到|改为|推迟到|推迟|延后到|延后|提前到|顺延到|顺延|换成|换到|时间不变|其他不变|补充一下|加上备注|补充备注/g, ' ')
    .replace(/(?:下下|下|本|这)?(?:个)?(?:周|星期|礼拜)[一二三四五六日天末1-7]/g, ' ')
    .replace(/(?:\d{4}[年./-])?\d{1,2}[月./-]\d{1,2}[日号]?|\d{1,2}[日号]/g, ' ')
    .replace(/(?:凌晨|早上|上午|中午|下午|傍晚|晚上)?[0-9零一二两三四五六七八九十]{1,3}(?:[:：]\d{2}|[时点](?:半|一刻|三刻|\d+分?)?)/g, ' ')
    .trim()
}

export interface MatchContext {
  rawText: string
  tasks: readonly Task[]
  memberships: Map<string, Membership>
  labelNames: ReadonlyMap<string, string>
  zone: string
  targetTaskId?: string
  weekendDefault?: WeekendPolicy
  writeScope?: CaptureWriteScope
}

function toSnapshot(task: Task, zone: string, memberships: Map<string, Membership>, score: number, reason: string, writeScope?: CaptureWriteScope): MatchSnapshot {
  return {
    id: task.id,
    title: plainText(task.title),
    due: task.due,
    dueText: formatDueText(task.due, zone),
    deadline: task.deadline ?? null,
    description: plainText(task.description),
    projectId: task.project_id,
    labels: task.labels,
    recurring: !!task.recurrence && !task.series_id,
    readOnly: !isTaskWritableInScope(task, memberships, writeScope),
    completed: !!task.completed_at,
    waitingFor: plainText(task.waiting_for),
    scheduleLink: task.schedule_link ?? '',
    score,
    reason,
  }
}

function scorePair(draft: CaptureTask, rawClause: string, existing: Task, zone: string, labelNames: ReadonlyMap<string, string>): {
  score: number
  textScore: number
  sameDay: boolean
  sameTime: boolean
  distinctTime: boolean
  sameScope: boolean
  reasonParts: string[]
} {
  const existingTitle = plainText(existing.title)
  const existingDesc = plainText(existing.description)
  if (!existingTitle) return { score: 0, textScore: 0, sameDay: false, sameTime: false, distinctTime: false, sameScope: true, reasonParts: [] }

  const draftCombined = stripRescheduleBoilerplate(draft.title + ' ' + draft.notes) || draft.title
  const titleSim = textSimilarity(draftCombined, existingTitle)
  const clauseSim = textSimilarity(stripRescheduleBoilerplate(rawClause), existingTitle)
  const notesSim = existingDesc ? textSimilarity(draftCombined, existingTitle + ' ' + existingDesc.slice(0, 80)) * 0.85 : 0
  const textScore = Math.max(titleSim, clauseSim, notesSim)

  const existingDue = formatDueText(existing.due, zone)
  const draftDue = formatDueText(captureDue(draft.due, draft.zone || zone), zone)
  const sameDay = !!draftDue && !!existingDue && draftDue.slice(0, 10) === existingDue.slice(0, 10)
  const sameTime = nearClockTime(draftDue, existingDue, 30)
  const distinctTime = hasDistinctClockTime(draftDue, existingDue)
  const existingCats = existing.labels.map(id => labelNames.get(id)).filter(Boolean)
  const sameCategory = !!draft.project && existingCats.includes(draft.project)
  const sameProject = !!draft.projectId && existing.project_id === draft.projectId

  let score = textScore
  const reasonParts: string[] = []
  if (titleSim >= 0.45 || clauseSim >= 0.45) reasonParts.push('主题相近')
  if (sameTime) {
    score = Math.min(1, score + 0.16)
    reasonParts.push('同一时段')
  } else if (sameDay && !distinctTime) {
    score = Math.min(1, score + 0.08)
    reasonParts.push('同一天')
  }
  const place = draft.locationState !== 'off' ? draft.resolvedLocation : null
  const saved = typeof existing.location === 'object' ? existing.location : null
  if (place && saved && (place.place_id && place.place_id === saved.place_id || place.name && place.name === saved.name)) {
    score = Math.min(1, score + 0.1)
    reasonParts.push('同一地点')
  }
  if (sameProject) {
    score = Math.min(1, score + 0.07)
    reasonParts.push('同一项目')
  } else if (sameCategory) {
    score = Math.min(1, score + 0.04)
  }
  return { score, textScore, sameDay, sameTime, distinctTime, sameScope: true, reasonParts }
}

function buildUpdateDiffs(draft: CaptureTask, target: MatchSnapshot, rawClause: string, noteMode: 'append' | 'replace'): {
  nextTask: CaptureTask
  diffs: FieldDiff[]
} {
  const keepTime = KEEP_TIME_INTENT.test(rawClause)
  let nextDue = draft.due
  if (nextDue && nextDue.length === 10 && target.dueText.length >= 16 && (keepTime || !/\d{1,2}[:：点时]/.test(rawClause))) {
    nextDue = nextDue + target.dueText.slice(10, 16)
  }
  if (!nextDue && target.dueText) nextDue = target.dueText

  const diffs: FieldDiff[] = []
  if (nextDue && nextDue !== target.dueText) {
    diffs.push({ field: 'due', label: '时间', before: target.dueText || '未安排', after: nextDue })
  }
  if (draft.deadline && draft.deadline !== (target.deadline ?? '')) {
    diffs.push({ field: 'deadline', label: '截止日期', before: target.deadline || '无', after: draft.deadline })
  }
  const extraNotes = draft.notes.trim() || (
    /线上|线下|会议室|报告厅|地点/.test(rawClause) && !target.description.includes(draft.title)
      ? draft.title
      : ''
  )
  let mergedNotes = target.description
  if (extraNotes && !target.description.includes(extraNotes)) {
    mergedNotes = noteMode === 'append' && target.description
      ? target.description + '\n' + extraNotes
      : extraNotes
    diffs.push({ field: 'notes', label: '备注', before: target.description || '无', after: mergedNotes })
  }
  if (draft.waitingFor && draft.waitingFor !== target.waitingFor) {
    diffs.push({ field: 'waiting_for', label: '等待条件', before: target.waitingFor || '无', after: draft.waitingFor })
  }
  // If user only changed wording/location without touching due or notes, surface title/note supplement clearly.
  if (!diffs.length && draft.title && draft.title !== target.title) {
    mergedNotes = target.description ? target.description + '\n' + draft.title : draft.title
    diffs.push({ field: 'notes', label: '补充备注', before: target.description || '无', after: mergedNotes })
  }
  const nextTask: CaptureTask = {
    ...draft,
    title: target.title || draft.title,
    due: nextDue,
    deadline: draft.deadline || target.deadline || undefined,
    notes: mergedNotes,
    projectId: target.projectId ?? draft.projectId,
  }
  return { nextTask, diffs }
}

/**
 * Shortlist at most 5 sanitized local candidates for optional AI relation judgment.
 * Never includes internal DB IDs, project IDs, member lists or encrypted ciphertext.
 */
export function shortlistCandidatesForAI(
  rawText: string,
  tasks: readonly Task[],
  memberships: Map<string, Membership>,
  labelNames: ReadonlyMap<string, string>,
  zone: string,
  targetTaskId?: string,
  selectedDay?: string,
  writeScope?: CaptureWriteScope,
): { candidates: CaptureCandidate[]; refToTaskId: Map<string, string> } {
  const scored: { task: Task; score: number }[] = []
  const cleanedRaw = stripRescheduleBoilerplate(rawText) || rawText
  for (const t of tasks) {
    if (t.deleted_at || t.skipped || t.completed_at) continue
    const title = plainText(t.title)
    if (!title) continue
    if (targetTaskId && t.id === targetTaskId) {
      scored.push({ task: t, score: 10 })
      continue
    }
    const sim = Math.max(textSimilarity(cleanedRaw, title), textSimilarity(rawText, title))
    const dueText = formatDueText(t.due, zone)
    const dayBoost = selectedDay && dueText.startsWith(selectedDay) ? 0.18 : 0
    const total = sim + dayBoost
    if (total >= 0.22) scored.push({ task: t, score: total })
  }
  scored.sort((a, b) => b.score - a.score || (a.task.id < b.task.id ? -1 : 1))
  const top = scored.slice(0, MAX_AI_CANDIDATES)
  const candidates: CaptureCandidate[] = []
  const refToTaskId = new Map<string, string>()
  top.forEach(({ task }, idx) => {
    const ref = 'c' + (idx + 1)
    refToTaskId.set(ref, task.id)
    const due = formatDueText(task.due, zone)
    const category = task.labels.map(id => labelNames.get(id)).find(Boolean) ?? ''
    const notes = plainText(task.description).slice(0, 160)
    candidates.push({
      ref,
      title: plainText(task.title).slice(0, 160),
      ...(due ? { due } : {}),
      ...(task.deadline ? { deadline: task.deadline } : {}),
      ...(category ? { category: category.slice(0, 48) } : {}),
      ...(notes ? { notes } : {}),
      ...(task.recurrence && !task.series_id ? { recurring: true } : {}),
      ...(!isTaskWritableInScope(task, memberships, writeScope) ? { readOnly: true } : {}),
    })
  })
  return { candidates, refToTaskId }
}

/**
 * Analyze a parsed batch of drafts against existing visible tasks and earlier drafts in the batch.
 * Produces reviewed drafts with relation, default safe action, diffs, conflict and reschedule preview.
 */
export function analyzeDraftBatch(
  drafts: readonly CaptureTask[],
  ctx: MatchContext,
  refToTaskId?: ReadonlyMap<string, string>,
): ReviewedDraft[] {
  const { rawText, tasks, memberships, labelNames, zone, targetTaskId, weekendDefault, writeScope } = ctx
  const liveOpen = tasks.filter(t => !t.deleted_at && !t.skipped && !t.completed_at && !!plainText(t.title))
  const byId = new Map(tasks.map(t => [t.id, t]))
  const clauses = rawText.split(/[\n。；;！？!?]+/).map(s => s.trim()).filter(Boolean)
  const explicitTarget = targetTaskId ? byId.get(targetTaskId) : undefined

  const out: ReviewedDraft[] = []
  for (let i = 0; i < drafts.length; i++) {
    const draft = drafts[i]
    const rawClause = clauses[i] ?? rawText
    const id = 'd-' + i
    const isRepeat = REPEAT_INTENT.test(rawClause) || REPEAT_INTENT.test(draft.title)
    const isUpdate = !isRepeat && (UPDATE_INTENT.test(rawClause) || (!!explicitTarget && i === 0))

    // 1. Check within-batch duplicate against earlier drafts first.
    // Same-day items at distinct clock times (> 30 min apart) or distinct
    // recurrence/week-parity (e.g. multiple classes in a timetable) are NEVER duplicates.
    let batchDupIndex: number | undefined
    for (let j = 0; j < i; j++) {
      const prev = drafts[j]
      const sim = textSimilarity(draft.title, prev.title)
      const sa = actionStageOf(draft.title)
      const sb = actionStageOf(prev.title)
      const stageConflict = !!sa && !!sb && CONFLICTING_STAGE_PAIRS.has(sa + '|' + sb)
      const distinctSchedule =
        hasDistinctClockTime(draft.due, prev.due) ||
        (!!draft.weekParity && !!prev.weekParity && draft.weekParity !== prev.weekParity) ||
        (!!draft.recurrence && !!prev.recurrence && draft.recurrence !== prev.recurrence)
      if (sim >= 0.72 && !stageConflict && !hasQualifierConflict(draft.title, prev.title) && !distinctSchedule) {
        if (!draft.due || !prev.due || draft.due.slice(0, 10) === prev.due.slice(0, 10)) {
          batchDupIndex = j
          break
        }
      }
    }

    // 2. Deterministic target (explicitly selected task by user).
    if (explicitTarget && !explicitTarget.deleted_at && i === 0) {
      const snap = toSnapshot(explicitTarget, zone, memberships, 1, '已点选正在补充的事项', writeScope)
      if (isRepeat) {
        out.push({
          id, task: { ...draft, relatedTaskIds: [...new Set([...(draft.relatedTaskIds ?? []), explicitTarget.id])] },
          relation: 'related', action: 'related', matchedTaskId: explicitTarget.id, matchedSnapshot: snap,
          candidates: [snap], reason: '保留原事项，按关联新增下一次安排', diffs: [], noteMode: 'append',
        })
        continue
      }
      if (snap.readOnly) {
        out.push({
          id, task: { ...draft, relatedTaskIds: [...new Set([...(draft.relatedTaskIds ?? []), explicitTarget.id])] },
          relation: 'related', action: 'related', matchedTaskId: explicitTarget.id, matchedSnapshot: snap,
          candidates: [snap], reason: '原事项为只读，无法直接修改，可关联并新增', diffs: [], noteMode: 'append',
        })
        continue
      }
      const { nextTask, diffs } = buildUpdateDiffs(draft, snap, rawClause, 'append')
      let reschedulePreview: ReschedulePreview | undefined
      if (nextTask.due && nextTask.due !== snap.dueText && hasLinkedDependents(explicitTarget.id, tasks, memberships)) {
        const [d, tm] = nextTask.due.split('T')
        reschedulePreview = computeReschedulePreview({
          anchor: explicitTarget,
          newDue: tm ? { date: d, time: tm, tz: draft.zone ?? zone } : { date: d },
          tasks, memberships, zone, weekendDefault,
        })
      }
      out.push({
        id, task: nextTask, relation: 'update', action: 'update', matchedTaskId: explicitTarget.id, matchedSnapshot: snap,
        candidates: [snap], reason: '补充并更新已选事项「' + snap.title + '」', diffs, noteMode: 'append', reschedulePreview,
      })
      continue
    }

    // 3. Score all open live tasks locally (restricted to compatible sharing scope if destination project set).
    const draftScope = draft.projectId ? scopeOf(draft.projectId, memberships) : undefined
    const ranked: { task: Task; snap: MatchSnapshot; textScore: number; sameDay: boolean; sameTime: boolean; distinctTime: boolean }[] = []

    for (const existing of liveOpen) {
      if (draftScope && scopeOf(existing.project_id, memberships) !== draftScope) continue
      const res = scorePair(draft, rawClause, existing, zone, labelNames)
      const reason = res.reasonParts.join(' · ') || '已有事项'
      if (res.score >= 0.36) {
        ranked.push({
          task: existing,
          snap: toSnapshot(existing, zone, memberships, res.score, reason, writeScope),
          textScore: res.textScore,
          sameDay: res.sameDay,
          sameTime: res.sameTime,
          distinctTime: res.distinctTime,
        })
      }
    }
    ranked.sort((a, b) => b.snap.score - a.snap.score || (a.task.id < b.task.id ? -1 : 1))

    // 4. Resolve optional AI hint if model returned a valid candidateRef.
    const aiTargetId = draft.aiCandidateRef && refToTaskId ? refToTaskId.get(draft.aiCandidateRef) : undefined
    const aiMatch = aiTargetId ? liveOpen.find(t => t.id === aiTargetId && (!draftScope || scopeOf(t.project_id, memberships) === draftScope)) : undefined
    const aiRelation = aiMatch ? draft.aiRelation : undefined

    const top = ranked[0]
    const second = ranked[1]

    // Ensure top candidate honors AI match when local score was borderline but AI found a paraphrase.
    const chosenTask = aiMatch && (!top || aiMatch.id === top.task.id || aiRelation === 'update' || aiRelation === 'duplicate' || aiRelation === 'related')
      ? aiMatch
      : top?.task
    const chosenEntry = chosenTask ? ranked.find(r => r.task.id === chosenTask.id) : undefined
    const chosenSnap = chosenEntry?.snap ?? (chosenTask ? toSnapshot(chosenTask, zone, memberships, 0.72, draft.aiReason || '语义相近', writeScope) : undefined)
    const candidateSnaps = ranked.slice(0, 4).map(r => r.snap)
    if (chosenSnap && !candidateSnaps.some(c => c.id === chosenSnap.id)) candidateSnaps.unshift(chosenSnap)

    // 5. Check action-stage separation & qualifier conflict veto (critical to avoid false duplicates!).
    const draftStage = actionStageOf(draft.title + ' ' + rawClause)
    const targetStage = chosenSnap ? actionStageOf(chosenSnap.title) : null
    const stageConflict = !!draftStage && !!targetStage && CONFLICTING_STAGE_PAIRS.has(draftStage + '|' + targetStage)
    const qualConflict = chosenSnap ? hasQualifierConflict(draft.title + ' ' + rawClause, chosenSnap.title) : false

    // 6. Classify relation & default action (suspected duplicates default to create
    // with a visible warning and a batch switch so users never have to opt in one-by-one).
    if (batchDupIndex !== undefined) {
      out.push({
        id, task: draft, relation: 'duplicate', action: 'create', candidates: candidateSnaps,
        withinBatchIndex: batchDupIndex,
        reason: '与本批第 ' + (batchDupIndex + 1) + ' 条「' + drafts[batchDupIndex].title + '」疑似重复',
        diffs: [], noteMode: 'append',
      })
      continue
    }

    if (isRepeat && chosenSnap && !qualConflict) {
      out.push({
        id, task: { ...draft, relatedTaskIds: [...new Set([...(draft.relatedTaskIds ?? []), chosenSnap.id])] },
        relation: 'related', action: 'related', matchedTaskId: chosenSnap.id, matchedSnapshot: chosenSnap,
        candidates: candidateSnaps,
        reason: chosenSnap.recurring ? '保留原周期事项，单独新增这一次安排' : '关联「' + chosenSnap.title + '」并另建新一场',
        diffs: [], noteMode: 'append',
      })
      continue
    }

    // Ambiguous update: two or more plausible editable targets with close scores.
    if (isUpdate && top && second && !qualConflict && top.snap.score >= 0.42 && second.snap.score >= 0.42 && (top.snap.score - second.snap.score) < 0.14) {
      out.push({
        id, task: draft, relation: 'ambiguous', action: 'resolve',
        candidates: ranked.slice(0, 3).map(r => r.snap),
        reason: '找到多条相似事项，请选择要更新哪一条，或另建新事项',
        diffs: [], noteMode: 'append',
      })
      continue
    }

    // A model hint can invite a decision, never select an update on its own.
    if (chosenSnap && !qualConflict && aiRelation === 'update' && (!isUpdate || !chosenEntry || chosenEntry.textScore < 0.34 || chosenEntry !== top || stageConflict)) {
      out.push({
        id, task: draft, relation: 'ambiguous', action: 'resolve', candidates: candidateSnaps,
        reason: '可能与「' + chosenSnap.title + '」有关，请确认是否更新，或另建新事项',
        diffs: [], noteMode: 'append', fromAI: true,
      })
      continue
    }

    // Update existing task only when the input and local matching both support it.
    if (chosenTask && chosenSnap && !qualConflict && !stageConflict && isUpdate && chosenEntry === top && chosenEntry && chosenEntry.textScore >= 0.34) {
      if (chosenSnap.readOnly) {
        out.push({
          id, task: { ...draft, relatedTaskIds: [...new Set([...(draft.relatedTaskIds ?? []), chosenSnap.id])] },
          relation: 'related', action: 'related', matchedTaskId: chosenSnap.id, matchedSnapshot: chosenSnap,
          candidates: candidateSnaps, reason: '「' + chosenSnap.title + '」为只读事项，不能直接覆盖，可关联并新增',
          diffs: [], noteMode: 'append', fromAI: !!aiMatch,
        })
        continue
      }
      const { nextTask, diffs } = buildUpdateDiffs(draft, chosenSnap, rawClause, 'append')
      let reschedulePreview: ReschedulePreview | undefined
      if (nextTask.due && nextTask.due !== chosenSnap.dueText && hasLinkedDependents(chosenTask.id, tasks, memberships)) {
        const [d, tm] = nextTask.due.split('T')
        reschedulePreview = computeReschedulePreview({
          anchor: chosenTask,
          newDue: tm ? { date: d, time: tm, tz: draft.zone ?? zone } : { date: d },
          tasks, memberships, zone, weekendDefault,
        })
      }
      out.push({
        id, task: nextTask, relation: 'update', action: 'update', matchedTaskId: chosenSnap.id, matchedSnapshot: chosenSnap,
        candidates: candidateSnaps,
        reason: draft.aiReason || ('识别为更新已有事项「' + chosenSnap.title + '」'),
        diffs, noteMode: 'append', reschedulePreview, fromAI: !!aiMatch,
      })
      continue
    }

    // Related follow-up action (high topic overlap but distinct action stage, or AI explicitly marked related).
    if (chosenSnap && !qualConflict && (
      (stageConflict && (chosenEntry ? chosenEntry.textScore >= 0.38 : !!aiMatch)) ||
      (aiRelation === 'related' && !stageConflict)
    )) {
      out.push({
        id, task: { ...draft, relatedTaskIds: [...new Set([...(draft.relatedTaskIds ?? []), chosenSnap.id])] },
        relation: 'related', action: 'related', matchedTaskId: chosenSnap.id, matchedSnapshot: chosenSnap,
        candidates: candidateSnaps,
        reason: draft.aiReason || ('与「' + chosenSnap.title + '」相关，但属于不同步骤，建议关联并新增'),
        diffs: [], noteMode: 'append', fromAI: !!aiMatch,
      })
      continue
    }

    // Suspected duplicate (same action stage, no qualifier conflict, and NOT at distinct clock times > 30 min apart).
    const existingDistinctSchedule =
      (chosenSnap ? hasDistinctClockTime(formatDueText(captureDue(draft.due, draft.zone || zone), zone), chosenSnap.dueText) : false) ||
      (!!draft.recurrence && !!chosenTask?.recurrence && draft.recurrence !== chosenTask.recurrence)
    if (chosenSnap && !stageConflict && !qualConflict && !existingDistinctSchedule && (
      (chosenEntry && chosenEntry.textScore >= 0.62 && (!draft.due || !chosenSnap.dueText || (chosenEntry.sameDay && !chosenEntry.distinctTime))) ||
      (chosenEntry && chosenEntry.textScore >= 0.45 && chosenEntry.sameTime) ||
      (aiRelation === 'duplicate')
    )) {
      out.push({
        id, task: draft, relation: 'duplicate', action: 'create', matchedTaskId: chosenSnap.id, matchedSnapshot: chosenSnap,
        candidates: candidateSnaps,
        reason: draft.aiReason || ('与已有事项「' + chosenSnap.title + '」疑似重复（' + chosenSnap.reason + '）'),
        diffs: [], noteMode: 'append', fromAI: !!aiMatch,
      })
      continue
    }

    // Clean new task.
    out.push({
      id, task: draft, relation: 'new', action: 'create',
      candidates: candidateSnaps, reason: '', diffs: [], noteMode: 'append',
    })
  }
  return attachConflicts(out, tasks, memberships, zone, writeScope)
}

function attachConflicts(
  items: ReviewedDraft[], tasks: readonly Task[], memberships: Map<string, Membership>, zone: string, writeScope?: CaptureWriteScope,
) {
  const { pairs } = reviewTimeConflicts(items.map(t => t.task), tasks, zone, undefined, items.map(t => t.action === 'update' ? t.matchedTaskId : undefined))
  for (const { first, second, kind } of pairs) {
    for (const [self, other] of [[first, second], [second, first]]) {
      if (self.index === undefined || items[self.index].relation !== 'new') continue
      if (other.index !== undefined && items[other.index].withinBatchIndex === self.index) continue
      const label = kind === 'near' ? '时间接近，结束时间待确认' : kind === 'estimate' ? '按预计时长可能重叠' : '时间重叠'
      const snap = other.task ? toSnapshot(other.task, zone, memberships, 0, label, writeScope) : undefined
      const ref = other.index === undefined ? '' : `本批第 ${other.index + 1} 条`
      items[self.index] = {
        ...items[self.index], relation: 'conflict', conflictKind: kind,
        conflictTask: snap && { ...snap, dueText: other.due },
        reason: `与${ref}「${other.title}」（${other.due.slice(5, 10)} ${formatTime(other.due.slice(11))}）${label}，可改时间或保留两条`,
      }
    }
  }
  return items
}

/** Recompute diffs and reschedule preview when user switches a draft's matched target or note mode. */
export function selectUpdateTarget(
  item: ReviewedDraft,
  target: MatchSnapshot,
  rawText: string,
  tasks: readonly Task[],
  memberships: Map<string, Membership>,
  zone: string,
  weekendDefault?: WeekendPolicy,
  noteMode: 'append' | 'replace' = item.noteMode,
): ReviewedDraft {
  if (target.readOnly) {
    return {
      ...item, relation: 'related', action: 'related', matchedTaskId: target.id, matchedSnapshot: target,
      reason: '该事项为只读，无法直接更新，已改为关联并新增', diffs: [], reschedulePreview: undefined,
    }
  }
  const { nextTask, diffs } = buildUpdateDiffs(item.task, target, rawText, noteMode)
  const live = tasks.find(t => t.id === target.id)
  let reschedulePreview: ReschedulePreview | undefined
  if (live && nextTask.due && nextTask.due !== target.dueText && hasLinkedDependents(live.id, tasks, memberships)) {
    const [d, tm] = nextTask.due.split('T')
    reschedulePreview = computeReschedulePreview({
      anchor: live,
      newDue: tm ? { date: d, time: tm, tz: nextTask.zone ?? zone } : { date: d },
      tasks, memberships, zone, weekendDefault,
    })
  }
  return {
    ...item,
    task: nextTask,
    relation: 'update',
    action: 'update',
    matchedTaskId: target.id,
    matchedSnapshot: target,
    reason: '将更新已有事项「' + target.title + '」',
    diffs,
    noteMode,
    reschedulePreview,
  }
}

/** Refresh diffs, conflict status and cascade preview after manual edits in TaskEditor. */
export function refreshEditedDraft(
  item: ReviewedDraft,
  edited: CaptureTask,
  tasks: readonly Task[],
  memberships: Map<string, Membership>,
  zone: string,
  weekendDefault?: WeekendPolicy,
): ReviewedDraft {
  if (item.relation === 'new' || item.relation === 'conflict') {
    return attachConflicts([{ ...item, task: edited, relation: 'new', conflictTask: undefined, conflictKind: undefined, reason: '' }], tasks, memberships, zone)[0]
  }
  if (item.action === 'update' && item.matchedSnapshot) {
    const snap = item.matchedSnapshot
    const diffs: FieldDiff[] = []
    if (edited.due && edited.due !== snap.dueText) {
      diffs.push({ field: 'due', label: '时间', before: snap.dueText || '未安排', after: edited.due })
    }
    if ((edited.deadline ?? '') && edited.deadline !== (snap.deadline ?? '')) {
      diffs.push({ field: 'deadline', label: '截止日期', before: snap.deadline || '无', after: edited.deadline! })
    }
    if (edited.notes.trim() !== snap.description.trim()) {
      diffs.push({ field: 'notes', label: '备注', before: snap.description || '无', after: edited.notes.trim() || '无' })
    }
    if ((edited.waitingFor ?? '') !== snap.waitingFor) {
      diffs.push({ field: 'waiting_for', label: '等待条件', before: snap.waitingFor || '无', after: edited.waitingFor || '无' })
    }
    const live = tasks.find(t => t.id === snap.id)
    let reschedulePreview: ReschedulePreview | undefined
    if (live && edited.due && edited.due !== snap.dueText && hasLinkedDependents(live.id, tasks, memberships)) {
      const [d, tm] = edited.due.split('T')
      reschedulePreview = computeReschedulePreview({
        anchor: live,
        newDue: tm ? { date: d, time: tm, tz: edited.zone ?? zone } : { date: d },
        tasks, memberships, zone, weekendDefault,
      })
    }
    return { ...item, task: edited, diffs, reschedulePreview }
  }
  return { ...item, task: edited }
}

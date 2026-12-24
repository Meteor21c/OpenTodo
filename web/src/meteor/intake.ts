import { addDaysISO, instantToLocalDue, localDueOf } from '../lib/dates'
import type { Task } from '../lib/types'
import type { CaptureResult, CaptureTask } from './parse'

export type IntakeMode = 'quick' | 'check' | 'plan'
export type IntakeChoice = 'auto' | IntakeMode
export const modeNames = { auto: '自动', quick: '快速录入', check: '智能核对', plan: '综合规划' }
export const clarifyActions = ['attach', 'paste', 'choose_source', 'text_only', 'reply'] as const
export type ClarifyAction = typeof clarifyActions[number]
export function validActions(value: unknown): value is ClarifyAction[] {
  return Array.isArray(value) && value.length > 0 && value.length <= clarifyActions.length &&
    value.every(v => clarifyActions.includes(v)) && new Set(value).size === value.length
}

export function intakeMode(choice: IntakeChoice, text: string, selected = false): IntakeMode {
  if (choice !== 'auto') return choice
  if (/综合规划|规划|排程|优先级|先做什么|先做哪|怎么安排|行程安排|行程建议|安排(?:一下|下)?(?:我)?(?:今天|明天|后天|这周|本周|下周|一天|一周|最近|近期)(?:的)?(?:日程|行程|任务|安排|工作|$)|天气|通勤|赶得上|来得及|出发地|路线|准备什么|需要准备|要注意|注意什么|如何准备|准备建议|优化(?:安排|行程)|安排.*先后/.test(text)) return 'plan'
  if (selected || /核对|查重|冲突|对照|重复了|有没有|已有|原来|上一次|之前的|改到|改期|调整|调到|变到|推迟|顺延|挪到|取消|更新|补充到|关联|衔接|日程概览|有哪些安排|有什么安排/.test(text)) return 'check'
  return 'quick'
}

const sourceRx = /课表|课程表|节次表|时间表|作息表|排班表|截图|图片|照片|附件|图[上中里]|这张图|这份表|这张表|下图|如图|附图|通知图|原表|这份通知|这份文件|这份文档|这张票|这张单|海报/
const extractionRx = /识别|提取|录入|导入|导出到日历|按照|参照|根据|添加|生成|转成|整理|照着|帮我看|如图|图[上中里]|下图|按这|看这|从这|变到|改到|调到|第.{1,3}节.*第.{1,3}节|读取|安排到日历/
const independentRx = /提醒(?:我|一下)?(?:记得)?(?:发|交|带|转发|上传|制作|打印|看|检查|整理|做|拍|修改|核对|下载|更新)|(?:发送|发给|打印|上传|制作|下载|领取|拍摄|拍一张|提交|拍下|转发|交)(?:一下|这个|这张|这份|一份)?(?:课表|图片|附件|截图|照片|课程表)/
const clockRx = /(?:[01]?\d|2[0-3])[:：][0-5]\d|[零一二三四五六七八九十两\d]{1,3}[点时](?:半|\d+分)?/
export const questionTitle = (source: 'ai' | 'local') => source === 'ai' ? 'AI 追问' : '本机检查'

// For explicit local parsing and deciding whether to offer a local retry only.
export function missingMaterial(text: string, supplied = false): CaptureResult | undefined {
  const s = text.trim()
  if (supplied || !s || !sourceRx.test(s) || independentRx.test(s)) return
  const timetable = /课表|课程表|节次|作息表|原表/.test(s)
  if (!extractionRx.test(s) && !/^(?:这[份张个])?(?:课表|课程表|截图|附件|图片)[。！!？?]?$/.test(s)) return
  if (clockRx.test(s) && /(?:上.{1,12}课|课[，。\n]|课$|开会|会议|上班|下班|组会|考试|面试|讲座|报到|出发|到达|培训|研讨|答辩|讲课|签到|值班|[\n：:]\s*周[一二三四五六日])/.test(s) && !/第.{1,3}节.*第.{1,3}节/.test(s)) return
  return { kind: 'clarify', source: 'local', tasks: [], reason: 'missing_source',
    question: timetable ? '还没收到课表。请补一张课表和节次时间表，或直接粘贴课程与时间。原来的说明已保留。' : '还没收到要识别的材料。请补一张图片，或粘贴其中的文字。',
    actions: ['attach', 'paste', 'choose_source', 'text_only'] }
}

export function independentText(text: string): boolean {
  return !!text.trim() && !missingMaterial(text) && !/(?:原来的|之前的|那[个项场]|改到|改期|调到|变到|推迟|顺延|挪到|取消|删掉|删除|这张|这份|第.{1,3}节.*第.{1,3}节)/.test(text) && intakeMode('auto', text) === 'quick'
}

export function targetDay(text: string, selected: string | undefined, zone: string): string {
  const today = instantToLocalDue(Date.now(), zone).date
  const absolute = text.match(/(?:(\d{4})[年./-])?(\d{1,2})[月./-](\d{1,2})(?:日|号)?/)
  if (absolute) {
    const day = `${absolute[1] || today.slice(0, 4)}-${absolute[2].padStart(2, '0')}-${absolute[3].padStart(2, '0')}`
    if (Number.isFinite(Date.parse(day)) && addDaysISO(day, 0) === day) return !absolute[1] && day < today ? `${Number(today.slice(0, 4)) + 1}${day.slice(4)}` : day
  }
  const offset = text.match(/大后天|后天|明天|明早|明晚|明日|今天|今晚|今日/)
  if (offset) return addDaysISO(today, offset[0] === '大后天' ? 3 : offset[0] === '后天' ? 2 : offset[0][0] === '明' ? 1 : 0)
  const week = text.match(/(下下|下|本|这)?(?:个)?(?:周|星期|礼拜)([一二三四五六日天])?/)
  if (week && (week[1] === '下' || week[1] === '下下' || week[2])) {
    const weekday = new Date(`${today}T00:00Z`).getUTCDay() || 7
    const target = '一二三四五六日'.indexOf(week[2] === '天' ? '日' : week[2] || '一') + 1
    return addDaysISO(today, target - weekday + (week[1] === '下下' ? 14 : week[1] === '下' || (!week[1] && target < weekday) ? 7 : 0))
  }
  return selected || today
}

export function sourceSummary(task: Task, zone: string) {
  const d = localDueOf(task.due, zone)
  return [task.title, d?.date, d?.time, task.recurrence, task.estimate_minutes ? `${task.estimate_minutes} 分钟` : ''].filter(Boolean).join(' · ')
}

export function reminderChange(text: string, drafts: readonly CaptureTask[], lead: number | null) {
  if (!drafts.length || !drafts.every(t => t.due.includes('T'))) return
  const m = text.trim().match(/^(?:请|帮我)?(?:只)?(?:把)?(?:所有|全部|这些|每个|每节|每一节)?(?:的)?(?:课程|课|任务|事项|日程)?(?:的)?(?:提醒时间|提醒|通知|闹钟)?(?:统一|都|只)?(?:改成|改为|设成|设为|调整为|设置为)?(?:提前\s*(\d{1,4}|半|一|二|两|五|十|十五|二十|三十)\s*(分钟|分|小时|天)|准时|取消提醒|不要提醒|关闭提醒|默认时间)(?:提醒我|提醒|通知|叫我|响铃)?[。！!]?$/)
  if (!m) return
  const n = m[1] ? (Number.isFinite(Number(m[1])) ? Number(m[1]) : ({ 半: 0.5, 一: 1, 二: 2, 两: 2, 五: 5, 十: 10, 十五: 15, 二十: 20, 三十: 30 } as Record<string, number>)[m[1]] || 0) * (m[2] === '小时' ? 60 : m[2] === '天' ? 1440 : 1) : m[0].includes('准时') ? 0 : m[0].includes('默认时间') ? lead : null
  if (n !== null && (!Number.isInteger(n) || n > 40320)) return
  return drafts.map(t => ({ ...t, reminderAt: undefined, reminderMinutes: n, urgent: n !== null && t.urgent }))
}

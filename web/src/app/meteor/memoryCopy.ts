import type { LearningSuggestion } from '../../lib/meteorLearning'
import type { MemoryRule } from '../../lib/meteorMemory'

export const memoryTitle = '日程记忆'

export const kinds = {
  duration: '预计时长', reminder: '提前提醒', hours: '工作时段',
  break: '休息时段', buffer: '通勤缓冲', prefer: '偏好时段',
}
export const periods = { morning: '上午', afternoon: '下午', evening: '晚上' }
export const weekdays = ['一', '二', '三', '四', '五', '六', '日']
export const status = { active: '生效中', paused: '已暂停', expired: '已过期', future: '尚未生效', blocked: '不再建议' }
export const source = { manual: '手动设置', learned: '学习后确认', blocked: '不再建议' }
export const allowed = '可供 AI 参考'
export const local = '仅本机使用'
export const sync = '仅随个人账号同步，不与协作者共享。'
export const offline = '当前离线。改动先保存在本机，联网后同步。'
export const encrypted = '账号已加密，日程记忆不会发送给 AI。'
export const unavailable = '账号加密设置正在更新，请完成更新后再管理日程记忆。'
export const upgrade = '当前版本无法读取账号的加密设置，请先更新应用。'
export const locked = '请先解锁加密账号，再管理日程记忆。'
export const shareDisabled = '本机已关闭「允许 AI 参考相关日程」，不会向 AI 发送记忆。'
export const privacy = '默认只在设备上使用。综合规划每次最多向 AI 发送 3 条你允许分享的相关偏好。'
export const learn = '在本机主动学习'
export const learnHint = '根据你手动调整的时长和提醒提出建议，确认后才记住。关闭会清除本机的学习记录。'
export const learnUnavailable = '加密保护期间暂停学习，你仍可手动添加偏好。'
export const learnOff = '已停止学习。已确认的偏好仍然有效。'
export const confirmed = '已确认的偏好'
export const empty = '还没有偏好。可以先记下工作时间，或为常做的事情设定时长。'
export const restore = '恢复建议'
export const exportFile = '导出 agent.md'
export const exportNote = '此文件是已确认偏好的明文副本，请妥善保管。'
export const add = '添加偏好'
export const edit = '编辑偏好'
export const save = '保存偏好'
export const cancel = '取消'
export const done = '完成'
export const pause = '暂停使用'
export const resume = '恢复使用'
export const remove = '删除偏好'
export const deleted = '已删除偏好，已有日程不变。'
export const restored = '已允许再次建议。'
export const undo = '撤销'
export const failed = '暂时无法保存，请检查设备存储并重试。'
export const failedExport = '未能导出文件，请重试。'
export const kind = '要记住什么'
export const keyword = '事项关键词（选填）'
export const example = '如「备课」，留空适用于所有事项'
export const minutes = { duration: '预计时长（分钟）', reminder: '提前多少分钟提醒', buffer: '额外预留（分钟）' }
export const start = '开始时间'
export const end = '结束时间'
export const period = '优先安排在'
export const invalidKeyword = '请使用简短的事项名称，去掉尖括号或换行。'
export const privateKeyword = '自定义关键词仅在设备上使用。可分享的类别有备课、会议、上课、运动、自习、阅读、复习和写作。'
export const invalidTimes = '结束时间应晚于开始时间。'
export const invalidDates = '截止日期不能早于生效日期。'
export const invalidMinutes = (min: number, max: number) => `请输入 ${min} 至 ${max} 之间的整数。`
export const applies = '适用星期'
export const daily = '每天'
export const workdays = '周一至周五'
export const week = (day: string) => '周' + day
export const from = '生效日期（选填）'
export const until = '截止日期（选填）'
export const share = '允许综合规划时发给 AI'
export const shareHint = '关闭时仍随账号同步，只在各设备本地使用。'
export const rangeLabel = (rule: MemoryRule) => {
  const days = [...(rule.weekdays ?? [])].sort()
  const weekText = !days.length || days.length === 7 ? daily : days.join('') === '12345' ? workdays : week(days.map(day => weekdays[day - 1]).join('、'))
  if (rule.from && rule.until) return weekText + ' · ' + rule.from + ' 至 ' + rule.until
  if (rule.from) return weekText + ' · ' + rule.from + ' 起'
  if (rule.until) return weekText + ' · 至 ' + rule.until
  return weekText + ' · 长期'
}
export const remember = '记住'
export const once = '仅这次'
export const block = '不再建议'
export const accepted = '已记住，默认只在设备上使用。可在「我的」里修改。'
export const blocked = '已停止此类建议，可在日程记忆中恢复。'
export const proposal = (s: LearningSuggestion) => {
  const action = s.kind === 'duration' ? `预留约 ${s.minutes} 分钟` : s.minutes === 0 ? '准时提醒' : `提前 ${s.minutes} 分钟提醒`
  return `最近 ${s.total} 次${s.activity}，你有 ${s.matches} 次选择${action}。以后也这样安排吗？`
}

export const planning = {
  omit: '这次不用', restore: '恢复使用', skipped: '本次不使用日程记忆', private: '日程记忆仅在设备上核对',
  model: '可提供给 AI · ', local: '本机参考 · ', fill: '填入偏好',
  reminder: (n: number) => n ? ' · 提前 ' + n + ' 分钟提醒' : ' · 准时提醒',
  buffer: (n: number) => '日程记忆 · 通勤额外预留 ' + n + ' 分钟',
}

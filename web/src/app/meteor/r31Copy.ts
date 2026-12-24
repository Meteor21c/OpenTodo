// Pure Chinese copy for R31: multimodal image capture, repeating timetables
// (odd/even weeks, batch week spans, relative recurring reminders), calendar
// occurrence projections, and Calendar Agent batch recurrence/reminder editing.

export const r31Copy = {
  // Image upload & vision errors
  attachPhotoBtn: '上传课表或日程图片',
  attachPhotoHint: '日程不保存原图；本次识别会将图片发送给你选用的模型（最多 4 张）',
  excludedPhotoHint: (included: number) => included
    ? `仅发送新加的 ${included} 张图片，之前的图片仍保留在本机。`
    : '已选只按文字录入，图片留在本机。如需识别，请重新添加。',
  removePhotoAria: (idx: number) => `移除第 ${idx + 1} 张图片`,
  photoCountLabel: (n: number) => `已添加 ${n} 张图片`,
  photoPreparing: '正在处理图片…',
  photoNeedAI: '已附加图片，请先开启「AI 整理」并连接支持识图的流星 API 模型。',
  imagesUnsupportedTitle: '当前所选模型不支持图片识别',
  imagesUnsupportedBody: '已为你暂存文字和图片（仅内存保留）。更换支持识图的模型后返回，可手动重新发送，或移除图片改为文字录入。',
  switchModelBtn: '去更换模型',
  dismissUnsupportedBtn: '移除图片',

  // Recurrence editor (Chinese)
  repeatHeading: '重复周期',
  repeatFreqAria: '重复频率',
  repeatFreqOptions: {
    none: '不重复',
    daily: '每天',
    weekday: '每个工作日（周一至周五）',
    weekly: '每周',
    biweekly: '每两周（隔周 / 单双周）',
    monthly: '每月',
    yearly: '每年',
  },
  repeatWeekdaysLabel: '重复星期',
  repeatEndLabel: '结束方式',
  repeatEndForever: '一直重复',
  repeatEndUntil: '截至日期',
  repeatEndCount: '重复次数',
  repeatEndDateAria: '重复截止日期',
  repeatEndCountAria: '重复总次数',
  repeatTimesUnit: '次',
  repeatCustomPrefix: '自定义：',
  parityBadge: {
    odd: '单周',
    even: '双周',
    all: '每周',
  },

  // Relative reminder for repeating tasks
  relativeLeadAria: '重复事项提醒提前量',
  relativeLeadPresets: [
    { value: 0, label: '准时提醒' },
    { value: 5, label: '提前 5 分钟' },
    { value: 10, label: '提前 10 分钟' },
    { value: 15, label: '提前 15 分钟' },
    { value: 30, label: '提前 30 分钟' },
    { value: 60, label: '提前 1 小时' },
    { value: 1440, label: '提前 1 天' },
  ] as const,
  relativeReminderHint: '重复事项使用相对提醒：每次到来前自动响铃/通知，不会只响一次。',
  relativeLeadShort: (min: number) =>
    min === 0 ? '准时' : min === 1440 ? '提前 1 天' : min % 60 === 0 ? `提前 ${min / 60} 小时` : `提前 ${min} 分钟`,

  // Batch timetable/recurrence toolbar on review cards
  batchTitle: '批量设置周期与提醒',
  batchSummary: (total: number, odd: number, even: number) => {
    const parts = [`共 ${total} 条周期日程（仅存 ${total} 条规则，不生成冗余项）`]
    if (odd > 0 || even > 0) parts.push(`含单周 ${odd} · 双周 ${even}`)
    return parts.join(' · ')
  },
  batchStartMondayLabel: '起始第 1 周（周一）',
  batchStartMondayAria: '起始第 1 周基准日期',
  batchSpanLabel: '启用周期',
  batchForeverBtn: '一直重复',
  batchWeeksPreset: (w: number) => `启用 ${w} 周`,
  batchCustomWeeksAria: '自定义启用周数',
  batchWeeksUnit: '周',
  batchUntilLabel: '统一截止日',
  batchUntilAria: '统一重复截止日期',
  batchReminderLabel: '批量提醒',
  batchRemOff: '不提醒',
  batchRemAtTime: '准时',
  batchRem10: '提前 10 分钟',
  batchRem15: '提前 15 分钟',
  batchRem30: '提前 30 分钟',
  batchRemNormal: '普通通知',
  batchRemUrgent: '紧急闹钟',
  batchConvertAllWeekly: '全部设为每周重复',

  // Projected recurring occurrences in Calendar & Today
  projectedTag: '周期',
  projectedChipTitle: (title: string) => `${title}（重复安排）`,

  // Calendar Agent batch recurrence & reminder workflow copy
  agentRecurrenceClear: '取消重复',
  agentRecurrenceSet: (desc: string) => `重复改为「${desc}」`,
  agentReminderClear: '关闭提醒',
  agentReminderSet: (min: number, urgent: boolean) =>
    `统一提醒：${min === 0 ? '准时' : min >= 60 && min % 60 === 0 ? `提前 ${min / 60} 小时` : `提前 ${min} 分钟`}（${urgent ? '紧急闹钟' : '普通通知'}）`,
  agentUnset: '未设置',
} as const

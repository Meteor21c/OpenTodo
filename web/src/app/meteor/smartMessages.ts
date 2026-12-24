// Lazy-loaded Chinese copy for Meteor deduplication, cascading reschedule
// preview and cross-day tracking so the main entry chunk stays lean.
export const shareCandidates = 'AI 整理时附带最多 5 条本地候选事项'
export const shareCandidatesHint = '仅在开启 AI 整理且非加密账号时，将本地筛出的最多 5 条未完成事项摘要（标题、日期、分类、简短备注，不含成员与内部 ID）附带给已配置模型，以更准确判断重复、更新或关联。加密账号与离线设备始终仅在本机处理。'
export const shareCandidatesEncrypted = '端到端加密账号始终仅在本机查重与整理，不会发送任何候选事项。'
export const supplementing = (title: string) => '正在补充 · ' + title
export const supplementAction = '补充事项'
export const relationLabels = {
  new: '新增',
  duplicate: '疑似重复',
  update: '更新原事项',
  related: '关联新增',
  conflict: '时间冲突',
  ambiguous: '待选择原事项',
} as const
export const actionUseUpdate = '更新原项'
export const actionCreateNew = '另建新事项'
export const actionCreateAnyway = '仍另建一条'
export const actionSkipDuplicate = '保留原项（跳过）'
export const actionSkip = '跳过'
export const actionRelatedNew = '关联并新增'
export const actionPlainNew = '普通新增'
export const actionKeepBoth = '保留两条'
export const actionChangeTime = '改时间'
export const noteAppend = '追加备注'
export const noteReplace = '覆盖备注'
export const ambiguousHint = '请选择要更新的已有事项：'
export const skippedHint = '此项已跳过，不会写入。'
export const saveCount = (n: number) => '确认保存 ' + n + ' 项'
export const saveReadyCount = (n: number) => '先保存已确认的 ' + n + ' 项'
export const choosePending = '请先确认待选事项'
export const keepOriginalsClose = '保留原项并关闭'
export const keptOriginalsToast = '已保留原事项，未重复创建'
export const partialRemainingHint = (n: number) => '已保存确认项，还剩 ' + n + ' 项待选择。'
export const targetChangedError = '目标事项已被修改、完成或权限变化，请返回原文重新整理后再保存。'
export const destinationChangedError = '工作区、项目权限或成员有变化，请重新选择项目和负责人。'
export const saveFailedError = '保存失败，预览已保留。请检查设备存储后再试。'
export const noTaskFoundError = '还没找到事项，请补充要做的事。'
export const parseFailedError = '整理失败，原文已保留。请重试或选择本地整理。'
export const confirmDialogTitle = (n: number) => '确认 ' + n + ' 条事项'
export const removeDraftAria = (n: number) => '移除第 ' + n + ' 条事项'
export const selfAssignee = '自己'
export const sharedPrefix = '共享 · '
export const unavailableProject = '项目不可用'
export const memberChanged = '成员已变更'
export const defaultWorkspace = '默认工作区'
export const keepDraft = '保留'
export const alarmShort = '闹钟'
export const notifyShort = '通知'
export const leadOneDay = '提前 1 天'
export const leadMinutesOption = (n: number) => '提前 ' + n + ' 分钟'
export const deadlineSuffix = '截止'
export const hintKeys = '　↵ 整理　⇧ ↵ 换行'
export const rememberCategory = (cat: string) => '记住此类归为「' + cat + '」'
export const categoryRemembered = (keyword: string, cat: string) => '已记住「' + keyword + '」归为「' + cat + '」'
export const waitingForLabel = '等待前置（选填）'
export const waitingForPlaceholder = '例如：导师确认、财务盖章'
export const fixedDateLabel = '固定截止时间（联动改期时不自动移动）'
export const waitingTag = (text: string) => '等待：' + text
export const fixedTag = '固定截止'

// Phase 2: Relative-date links & cascading reschedule preview.
export const rescheduleAction = '联动改期'
export const rescheduleTitle = '联动改期预览'
export const rescheduleTargetDate = '调整到新日期'
export const rescheduleApply = (n: number) => n > 1 ? '确认联动调整 ' + n + ' 项' : '确认调整日期'
export const rescheduleApplying = '正在调整…'
export const rescheduleNoMove = '请选择不同的新日期'
export const rescheduleIncluded = '同步调整'
export const rescheduleExcluded = '不跟随移动'
export const rescheduleFixedTag = '固定截止 · 不移动'
export const rescheduleWaitingConfirm = '已确认 / 解除等待'
export const rescheduleWeekendAsk = (dateLabel: string, dayName: string) => dateLabel + '是周' + dayName + '，要提前到周五吗？'
export const rescheduleShiftFriday = '改到周五'
export const rescheduleKeepWeekend = (dayName: string) => '保留周' + dayName
export const rescheduleSkippedDone = '已完成 · 保持不变'
export const rescheduleSkippedReadonly = '只读事项 · 保持不变'
export const rescheduleSkippedSeries = '周期系列 · 保持不变'
export const reschedulePreviewHeading = '关联事项联动预览'
export const rescheduleQuickPlus = (days: number) => '推迟 ' + days + ' 天'
export const rescheduleSummary = (moveCount: number, lockedCount: number, waitingCount: number) => {
  const parts = ['将调整 ' + moveCount + ' 项']
  if (lockedCount > 0) parts.push(lockedCount + ' 项固定不变')
  if (waitingCount > 0) parts.push(waitingCount + ' 项等待确认')
  return parts.join('，')
}

// Phase 3: Proactive cross-day tracking & synced scheduling preferences.
export const trackingTitle = '跨日追踪'
export const trackingPrefs = '安排偏好'
export const trackingPrefsTitle = '安排偏好与分类习惯'
export const trackingEmptyRules = '还没有自定义分类规则。在预览中修改分类时可一键记住，也可在下方手动添加。'
export const trackingClearWaiting = '已收到回复'
export const trackingFollowUp = '提醒跟进'
export const trackingBreakDown = '拆成下一步'
export const trackingMarkWaiting = '标记等待他人'
export const trackingDefaultWaiting = '等待他人回复'
export const trackingKeepWaiting = '继续等待'
export const trackingSnoozed = '已暂时静默，状态变化或到期后会自动重新提醒'
export const trackingKinds = {
  unblocked: '已解除等待',
  deadline_risk: '临近截止',
  waiting: '等待中',
  repeated_deferral: '多次延期',
} as const
export const prefsWeekendLabel = '相对日期落到周末时'
export const prefsWeekendOptions = {
  ask: '每次在预览里询问',
  prev: '默认提前到周五',
  keep: '默认保留在周末',
} as const
export const prefsDeferThreshold = '多次延期提醒阈值'
export const prefsDeferUnit = (n: number) => '延期 ' + n + ' 次后提醒'
export const prefsLeadDays = '临近截止提前提醒天数'
export const prefsLeadUnit = (n: number) => '提前 ' + n + ' 天'
export const prefsRulesHeading = '已记住的分类规则'
export const prefsRuleKeyword = '关键词'
export const prefsRuleCategory = '分类名称'
export const prefsRuleKeywordPlaceholder = '例如：组会、报销'
export const prefsRuleCategoryPlaceholder = '例如：科研、财务'
export const prefsRuleAdd = '添加规则'
export const prefsRuleRemove = (k: string) => '删除规则 ' + k
export const prefsMutedHeading = '当前暂缓的追踪提醒'
export const prefsUnmute = '恢复提醒'
export const prefsMutedUntil = (d: string) => '暂缓至 ' + d
export const prefsReset = '恢复默认设置'
export const prefsSaved = '已保存安排偏好'
export const prefsSyncHint = '安排偏好与分类规则会随账号同步（端到端加密账号自动加密），随时可修改或删除。'
export const prefsCandidatesSection = '智能录入候选查重'
export const close = '关闭'

// Multi-round refinement & duplicate batch controls.
export const reviewSourceLabel = '录入原文'
export const attachedPhotosCount = (n: number) => `附带 ${n} 张图片`
export const attachedPhotoAlt = (idx: number) => `附带图片 ${idx}`
export const refineInputAria = '补充说明或修改要求'
export const refinePlaceholder = '结果不满意？继续告诉 AI 怎么修改…'
export const refineReplyPlaceholder = '补充回答，或继续告诉 AI 怎么修改…'
export const refineLimitHint = (max: number) => `已达最多 ${max} 轮，可直接确认或编辑单条`
export const refineSendAria = '发送修改指令'
export const refineStopAria = '停止本轮调整'
export const refiningStatus = (round: number) => `正在生成第 ${round} 轮结果…`
export const roundsTablistAria = '多轮识别结果切换'
export const roundLabel = (round: number) => `第 ${round} 轮`
export const roundAdoptedBadge = '当前采用'
export const roundPickBtn = (round: number) => `采用第 ${round} 轮`
export const adoptAndSaveCount = (round: number, n: number) => `采用第 ${round} 轮并保存 ${n} 项`
export const adoptConfirmTitle = (round: number) => `采用第 ${round} 轮结果`
export const adoptConfirmBody = (round: number, n: number) => `将按第 ${round} 轮识别结果保存 ${n} 项日程，保存后仍支持撤销。`
export const adoptConfirmPrimary = (round: number) => `确认采用第 ${round} 轮`
export const adoptToastPrefix = (round: number, label: string) => `已采用第 ${round} 轮结果 · ${label}`
export const dupBatchAria = '疑似重复事项批量处理'
export const dupBatchSummary = (n: number) => `发现 ${n} 条疑似重复（默认新建）`
export const dupBatchAllCreate = '全部仍新建'
export const dupBatchAllSkip = '全部跳过'
export const dupBatchAllUpdate = '全部更新原项'

// Background detached AI job & cross-page floating status pill.
export const bgJobAria = '后台 AI 整理进度'
export const bgCaptureRunning = (sec: number) => `AI 正在后台整理日程（${sec} 秒）…`
export const bgCaptureRefineRunning = (round: number, sec: number) => `AI 正在后台生成第 ${round} 轮（${sec} 秒）…`
export const bgCaptureReconnecting = '网络波动，正在自动恢复整理结果…'
export const bgCaptureReady = (count: number) => `AI 整理完成（${count} 项）`
export const bgCaptureRefineReady = (round: number, count: number) => `第 ${round} 轮已就绪（${count} 项）`
export const bgCaptureError = 'AI 整理未完成'
export const bgCaptureViewBtn = '查看确认'
export const bgCaptureStopBtn = '停止'
export const bgCaptureDismissAria = '关闭提示'
export const bgAgentRunning = (sec: number) => `日历助手正在后台处理（${sec} 秒）…`
export const bgAgentReconnecting = '网络波动，正在自动恢复日历助手结果…'
export const bgAgentReady = '日历助手已就绪'
export const bgAgentViewBtn = '回日历查看'
export const inlineReconnectingHint = '网络波动，正在自动恢复后台整理结果…'

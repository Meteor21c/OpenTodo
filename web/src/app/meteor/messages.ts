// The Meteor distribution's Chinese capture and agenda share this vocabulary.
// Keep full phrases with their interpolations together, including accessible names.
export const preferences = '本机录入偏好'
export const autoLabel = '自动分类为标签'
export const defaultReminder = '有具体时间时，默认提醒'
export const noReminder = '不提醒'
export const atTime = '到点提醒'
export const defaultAlarm = '将默认提醒设为闹钟'
export const zoneName = (zone = 'Asia/Shanghai') => '（' + (zone === 'Asia/Shanghai' ? '北京时间' : zone) + '）'
export const allDayLocal = '（本地时间，按 09:00 计算）'
export const pastReminder = '提醒时间已过，请核对。'
export const taskName = '事项名称'
export const date = '日期'
export const time = '时间'
export const reminder = '提醒'
export const notify = '普通通知'
export const alarm = '紧急闹钟'
export const minutes = '提前分钟数'
export const zeroHint = '0 表示到点'
export const category = '分类标签'
export const uncategorized = '无分类'
export const note = '备注'
export const optional = '选填'
export const capture = '智能录入'
export const prompt = '想记录什么？'
export const example = '试用示例'
export const local = '本地整理'
export const parsing = '正在整理…'
export const ai = 'AI 整理'
export const aiComplete = 'AI 已整理'
export const localComplete = '已在本机整理'
export const reviewHint = '请核对时间与分类。'
export const alarmHint = 'iPhone 闹钟需 iOS 26 及以上、授权并提前打开 App 同步。电脑客户端运行时会弹出紧急提醒。网页仅发普通通知。'
export const backToInput = '返回原文'
export const adding = '正在添加…'
export const confirm = '确认添加'
export const untitled = '未命名事项'
export const applyEdits = '完成修改'
export const editInput = '编辑原文'
export const tapToEdit = '点按可修改'
export const timezoneHint = (zone?: string) => '时区' + zoneName(zone) + '，全天提醒按本地 09:00 计算。'
export const editTask = '编辑事项'
export const previousMonth = '上个月'
export const nextMonth = '下个月'
export const previousWeek = '上一周'
export const nextWeek = '下一周'
export const overdue = '已逾期'
export const profile = '我的'
export const brand = '流星日程'
export const accent = '强调色'
export const sky = '雪山背景'
export const loading = '正在读取…'
export const completed = '已完成'
export const loadingAgenda = '正在读取日程…'
export const noCompleted = '暂无已完成事项'
export const allDone = '安排都完成了'
export const emptyDay = '这一天还没有安排'
export const add = '添加日程'
export const showMore = '显示更多'
export const newEntry = '一句话安排日程…'
export const navigation = '日程导航'
export const todayBrief = '今日简报'
export const briefHint = '点「生成 AI 简报」后，助手会读取日程并交给已配置的模型整理。'
export const miniCalendar = '迷你日历'
export const miniPrevious = '迷你日历上个月'
export const miniNext = '迷你日历下个月'
export const expand = '展开侧栏'
export const collapse = '收起侧栏'
export const searchTasks = '搜索事项'
export const findContent = '搜索事项、项目、分类或笔记'
export const findCommand = '查找命令或设置'
export const searchScope = '搜索范围'
export const scopes = { all: '全部', task: '事项', project: '项目', label: '分类', commands: '命令' }
export const searchGroups = { task: '事项', project: '项目', label: '分类', view: '自定义视图', note: '笔记', settings: '设置', filter: '筛选', command: '命令' }
export const clearSearch = '清空搜索'
export const clearQuery = '清空'
export const recentSearch = '最近打开'
export const emptySearch = '输入关键词，查找你的日程'
export const noResults = '没有找到匹配的内容'
export const searchInAll = '在全部内容中搜索'
export const resultKeys = { choose: '选择', open: '打开', run: '执行', close: '关闭', back: '返回搜索' }
export const archived = '已归档'
export const noScopeItems = { task: '暂无待办事项', project: '暂无项目', label: '暂无分类' }
export const labels = '我的分类'
export const day = '今天'
export const month = '日历'
export const list = '清单'
export const search = '搜索'
export const cancel = '取消'
export const noTime = '未安排日期'
export const startAI = '生成 AI 简报'

export const reviewCount = (n: number) => '识别到 ' + n + ' 项安排'
export const addCount = (n: number) => '确认添加 ' + n + ' 项'
export const showCount = (n: number) => '返回时间轴查看全部 ' + n + ' 项'
export const leadTime = (n: number) => n ? '提前 ' + n + ' 分钟' : atTime
export const deadline = '截止日期（选填）'
export const lateSchedule = '安排时间晚于截止日期，请核对。'
export const project = '所属项目'
export const personalProject = '个人 · 无项目'
export const chooseAgain = '请重新选择项目'
export const assignee = '负责人'
export const unclaimed = '待认领'
export const shareHint = '保存后，共享项目成员可以看到这条事项及备注。'
export const lateDate = '安排晚于截止日期'
export const clearContext = '清除录入位置和日期'
export const placeEntry = '选择项目、负责人或分类'
export const batchHint = '选择会应用到这次输入的所有事项，确认时可逐条修改。也可以输入 @ 选项目或成员，输入 # 选分类。'
export const captureOptions = '录入选项'
export const stopParse = '取消整理'
export const preview = '整理并预览'
export const chooseMethod = '选择整理方式'
export const saveAfter = '确认后保存'
export const askAI = '用 AI 整理日程？'
export const askDiscard = '放弃这份草稿？'
export const useLocal = '使用本地'
export const connectAI = '开启 AI 并整理'
export const enableAI = '开启 AI 整理'
export const retryAccess = '连接检查失败，重试'
export const discard = '放弃草稿'
export const discardHint = '这次输入和未保存的修改会一起清除。'
export const consentHint = '仅在你点发送或按回车时整理。此设备将记住选择，随时可以在输入框下方修改。'
export const useAI = '提交时用 AI 整理'
export const onceLocal = '仅本次在本地整理'
export const manualAdd = '手动添加事项'
export const fillExample = '填入示例'
export const confirmPlan = '确认安排'
export const assign = '可分派'
export const visibleHint = '共享事项及备注对项目成员可见。这里设置的提醒只会通知你。'
export const planToday = '排入今天'
export const openMenu = '打开侧栏'
export const todayAgenda = '今日安排'
export const emptyToday = '今天还没有安排'
export const emptySubset = '当前显示的工作区中还没有这类事项。'
export const seeUpcoming = '查看近期'
export const toolbox = '更多工具'
export const assistant = '打开 AI 助手'
export const claim = '我来做'
export const sharedProjects = '共享项目'
export const myProjects = '我的项目'
export const invite = '邀请协作'
export const newProject = '新建项目'
export const loadingProjects = '正在读取项目…'
export const noShared = '还没有共享项目'
export const organize = '先把相关的事项放在一起'
export const pickProject = '选择项目，邀请成员'
export const createFirst = '创建第一个项目'
export const manageProjects = '管理全部项目'
export const tags = '分类标签'
export const manageTags = '管理标签'
export const addTag = '添加标签'
export const moreLists = '更多清单'
export const chooseShared = '选择要共享的项目'
export const createAndInvite = '新建项目并邀请'
export const projectName = '项目名称'
export const pendingCount = (count: number) => count + ' 条事项待确认'
export const inboxCount = (count: number) => '收件箱有 ' + count + ' 项待整理'
export const memberCount = (count: number) => count + ' 位成员'

export const smartStatus = '智能录入'
export const entryHint = '输入框下方可开关 AI 整理。点「＋」调整分类和默认提醒，或仅本次在本地整理。'
export const notificationStatus = '通知与提醒'
export const unread = '有未读消息'
export const messages = '消息与邀请'
export const loginLine = '把想做的事，安排到合适的时间。'
export const collab = '协作'

// The same titles and destinations are used in Settings and in Commands.
export const appearanceTitle = '外观'
export const displayPage = '显示与反馈'
export const listsPage = '清单与详情'
export const appearanceSummary = '颜色、背景、文字大小和清单显示'
export const listSummary = '适用于项目、分类和其他事项列表。单独设置过的列表会保留自己的显示方式。'
export const detailGroup = '打开事项'
export const displayGroup = '显示'
export const feedbackGroup = '操作反馈'
export const deviceGroup = '仅此设备'
export const listGroup = '清单显示'
export const modeNames = { auto: '跟随系统', light: '浅色', dark: '深色' }
export const accentNames = ['蓝色', '紫色', '绿色', '橙色']
export const customColor = '自定义颜色'
export const textSizeNames = { default: '默认', large: '大', larger: '更大', largest: '最大' }
export const densityNames = { comfortable: '舒适', compact: '紧凑' }
export const taskRowNames = { line: '单行', detailed: '详细' }
export const circleNames = { filled: '实心', outline: '空心' }
export const detailNames = { page: '独立页面', panel: '侧边面板', dialog: '对话框' }
export const clickNames = { select: '先选中，再编辑标题', open: '打开详情' }
export const defaultClick = (name: string) => '默认（' + name + '）'
export const appearanceRows = {
  mode: ['显示模式', '', '主题 浅色 深色 夜间 跟随系统 light dark system theme'],
  theme: [accent, '', '颜色 配色 自定义 蓝色 紫色 绿色 橙色 accent color colour'],
  sky: [sky, deviceGroup, '壁纸 首页 背景 wallpaper background'],
  textSize: ['文字大小', deviceGroup, '字号 字体 放大 text size font'],
  zoom: ['双指缩放', deviceGroup, '手势 缩放 pinch zoom'],
  completionSound: ['完成事项时播放提示音', '', '声音 音效 完成任务 sound'],
  haptics: ['触感反馈', '', '振动 震动 haptic feedback'],
  density: ['列表间距', '', '紧凑 舒适 密度 行距 density compact'],
  rows: ['事项信息', '详细模式会显示父事项、日期和标签。', '任务行 单行 详细 task rows'],
  priorityCircles: ['优先级圆圈', '用于 P1 和 P2 事项。', '实心 空心 priority circles'],
  titles: ['显示完整标题', '长标题在列表和看板中自动换行。', '任务标题 换行 省略 title wrap'],
  deadlineDates: ['用日期显示截止时间', '用具体日期替换倒计时。', '截止日期 倒计时 deadline dates'],
  open: ['详情打开方式', '', '任务详情 侧边面板 对话框 页面 task details panel dialog'],
  click: ['单击列表中的事项', '', '鼠标 点击 选中 编辑标题 row click'],
} as const

export const desktopNotifications = {
  permission: '系统未确认通知权限，请在电脑的通知设置中允许流星日程。',
  detail: '提醒跟随这台电脑的设置。',
  label: '桌面提醒',
  behavior: '关闭主窗口后仍会提醒。紧急事项会弹出置顶窗口，可稍后提醒。完全退出后不会同步改期。',
  allow: '请在系统通知设置中允许流星日程。',
  settings: '桌面偏好设置',
} as const

export const accountModes = { login: '登录', register: '注册' }
export const signInSecurity = '管理密码、两步验证和已登录设备。'
export const accountModeLabel = '日程账号'
export const emailSignup = {
  email: '邮箱', password: '设置密码', passwordHint: '至少 10 个字符',
  repeat: '确认密码', repeatHint: '请再次输入密码', mismatch: '两次输入的密码不一致，请重新核对。',
  showPassword: '显示密码', hidePassword: '隐藏密码', showRepeat: '显示确认密码', hideRepeat: '隐藏确认密码',
  request: '获取验证码', sending: '正在发送…', code: '邮箱验证码',
  sent: '验证邮件已发送至', hint: '请在 10 分钟内输入邮件中的 6 位验证码。已注册过的邮箱请直接登录。',
  resend: '重新发送', edit: '修改邮箱', confirm: '验证并登录', confirming: '正在验证…',
  countdown: (seconds: number) => `${seconds} 秒后重发`,
  invalid: '验证码有误或已过期，请检查最新邮件。',
  locked: '尝试次数过多，请重新获取验证码。',
  emailError: '请输入有效的邮箱地址。',
  passwordError: '请设置至少 10 个字符的密码，避免使用过长的密码。',
  tooMany: '发送次数已达上限，请稍后再试。',
  tooSoon: '请求过于频繁，请稍等一分钟再试。',
  unavailable: '暂时无法发送验证邮件，请稍后再试。',
  failed: '注册未完成，请稍后重试。',
  offline: '无法连接日程服务，请检查网络后重试。',
}

// Simplified Chinese copy for R23 reminder controls, mode guide, permission
// tutorials, device registry and collaborative urgent push (lazy-loaded only).
import type { MeteorDevicePlatform } from '../../lib/meteorPrefs'

export const modeLabels = {
  none: '不提醒',
  normal: '普通通知',
  urgent: '紧急闹钟',
} as const

export const scopeLabels = {
  device: '仅本客户端',
  sync: '同步可接收端',
} as const

export const scopeFullLabels = {
  device: '仅在本客户端提醒',
  sync: '同步所有可接收端',
} as const

export const collabLabels = {
  heading: '协作通知',
  normal: '普通通知（默认）',
  urgent: '紧急推送',
  normalHint: '协作者按各自普通提醒接收。切换为「紧急推送」将立即向项目协作者发出一次提醒邀请。',
  urgentHint: '已向项目协作者发出紧急推送（协作者打开应用后可自主选择设为紧急闹钟）。改回普通通知不会影响协作者已设提醒。',
  pushedToast: '已向项目协作者发送紧急推送',
  revertedToast: '已改回普通通知（不影响协作者已设提醒）',
} as const

export const inlineHints = {
  normalDevice: '仅在本客户端以应用通知提醒',
  normalSync: '应用通知 · 多端同步建议设置后打开一次其他端',
  urgentDeviceReady: '仅在本客户端以紧急闹钟提醒',
  urgentDeviceAutoOn: '仅在本客户端提醒 · 保存时将自动开启本机接收',
  urgentDeviceWeb: '网页端不支持系统级紧急闹钟，建议在手机或电脑客户端使用',
  urgentSyncTargets: (names: string) => `将同步至：${names}（建议设置后打开一次对应端以确保立刻同步）`,
  urgentSyncEmpty: '目前没有可接收紧急闹钟的设备，请检查对应端账号登录、版本更新与接收开关。',
  enableHere: '开启本机接收',
  openSettings: '去提醒设置',
  guideTrigger: '说明与权限',
  reminderModeAria: '提醒方式',
  reminderDateAria: '提醒日期',
  reminderTimeAria: '提醒时间',
  reminderScopeAria: '提醒范围',
} as const

export const guideCopy = {
  normalTitle: '普通通知模式说明',
  urgentTitle: '紧急闹钟模式说明',
  tutorialTitle: '本机提醒与后台权限开启教程',
  phoneHeading: '手机端',
  desktopHeading: '电脑端',
  normalPhone: '以应用通知形式提醒，需开启应用通知权限。',
  normalDesktop: '以桌面应用通知形式提醒，需保持客户端在后台运行（建议开启开机自启）。',
  urgentPhone: '调起系统闹钟或锁屏强响铃（iPhone 需 iOS 26 及以上并允许闹钟权限；安卓需允许精确闹钟与锁屏全屏通知）。',
  urgentDesktop: '弹出置顶提醒窗口并重复响铃，需保持桌面客户端在后台运行（建议开启开机自启）。',
  syncWarningNormal: '若希望其他客户端也同步收到提醒，建议设置后至少打开一次其他客户端以确保立刻同步。',
  syncWarningUrgent: '仅在已开启「在此设备接收紧急闹钟」的客户端生效；建议设置后至少打开一次目标客户端以确保立刻同步。',
  openDesktopPrefs: '打开桌面偏好设置（自启/测试）',
  openSystemNotif: '打开系统通知设置',
  openAndroidAlarms: '前往开启精确闹钟与全屏权限',
  viewTutorial: '查看自助开启教程',
  backToGuide: '返回模式说明',
  acknowledge: '我已知悉',
  neverAgain: '知悉且本机不再提示',
  close: '关闭',
  currentPlatformTag: '当前设备',
} as const

export interface TutorialStep {
  title: string
  detail: string
}

export const tutorialTabs: ReadonlyArray<{ id: MeteorDevicePlatform; label: string }> = [
  { id: 'mac', label: 'Mac 电脑' },
  { id: 'windows', label: 'Windows 电脑' },
  { id: 'ios', label: 'iPhone 手机' },
  { id: 'android', label: 'Android 手机' },
  { id: 'web', label: '网页浏览器' },
]

export const tutorialContent: Record<MeteorDevicePlatform, { intro: string; steps: TutorialStep[] }> = {
  mac: {
    intro: 'Mac 桌面客户端关闭主窗口后会自动驻留顶部菜单栏，请勿按 Command + Q 彻底退出。',
    steps: [
      { title: '1. 开启登录时后台启动', detail: '点击右上角菜单栏日历图标 → 桌面偏好设置 → 打开「登录电脑时在后台启动」，同时可开启「紧急提醒重复响铃」。' },
      { title: '2. 允许系统通知权限', detail: '打开「系统设置 → 通知 → 流星日程」，打开「允许通知」，横幅样式建议选「持续」或「横幅」并勾选声音。' },
      { title: '3. 在本机开启紧急闹钟接收', detail: '进入应用「设置 → 提醒与设备」，打开「在此设备接收紧急闹钟」，即可接收置顶弹窗与响铃。' },
    ],
  },
  windows: {
    intro: 'Windows 桌面客户端关闭主窗口后会缩到右下角托盘继续运行，彻底退出后将停止提醒。',
    steps: [
      { title: '1. 开启登录时后台启动', detail: '右键右下角托盘图标 → 桌面偏好设置 → 打开「登录电脑时在后台启动」，确保开机后自动在后台同步。' },
      { title: '2. 允许 Windows 系统通知', detail: '打开「系统设置 → 系统 → 通知」，在应用列表中找到「流星日程」并打开通知与声音权限。' },
      { title: '3. 在本机开启紧急闹钟接收', detail: '进入应用「设置 → 提醒与设备」，打开「在此设备接收紧急闹钟」，到点时将弹出置顶提醒并响铃。' },
    ],
  },
  ios: {
    intro: 'iPhone 端使用 App Store 官方 OpenTodo 连接本站；紧急闹钟需 iOS 26 及以上系统支持。',
    steps: [
      { title: '1. 允许应用通知', detail: '打开 iPhone「系统设置 → 通知 → OpenTodo」，打开「允许通知」，勾选锁定屏幕、通知中心、横幅与声音。' },
      { title: '2. 允许系统闹钟与后台刷新', detail: 'iOS 26 及以上在首次设置紧急闹钟时点击系统弹窗「允许」（或前往「设置 → App → OpenTodo」开启闹钟）；同时在「通用 → 后台 App 刷新」中保持开启。' },
      { title: '3. 开启本机接收并在变更后打开一次', detail: '在手机 App「设置 → 提醒与设备」中开启「在此设备接收紧急闹钟」。电脑端临时新增紧急提醒后，打开一次手机 App 即可立刻写入系统闹钟。' },
    ],
  },
  android: {
    intro: 'Android 端紧急模式会调起全屏强响铃闹钟；不同品牌手机请额外放行后台自启动。',
    steps: [
      { title: '1. 允许通知、精确闹钟与全屏通知', detail: '打开「系统设置 → 应用 → OpenTodo」，依次允许「通知」、「闹钟和提醒（精确闹钟）」以及 Android 14+ 的「全屏通知」。' },
      { title: '2. 放行后台自启与省电策略（国产机型必看）', detail: '小米/澎湃、华为/鸿蒙、OPPO/一加、vivo 等机型请在应用信息中打开「自启动 / 允许后台活动」，并将「省电策略」设为「无限制」，避免锁屏后系统清理进程。' },
      { title: '3. 开启本机接收', detail: '在手机 App「设置 → 提醒与设备」中打开「在此设备接收紧急闹钟」。如需电脑改动后零延迟同步，可在通知设置中按需接入 UnifiedPush。' },
    ],
  },
  web: {
    intro: '纯网页标签页受浏览器限制，仅支持普通通知且不支持系统级锁屏紧急闹钟。',
    steps: [
      { title: '1. 允许网站通知权限', detail: '点击浏览器地址栏左侧的锁形或设置图标，将「通知」权限切换为「允许」。' },
      { title: '2. 安装正式客户端获得紧急闹钟', detail: '如需在电脑或手机上接收强响铃/系统闹钟，请前往造物工坊安装 Mac/Windows 桌面客户端或手机官方 App。' },
    ],
  },
}

export const deviceSettingsCopy = {
  sectionTitle: '本机与多端紧急闹钟管理',
  sectionDesc: '每台客户端默认关闭紧急闹钟接收，避免多台手机或电脑同时响铃。普通通知不受此开关影响。',
  acceptLabel: '在此设备接收紧急闹钟',
  acceptDesc: '开启后，标记为「同步所有可接收端」的紧急闹钟会自动同步至本机响铃。',
  acceptWebDesc: '网页浏览器不支持系统级紧急闹钟，请在手机或桌面客户端上开启。',
  deviceNameLabel: '本机设备名称',
  deviceNamePlaceholder: '例如：主力 iPhone、办公室 Mac',
  saveName: '保存名称',
  savedNameToast: '已更新本机设备名称',
  enabledToast: '已开启本机紧急闹钟接收',
  disabledToast: '已关闭本机紧急闹钟接收',
  openTutorial: '查看权限与后台开启教程',
  openUrgentGuide: '紧急模式说明',
  openNormalGuide: '普通模式说明',
  registryTitle: '账号下已登记的客户端',
  registryEmpty: '暂未登记其他客户端。登录其他手机或电脑客户端后会自动出现在这里。',
  thisDeviceBadge: '当前设备',
  urgentOnBadge: '接收紧急闹钟',
  urgentOffBadge: '未开启紧急接收',
  removeDevice: '移除记录',
  versionPrefix: '版本 ',
} as const

export const syncHostCopy = {
  arrivedTitle: '已同步新的紧急提醒到本机闹钟',
  arrivedDesc: '以下紧急提醒来自你的其他客户端，已自动加入本机闹钟队列，无需重复确认。',
  gotIt: '知道了',
  manageSwitch: '管理接收开关',
  collabTitle: '收到协作紧急提醒推送',
  collabDesc: '你所在的共享项目协作者发起了以下紧急提醒，可自由勾选将部分或全部添加到你的个人紧急闹钟中。',
  allProjects: '全部项目',
  selectAll: '全选当前',
  clearAll: '取消全选',
  fromSender: (name: string) => `由 ${name} 推送`,
  undatedHint: '未设事项时间，默认 1 小时后（可点改）',
  enableHereOption: '同时开启本机「在此设备接收紧急闹钟」',
  addSelected: (n: number) => `添加（已选 ${n} 项）`,
  deferNext: '暂不添加，下次仍通知',
  ignoreForever: '上述事项不再提醒同步',
  addedToast: (n: number) => `已将 ${n} 项协作事项加入你的紧急闹钟`,
  alarmDateAria: (title: string) => `${title} 提醒日期`,
  alarmTimeAria: (title: string) => `${title} 提醒时间`,
} as const

export const healthCardCopy = {
  regionAria: '本机提醒与紧急闹钟状态',
  warnTitleBoth: '本机通知与紧急闹钟尚未开启',
  warnTitleUrgent: '本机尚未开启「紧急闹钟接收」',
  warnTitleNotif: '本机提醒通知尚未开启',
  warnTitleDenied: '系统通知权限已被关闭',
  warnTitleUnsupported: '当前浏览器不支持系统通知',
  warnTitleLocalOnly: '后台推送未就绪（仅应用打开时本地提醒）',
  readyTitleClient: '本机通知与紧急闹钟接收已开启',
  readyTitleWeb: '浏览器后台通知推送已开启',
  badgeNotifOn: '普通通知：已开启',
  badgeNotifLocalOnly: '通知权限已开 · 后台推送未就绪',
  badgeNotifOff: '普通通知：未开启',
  badgeNotifDenied: '普通通知：权限已关',
  badgeNotifUnsupported: '当前浏览器不支持系统通知',
  badgeUrgentOn: '紧急闹钟：已开启',
  badgeUrgentOff: '紧急闹钟：未开启',
  badgeUrgentWeb: '紧急闹钟：需手机/电脑端',
  riskBoth: '未开启影响：日常事项到点无法弹出通知，其他设备或协作同步来的紧急闹钟也不会在本机响铃。',
  riskUrgentOnly: '未开启影响：其他设备或协作项目同步来的「紧急闹钟」不会在此设备响铃（默认关闭以防多端同时响铃）。',
  riskNotifClient: '未开启影响：事项到点时，锁屏或后台将无法弹出普通提醒通知。',
  riskNotifDenied: '未开启影响：系统已拦截应用通知，到点提醒无法在锁屏或横幅弹出，请在系统设置中放行。',
  riskNotifUnsupported: '当前浏览器环境不提供系统通知接口，退出页面后无法收到提醒；建议添加到主屏幕或使用手机/电脑客户端。',
  riskNotifLocalOnly: '已获得系统通知权限，但浏览器后台推送订阅尚未就绪；目前仅保持页面打开时通过本地后备提醒，可点「重新启用后台推送」或使用客户端。',
  riskNotifWeb: '未开启影响：页面退到后台时无法弹出提醒通知（如需锁屏强闹钟请使用手机或桌面客户端）。',
  enableBothBtn: '一键全部开启',
  enableUrgentBtn: '开启紧急闹钟',
  enableNotifBtn: '开启普通通知',
  retryPushBtn: '重试后台推送',
  installGuideBtn: '查看安装/权限指引',
  fixPermissionBtn: '去开启系统权限',
  statusPermLabel: '系统通知权限',
  statusChannelLabel: '后台推送 / 本机排程',
  testLocalBtn: '测试本机提醒',
  testLocalSentToast: '已向本机发送测试通知，请确认是否弹出',
  testLocalUnsupportedToast: '当前浏览器不支持系统通知，请使用手机或电脑客户端',
  notifLocalOnlyToast: '已获得浏览器通知权限；后台推送暂不可用，已保留应用内本地后备提醒',
  quickManageBtn: '快捷设置',
  collapseManageBtn: '收起设置',
  switchUrgentLabel: '在此设备接收紧急闹钟',
  switchUrgentDesc: '接收本账号同步及协作推送的强闹钟提醒',
  switchNotifLabel: '本机普通提醒通知',
  switchNotifDesc: '日常事项到点时发送应用横幅与声音通知',
  desktopPrefsBtn: '桌面自启与响铃偏好',
  tutorialBtn: '权限开启教程',
  fullSettingsBtn: '全部提醒与设备管理',
  notifEnabledToast: '已开启本机提醒通知',
  notifDeniedToast: '系统通知权限未放行，请按教程在系统设置中开启',
  bothEnabledToast: '已开启本机通知与紧急闹钟接收',
} as const

export const offsetSyncCopy = {
  selectAria: '相对提前时间',
  onTimeSummary: '准时提醒',
  beforeSummary: (span: string) => `提前 ${span}`,
  afterSummary: (span: string) => `晚于日程 ${span}`,
  customOption: '自定义时长…',
  customWithValue: (summary: string) => `自定义（${summary}）`,
  customPrefix: '提前',
  customValueAria: '自定义提前时长',
  customUnitAria: '自定义时长单位',
  maxHint: '最多支持提前 365 天',
  unitLabels: {
    minute: '分钟',
    hour: '小时',
    day: '天',
  },
  presets: [
    { value: 0, label: '准时提醒' },
    { value: 10, label: '提前 10 分钟' },
    { value: 30, label: '提前 30 分钟' },
    { value: 60, label: '提前 1 小时' },
    { value: 300, label: '提前 5 小时' },
    { value: 1440, label: '提前 1 天' },
  ] as const,
} as const

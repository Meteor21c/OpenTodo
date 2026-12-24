export interface MeteorHelpSection {
  heading: string
  items: readonly string[]
}

export interface MeteorHelpTopic {
  slug: string
  title: string
  summary: string
  group: string
  sections: readonly MeteorHelpSection[]
  related?: readonly string[]
}

export const helpCopy = {
  pageTitle: '使用帮助',
  openFull: '在帮助中心打开',
  searchPlaceholder: '搜索使用帮助，如：智能录入、例行流程、提醒、快捷键…',
  searchLabel: '搜索使用帮助',
  noMatches: '没有找到相关内容，换个关键词试试。',
  commonTasks: '常用指南',
  allTopics: '功能说明',
  related: '相关主题',
  backToHelp: '使用帮助',
  versionLine: (v: string) => `流星日程 ${v} · 离线可用`,
  panelLabel: (title: string) => `使用帮助：${title}`,
} as const

export const METEOR_HELP_TOPICS: readonly MeteorHelpTopic[] = [
  {
    slug: 'today',
    title: '今天与跨日追踪',
    summary: '集中查看今天安排、逾期事项、未来七天概览和跨日追踪提醒。',
    group: '日常使用',
    sections: [
      {
        heading: '快速切换日期与年月',
        items: [
          '点击顶部日期可展开整月日历，点击「2026 年 12 月」标题可直接切换年份和月份，或一键回到今天。',
          '在电脑端左侧迷你日历中，同样可以点击年月标题快速跳到任意年份与月份。',
          '点击「今日简报」可查看本地统计；连接流星 API 后可按需生成 AI 简报。',
        ],
      },
      {
        heading: '跨日追踪与安排偏好',
        items: [
          '「跨日追踪」会自动汇总解除等待、临近截止、等待中和多次延期的事项，支持一键跟进、排入今天或稍后提醒。',
          '点击「安排偏好」可同步管理周末自动调整、临近截止预警天数和常用分类规则。',
        ],
      },
    ],
    related: ['capture', 'calendar', 'reminders'],
  },
  {
    slug: 'capture',
    title: '智能录入与 AI 整理',
    summary: '在底部一句话记下多个事项，自动识别时间、查重更新、撞期检测与联动改期。',
    group: '日常使用',
    sections: [
      {
        heading: '自然语言录入与确认',
        items: [
          '按快捷键 Q 或点击底部输入框即可输入自然语言，回车触发整理，Shift+回车换行。',
          '输入 @ 可指定共享项目或成员，输入 # 可指定个人分类；所有事项都会先生成预览卡片，确认后才保存。',
          '在输入框下方开启「AI 整理」，可用「自动」或选择「快速录入」「智能核对」「综合规划」。缺图时可补图、粘贴原文或选择已有日程。',
          '「综合规划」会按需参考已有地点，查询天气和通勤时间。地点不清楚时可以补充或跳过，查询失败仍可确认日程。',
        ],
      },
      {
        heading: '查重更新、关联与联动改期',
        items: [
          '识别到已有相似事项时，会提示疑似重复、更新旧项、关联新增或时间冲突，并展示改动前后对比与单步撤销。',
          '开启 AI 整理时，可在选项中控制是否附带最多 5 条脱敏本地候选；端到端加密账号与离线设备始终仅在本机处理。',
          '支持「前 2 个工作日」「等回复后」「固定截止不可顺延」等表达，改期主事项时会预览受影响的子事项并可单步撤销。',
        ],
      },
    ],
    related: ['today', 'ai', 'reminders'],
  },
  {
    slug: 'calendar',
    title: '日历与时间安排',
    summary: '在日、周、月及近期视图中安排时间块、拖动改期和查看外部订阅日历。',
    group: '日常使用',
    sections: [
      {
        heading: '多视图与快速跳转',
        items: [
          '支持日、周、月和近期安排视图；在月视图和日期选择器中点击年月标题可快速切换年份和月份。',
          '拖动事项即可直接调整日期或时间段，所有改期支持撤销。',
          '可在「设置 → 日历」中订阅或连接外部日历，与日程安排同屏展示。',
        ],
      },
    ],
    related: ['today', 'capture', 'lists'],
  },
  {
    slug: 'lists',
    title: '清单、收件箱、项目与分类',
    summary: '用收件箱临时收集，用项目组织推进，用个人分类和筛选视图快速定位。',
    group: '日常使用',
    sections: [
      {
        heading: '收件箱、项目与分类的区别',
        items: [
          '收件箱用于承接未归类或暂未定时间的临时事项，可随时一键整理到今天、指定日期或对应项目。',
          '项目决定事项属于哪项工作以及哪些协作成员可见，支持分组、看板、子任务和项目模板。',
          '分类标签始终属于个人私有，不会随共享项目泄露给其他成员。',
        ],
      },
      {
        heading: '模板与筛选视图',
        items: [
          '在项目入口可选择「从模板开始」，内置十套中文生活、学习与工作模板，按起始日期自动推算计划时间。',
          '在「筛选」和「自定义视图」中可组合条件并保存常用视图，方便高频查看。',
        ],
      },
    ],
    related: ['collaboration', 'routines', 'notes'],
  },
  {
    slug: 'collaboration',
    title: '团队协作与分派',
    summary: '共享项目、指派负责人、认领任务、评论提及与多工作区切换。',
    group: '协作与自动化',
    sections: [
      {
        heading: '协作视图与权限边界',
        items: [
          '「协作」集中展示分给我的、待跟进、待认领任务、共享项目和项目动态。',
          '共享项目按所有者、管理员、编辑者和查看者区分权限；只有明确放入共享项目的事项才对成员可见。',
          '在任务详情中可以指派负责人、发表评论和 @ 提及成员，接收人会在消息中心收到通知。',
        ],
      },
    ],
    related: ['lists', 'reminders'],
  },
  {
    slug: 'routines',
    title: '例行流程与起步模板',
    summary: '按时间、事件或手动触发自动执行多步操作，内置 12 套中文起步模板。',
    group: '协作与自动化',
    sections: [
      {
        heading: '从起步模板快速开始',
        items: [
          '在「例行流程 → 从起步模板开始」中可直接选用晚间顺延、晨间专注、周日逾期清理、完成日志、笔记转子任务等中文模板。',
          '点开模板后可先预览完整步骤并选择关联项目或标签，确认后进入编辑器继续按需微调。',
        ],
      },
      {
        heading: '触发方式与运行记录',
        items: [
          '支持按固定计划时间、任务完成、添加标签或手动触发运行，可在「运行记录」查看每次执行结果与撤销修改。',
          '定时顺延、会议纪要转任务和收件箱超量提醒均支持离线编辑并在同步后自动运行。',
        ],
      },
    ],
    related: ['lists', 'notes', 'today'],
  },
  {
    slug: 'notes',
    title: '笔记与随手记',
    summary: '记录独立笔记、每日笔记与会议纪要，支持双向链接并一键转为任务。',
    group: '扩展工具',
    sections: [
      {
        heading: '笔记模板与任务联动',
        items: [
          '内置每日、会议、一对一、旅行和每周回顾五套中文笔记模板，也支持自定义模板。',
          '选中笔记中的清单或段落即可直接转为任务或项目，并保留与原笔记的关联。',
        ],
      },
    ],
    related: ['routines', 'lists'],
  },
  {
    slug: 'focus',
    title: '专注、习惯、目标与回顾',
    summary: '通过今日专注、番茄计时、习惯打卡、长期目标与复盘统计保持稳定节奏。',
    group: '扩展工具',
    sections: [
      {
        heading: '按需启用扩展工具',
        items: [
          '点击左侧「更多工具」即可打开专注、习惯、目标、回顾、统计、地点和自动化页面。',
          '在「设置 → 功能与扩展」中可以自由开启或隐藏不需要的模块，隐藏不会删除已有数据。',
        ],
      },
    ],
    related: ['today', 'settings'],
  },
  {
    slug: 'reminders',
    title: '提醒、闹钟与多端同步',
    summary: '在整理界面直选绝对时间普通通知或紧急闹钟，按设备接收强闹钟，并支持协作紧急推送。',
    group: '同步与配置',
    sections: [
      {
        heading: '提醒方式与设备接收',
        items: [
          '在智能录入确认卡片和任务详情中可直接切换「不提醒 / 普通通知 / 紧急闹钟」，未设截止日期时手动开启默认填入当前时间 1 小时后，直接按绝对日期和时间生效。',
          '所有客户端默认关闭「在此设备接收紧急闹钟」，请前往「设置 → 提醒与设备」按需开启并自定义设备名称；设置提醒时可选择「仅本客户端」或「同步可接收端」。',
          '普通通知仅发应用通知；紧急闹钟在手机端调起系统闹钟或锁屏强响铃（iPhone 需 iOS 26 及以上并授权），在电脑端弹出置顶提醒并重复响铃（需保持后台运行）。建议设置后打开一次目标客户端以确保立刻同步。',
          '共享项目成员创建或编辑任务时可切换「普通通知（默认）/ 紧急推送」，改为紧急推送后将立即向其他协作者弹出一次批量选择确认框，由协作者自行勾选并调整闹钟时间。',
        ],
      },
    ],
    related: ['today', 'settings'],
  },
  {
    slug: 'ai',
    title: '清单 AI 与流星 API',
    summary: '一次浏览器授权绑定流星 API，在录入、简报和整理中安全使用自己的分组与模型。',
    group: '同步与配置',
    sections: [
      {
        heading: '授权、分组与隐私保护',
        items: [
          '前往「设置 → AI」点击连接流星 API，在系统浏览器完成授权并选择自己的计费分组与兼容模型即可启用。',
          '主动提交后才会调用模型。授权失效或网络中断时会保留原文，你可以重试、手动录入，或在信息完整时选择本机试算。',
          '端到端加密账号不会将任务内容上传给服务端模型，确保私密内容留在本地。',
        ],
      },
    ],
    related: ['capture', 'settings'],
  },
  {
    slug: 'settings',
    title: '设置、安全与数据管理',
    summary: '管理账号安全、端到端加密、外观主题、导入导出和外部集成。',
    group: '同步与配置',
    sections: [
      {
        heading: '常用设置项',
        items: [
          '账号与安全：修改密码、开启两步验证、管理登录设备和端到端加密。',
          '外观与体验：切换浅色/深色/跟随系统、强调色、雪山背景、列表密度与完成提示音。',
          '数据与同步：支持数据导入导出、回收站恢复以及从主站造物工坊或桌面偏好设置检查更新。',
        ],
      },
    ],
    related: ['ai', 'reminders', 'keyboard'],
  },
  {
    slug: 'keyboard',
    title: '常用快捷键',
    summary: '用键盘快速录入、搜索和切换日程视图。',
    group: '同步与配置',
    sections: [
      {
        heading: '高频快捷操作',
        items: [
          'Q：聚焦底部「一句话安排」输入框，随时记录新日程。',
          '⌘K / Ctrl+K 或 /：打开全局搜索与命令面板。',
          '桌面端全局快捷键可在「桌面偏好设置」中自定义，随时随地唤起快速录入或今日安排。',
        ],
      },
    ],
    related: ['capture', 'today'],
  },
]

const SCREEN_TO_TOPIC: Record<string, string> = {
  today: 'today',
  capture: 'capture',
  'quick-add': 'capture',
  calendar: 'calendar',
  upcoming: 'calendar',
  day: 'calendar',
  week: 'calendar',
  month: 'calendar',
  quarter: 'calendar',
  plan: 'calendar',
  inbox: 'lists',
  projects: 'lists',
  project: 'lists',
  labels: 'lists',
  filter: 'lists',
  views: 'lists',
  triage: 'lists',
  templates: 'lists',
  anytime: 'lists',
  someday: 'lists',
  completed: 'lists',
  trash: 'lists',
  'task-panel': 'lists',
  assigned: 'collaboration',
  waiting: 'collaboration',
  feed: 'collaboration',
  sharing: 'collaboration',
  routines: 'routines',
  rules: 'routines',
  automations: 'routines',
  notes: 'notes',
  focus: 'focus',
  habits: 'focus',
  goals: 'focus',
  review: 'focus',
  stats: 'focus',
  places: 'focus',
  reminders: 'reminders',
  notifications: 'reminders',
  offline: 'reminders',
  caldav: 'reminders',
  ai: 'ai',
  assistant: 'ai',
  keyboard: 'keyboard',
  import: 'settings',
  settings: 'settings',
  'settings/account': 'settings',
  'settings/workspaces': 'collaboration',
  'settings/appearance': 'settings',
  'settings/general': 'settings',
  'settings/features': 'focus',
  'settings/language': 'settings',
  'settings/notifications': 'reminders',
  'settings/capture': 'capture',
  'settings/about': 'settings',
  'settings/assistant': 'ai',
  'settings/integrations': 'settings',
  'settings/data': 'settings',
  'settings/people': 'collaboration',
  'settings/server': 'settings',
}

export function resolveMeteorTopic(screenOrSlug?: string): MeteorHelpTopic {
  const key = (screenOrSlug ?? '').trim().toLowerCase()
  const mapped = SCREEN_TO_TOPIC[key] ?? key
  return METEOR_HELP_TOPICS.find((item) => item.slug === mapped) ?? METEOR_HELP_TOPICS[0]
}

export function searchMeteorHelp(query: string): MeteorHelpTopic[] {
  const q = query.trim().toLowerCase()
  if (!q) return [...METEOR_HELP_TOPICS]
  return METEOR_HELP_TOPICS.filter((item) => (
    item.title.toLowerCase().includes(q)
    || item.summary.toLowerCase().includes(q)
    || item.group.toLowerCase().includes(q)
    || item.sections.some((s) => s.heading.toLowerCase().includes(q) || s.items.some((line) => line.toLowerCase().includes(q)))
  ))
}

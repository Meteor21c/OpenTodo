// Per-device 5-step spotlight onboarding copy and target definitions (R26).
import type { Route } from '../router'

export const METEOR_ONBOARDING_STORAGE_KEY = 'ot.meteor.onboarding'
export const METEOR_ONBOARDING_VERSION = 1

export function isMeteorOnboardingDone(): boolean {
  try {
    const raw = localStorage.getItem(METEOR_ONBOARDING_STORAGE_KEY)
    return Number(raw) >= METEOR_ONBOARDING_VERSION
  } catch {
    return false
  }
}

export function markMeteorOnboardingDone(): void {
  try {
    localStorage.setItem(METEOR_ONBOARDING_STORAGE_KEY, String(METEOR_ONBOARDING_VERSION))
  } catch {
    // Ignore restricted private-mode storage errors; session state still closes the tour.
  }
}

export interface SpotlightTargetGroup {
  /** Selectors whose visible bounding boxes are unioned into one rounded cutout. */
  selectors: readonly string[]
  /** Optional max height ratio of viewport height (0..1) so tall lists still leave room for the card. */
  maxHeightRatio?: number
  /** Extra padding around the measured element(s) in px. */
  pad?: number
}

export interface OnboardingStepDef {
  id: 'today-focus' | 'today-capture' | 'calendar-agent' | 'lists-waitlist' | 'collab-finish'
  route: Route
  badge: string
  title: string
  desktopBody: string
  phoneBody: string
  desktopTargets: readonly SpotlightTargetGroup[]
  phoneTargets: readonly SpotlightTargetGroup[]
}

export const onboardingCopy = {
  dialogAria: '流星日程新手引导',
  skipBtn: '跳过引导',
  skipAria: '跳过新手引导',
  prevBtn: '上一步',
  nextBtn: '下一步',
  finishBtn: '开始使用',
  trySampleBtn: '填入一句示例试试',
  samplePrompt: '明天下午三点开组会，提前半小时闹钟提醒我，备注带上实验数据',
  stepCounter: (current: number, total: number) => `第 ${current} 步 / 共 ${total} 步`,
  stepDotAria: (step: number, total: number) => `跳转到新手引导第 ${step} 步（共 ${total} 步）`,
  helpBannerTitle: '5 步快速上手流星日程',
  helpBannerDesc: '跟随界面聚光灯，1 分钟了解「今天、日历、清单、协作」四大核心区域的用法。',
  replayBtn: '重新查看新手引导',
  replayShortBtn: '新手引导',
} as const

export const METEOR_ONBOARDING_STEPS: readonly OnboardingStepDef[] = [
  {
    id: 'today-focus',
    route: { view: 'today' },
    badge: '今天 · 核心首页',
    title: '每天从「今天」开始',
    desktopBody:
      '这里集中展示今日时段安排、逾期提醒与需要跟进的跨日事项。点顶部日期可展开整月日历并快速切换年份；点击事项最右侧圆圈即可完成（左侧留给批量多选）。',
    phoneBody:
      '这里集中展示今日时段安排、逾期提醒与待跟进事项。点顶部日期可展开月历快速跳年份；点事项最右侧圆圈即可完成（左侧留给多选）。',
    desktopTargets: [
      {
        selectors: ['[data-testid="meteor-day"] .mt-brief', '[data-testid="meteor-day"] .mt-schedules'],
        maxHeightRatio: 0.48,
        pad: 8,
      },
    ],
    phoneTargets: [
      {
        selectors: ['[data-testid="meteor-day"] .mt-brief', '[data-testid="meteor-day"] .mt-schedules'],
        maxHeightRatio: 0.44,
        pad: 6,
      },
    ],
  },
  {
    id: 'today-capture',
    route: { view: 'today' },
    badge: '今天 · 智能录入',
    title: '一句话安排时间、地点与提醒',
    desktopBody:
      '直接输入如「明天下午三点去光谷广场开组会，提前半小时闹钟提醒」，按回车会先生成确认卡供核对再保存；支持识别重名地点、直选普通通知或紧急闹钟，未连 AI 时也能离线本机识别。',
    phoneBody:
      '直接输入时间、地点或提醒要求，提交后先在确认卡核对再保存；可直选普通通知或紧急闹钟，未连流星 API 时也能离线用本机规则秒级识别。',
    desktopTargets: [
      {
        selectors: ['.mt-footer .mt-compose', '.mt-footer .mt-entry-info'],
        pad: 8,
      },
    ],
    phoneTargets: [
      {
        selectors: ['.mt-footer .mt-compose', '.mt-footer .mt-entry-info'],
        pad: 6,
      },
    ],
  },
  {
    id: 'calendar-agent',
    route: { view: 'month' },
    badge: '日历 · 全局工作台',
    title: '全局日历与批量日程 Agent',
    desktopBody:
      '点「全年总览」可平滑缩放查看 12 个月；在空白处拖拽拉框（或按 Cmd/Ctrl）可选中整天或部分事项，在底部日历对话框一句话批量归入项目、改标签、顺延（确认后执行并支持短时一键回滚），也能直接询问本周准备建议。',
    phoneBody:
      '点「全年总览」可平滑切换 12 个月；点「多选」勾选多天或具体事项，再用底部日历对话框一句话批量归入项目、改期（确认后执行并支持短时回滚），或直接询问出行准备建议。',
    desktopTargets: [
      { selectors: ['[data-testid="meteor-calendar-view"] .mt-cal-toolbar'], pad: 6 },
      { selectors: ['[data-testid="meteor-calendar-agent-bar"]'], pad: 6 },
    ],
    phoneTargets: [
      { selectors: ['[data-testid="meteor-calendar-view"] .mt-cal-toolbar'], pad: 5 },
      { selectors: ['[data-testid="meteor-calendar-agent-bar"]'], pad: 5 },
    ],
  },
  {
    id: 'lists-waitlist',
    route: { view: 'projects', overview: true },
    badge: '清单 · 待安排与回收站',
    title: '没定时间放「待安排」，长期事项建「项目」',
    desktopBody:
      '暂未排期的想法会按重要/紧急四象限收纳在【待安排】中，随时一键排回日历；多项关联任务可建「项目」并固定到左侧栏。误删事项可在【回收站】30 天内按个人或共享项目批量撤回。',
    phoneBody:
      '暂未排期的想法会按重要/紧急四象限收纳在【待安排】中，随时排回日历；关联工作可建「项目」管理。误删的事项可在【回收站】30 天内批量撤回。',
    desktopTargets: [
      { selectors: ['[data-testid="meteor-lists"] .mt-shortcuts'], pad: 8 },
    ],
    phoneTargets: [
      { selectors: ['[data-testid="meteor-lists"] .mt-shortcuts'], pad: 6 },
    ],
  },
  {
    id: 'collab-finish',
    route: { view: 'assigned', overview: true },
    badge: '协作 · 团队配合',
    title: '多人配合时再用「协作」',
    desktopBody:
      '日常个人管理使用前三个模块即可；有团队需求时在此创建共享项目、分派成员，重要任务还可一键发起「紧急推送」。（提示：如需在本机接收强提醒闹钟，可在「设置 → 提醒与设备」开启接收开关）',
    phoneBody:
      '日常个人使用前三个模块即可；有团队需求时在此创建共享项目、分派负责人并发起「紧急推送」。（如需手机响紧急闹钟，记得在「设置 → 提醒与设备」开启接收）',
    desktopTargets: [
      { selectors: ['.mt-sider button[aria-label="协作"]'], pad: 5 },
      { selectors: ['[data-testid="meteor-team"] .mt-shortcuts'], pad: 8 },
    ],
    phoneTargets: [
      { selectors: ['[data-testid="meteor-team"] .mt-shortcuts'], pad: 6 },
      { selectors: ['.mt-bottom .mt-nav-item:nth-child(4)'], pad: 4 },
    ],
  },
]

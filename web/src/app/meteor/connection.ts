export type ConnectionState = {
  enabled: boolean
  linked: boolean
  connection?: string
  preview?: boolean
  desktopBrowser?: boolean
  spending?: import('./ConnectionSpending').Spending
  encrypted?: boolean
  expired?: boolean
  canRecheck?: boolean
  revocationPending?: boolean
  group?: string
  model?: string
  expiresAt?: string
}

export const connectionPath = '/api/meteor/connection'
export const connectionRoute = { view: 'settings', section: 'ai' } as const

// Do not hand the browser an arbitrary destination returned by a reverse
// proxy or an outdated server. Preview must remain entirely on loopback.
export function authorizationURL(raw: string, site: string, preview: boolean): string {
  const url = new URL(raw)
  const localhost = /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/
  const issuer = preview
    ? localhost.test(site) && localhost.test(url.origin) && url.origin !== site
    : site.startsWith('https://') && url.origin === 'https://api.meteor21c.fun'
  // Count entries, including duplicates, on iOS 16 and WebView 111 (no .size).
  const params = url.searchParams
  const proof = /^[\w-]{43}$/
  if (!issuer || url.username || url.password || url.hash || url.pathname !== '/oauth/todo/authorize' ||
    [...params].length !== 7 || params.get('redirect_uri') !== site + connectionPath + '/callback' ||
    params.get('client_id') !== 'meteor-todo' || params.get('scope') !== 'todo.chat' ||
    params.get('response_type') !== 'code' || params.get('code_challenge_method') !== 'S256' ||
    !proof.test(params.get('state') ?? '') || !proof.test(params.get('code_challenge') ?? '')) throw Error()
  return url.href
}

export const returnMessages: Record<string, string> = {
  connected: '设置已保存，试着用一句话安排日程。',
  cancelled: '已取消，原来的设置没有变化。',
  closed: '已关闭登录窗口。',
  invalid: '这次登录已失效。请在发起登录的设备上重试。',
  unavailable: '未能完成授权，原来的设置没有变化。请稍后重试。',
  pending: '已连接新模型，旧授权仍需撤销。',
}

export function personalDisclosure(model: string) {
  return '助手将把你输入的内容和回答所需的日程数据发送给你授权的流星 API 模型' + (model ? '（' + model + '）' : '') +
    '，费用由你的流星 API 账户承担。自动例程需要单独同意。'
}

export const copy = {
  title: '流星 API',
  demo: '本机演示',
  linked: '已连接',
  login: '一键登录',
  again: '重新登录',
  switch: '更换分组或模型',
  opening: '正在跳转…',
  assistantUsageNote: '当前通过流星 API 使用你的个人额度，实际用量与限额请前往「流星 API」连接页查看。',
  openBrowser: '正在打开…',
  finishBrowser: '确认中…',
  refreshSpending: '检查并刷新用量',
  reopenBrowser: '重新打开浏览器',
  switchToApp: '改用应用内登录',
  inApp: '在应用内登录',
  browserError: '浏览器授权未完成。请重试，或选择在应用内登录。',
  preparing: '正在准备登录…',
  waitApp: '请在应用内窗口确认授权',
  waitBrowser: '请在默认浏览器中确认授权',
  finishing: '正在确认连接…',
  useBrowser: '使用默认浏览器中的流星 API 账号',
  showLogin: '查看登录窗口',
  updateDesktop: '请更新桌面客户端后再使用一键登录。也可以先在浏览器登录同一个日程账号。',
  preferences: '桌面偏好设置',
  browser: '在浏览器中打开 AI 设置',
  closeFirst: '验证页面打不开？请先关闭登录窗口，再用浏览器登录同一个日程账号。',
  browserHint: '验证遇到问题？可在浏览器登录同一个日程账号，再连接流星 API。',
  manage: '管理',
  group: '计费分组',
  model: '默认模型',
  expires: '授权到期',
  preview: '当前使用本机示例账号和模拟回复，不会访问真实账户或产生费用。',
  terms: '模型费用由你的流星 API 账号承担。智能录入只在提交时发送文字、日期、分类和提醒偏好，确认后才保存事项。',
  revoking: '旧授权在本机已停用。请重试撤销，完成后即可再次更换。',
  consequence: '解除后将停止使用这个分组和模型，已保存的事项与流星 API 密钥都会保留。',
  cancel: '取消',
  confirm: '确认解除',
  checking: '正在检查…',
  retryRevoke: '重试撤销',
  check: '检查连接',
  disconnecting: '正在解除…',
  disconnect: '解除连接',
  today: '回到今天',
  retry: '重试',
  loadError: '暂时无法读取连接状态。',
  loginError: '暂时无法登录，请稍后重试。',
  changed: '连接已在其他页面更改，请核对后再操作。',
  disconnectError: '未能解除，请检查连接后重试。',
  checkError: '暂时无法核实授权，请稍后重试。',
  suspended: '上次授权未通过。先检查连接，仍不可用时再重新登录。',
  rejected: '未能验证原授权，请重新登录流星 API。',
  offline: '已离线，录入使用本地整理',
  unknown: '连接状态未知',
  reading: '正在读取…',
  disabled: '本站尚未开启一键登录',
  encrypted: '加密账号仅使用本地整理',
  expired: '授权已失效，请重新登录',
  connected: '智能录入、助手和简报使用同一配置',
  pending: '已停用，等待撤销授权',
  start: '一次连接，用于录入、助手和简报',
  assistantLine: '助手与简报的权限和使用情况',
  checked: '连接正常，未调用模型。',
  removed: '已解除连接。',
} as const

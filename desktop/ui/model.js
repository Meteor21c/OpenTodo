export const clean = value => String(value ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[c])
export const displayKey = (key, mac) => !key ? '已关闭' : key.split('+').map(k =>
  (mac ? { Alt:'⌥', Control:'⌃', Shift:'⇧', Super:'⌘', Space:'空格' } :
    { Alt:'Alt', Control:'Ctrl', Shift:'Shift', Super:'Win', Space:'空格' })[k] || k).join(mac ? ' ' : ' + ')
export function chord(e) {
  const key = e.code === 'Space' ? 'Space' : /^Key[A-Z]$/.test(e.code) ? e.code.slice(-1) : null
  const mods = [e.ctrlKey && 'Control', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Super'].filter(Boolean)
  if (!key || !(e.ctrlKey || e.altKey || e.metaKey) || (key !== 'Space' && mods.length < 2)) return null
  return [...mods, key].join('+')
}
export function dayName(date, today) {
  if (!date) return '未排期'
  const delta = (Date.parse(date) - Date.parse(today)) / 86400000
  const dt = new Date(date + 'T12:00:00Z')
  if (!Number.isFinite(dt.getTime())) return '检查日期'
  const when = delta === 0 ? '今天' : delta === 1 ? '明天' : delta === 2 ? '后天' :
    (date.slice(0,4) === today?.slice(0,4) ? '' : dt.getUTCFullYear() + '年') + (dt.getUTCMonth()+1) + '月' + dt.getUTCDate() + '日'
  return when + ' 周' + '日一二三四五六'[dt.getUTCDay()]
}
export const composing = e => e.isComposing || e.keyCode === 229
export const classify = (target, label) => [target ? [target.hint,target.name].join(' · ') : '',label && '#' + label].filter(Boolean).join('　')
export const reminderText = task => {
  const n = task.reminderMinutes
  if (n == null) return '不提醒'
  const time = n === 0 ? '准时' : '提前 ' + (n % 1440 === 0 ? n / 1440 + ' 天' : n % 60 === 0 ? n / 60 + ' 小时' : n + ' 分钟')
  return time + (task.urgent ? '响铃' : '提醒')
}
export function applyEdit(item, input) {
  const title = input.title.trim()
  if (!title) throw Error('请填写事项。')
  if (!input.date && input.time) throw Error('请先选择日期。')
  const due = input.date + (input.time ? 'T' + input.time : '')
  const reminderMinutes = input.reminder === 'none' ? null : input.minutes === '' ? NaN : Number(input.minutes)
  if (reminderMinutes !== null && (!due || !Number.isInteger(reminderMinutes) || reminderMinutes < 0 || reminderMinutes > 525600)) {
    throw Error('请检查日期和提前提醒的分钟数。')
  }
  return { ...item, title, due, project: input.project.trim(), notes:input.notes, deadline: input.deadline,
    urgent: input.reminder === 'urgent', reminderMinutes }
}

// A typed name never grants access. A destination is chosen only by clicking
// a suggestion (or pressing Enter on the highlighted option).
export function targetQuery(text) {
  const match = /(?:^|[^\w.@#＠＃])([@#＠＃])([^\s@#＠＃，。；,;]{0,48})$/u.exec(text)
  return match && { tag: /[#＃]/.test(match[1]), query: match[2], rest: text.slice(0, -match[2].length - 1).trimEnd() }
}
export function suggestions(text, state) {
  const q = targetQuery(text)
  if (!q) return []
  const list = q.tag ? state.labels.map(name => ({name,key:name,hint:'个人分类'})) : state.targets
  const filter = q.query.toLowerCase()
  return list.filter(t => (t.name + ' ' + t.hint).toLowerCase().includes(filter)).slice(0,5)
}
export function accentColors(value, dark) {
  const rgb = /^#[a-f\d]{6}$/i.test(value) ? value : '#176be4'
  const luma = hex => {
    const channels = hex.slice(1).match(/../g).map(h => parseInt(h,16)/255)
      .map(n => n <= .04045 ? n/12.92 : ((n+.055)/1.055)**2.4)
    return .2126*channels[0] + .7152*channels[1] + .0722*channels[2]
  }
  const blend = (end, t) => '#' + rgb.slice(1).match(/../g)
    .map(h => Math.round((1-t)*parseInt(h,16)+t*end).toString(16).padStart(2,'0')).join('')
  const readable = darkMode => {
    let color=rgb
    for(let i=1;i<=20 && (darkMode ? luma(color)<.34 : luma(color)>.175);i++) color=blend(darkMode?255:0,i/20)
    return color
  }
  return {text:readable(dark),button:readable(false)}
}
export function formatUpdateProgress(progress) {
  if (!progress) return {button:'准备更新…',detail:'正在准备下载更新…',percent:null}
  const mb = n => (n / 1048576).toFixed(1) + ' MB'
  const downloaded = Math.max(0, Number(progress.downloaded) || 0)
  const total = Number(progress.total) > 0 ? Number(progress.total) : 0
  if (progress.stage === 'checking') return {button:'核对版本…',detail:'正在核对版本信息…',percent:null}
  if (progress.stage === 'verifying') return {button:'验签中…',detail:'下载完成，正在核验数字签名…',percent:100}
  if (progress.stage === 'installing') return {button:'安装中…',detail:'验签通过，正在安装并重启…',percent:100}
  const prefix = progress.source === 'backup'
    ? '备用线路下载中'
    : progress.fallback ? '下载中（已启用备用线路）' : '下载中'
  if (total > 0) {
    const percent = Math.min(99, Math.max(0, Math.round((downloaded / total) * 100)))
    return {button:'下载中 ' + percent + '%',detail:prefix + ' ' + percent + '%（' + mb(downloaded) + ' / ' + mb(total) + '）',percent}
  }
  return {button:'下载中…',detail:downloaded > 0 ? prefix + '（已下载 ' + mb(downloaded) + '）' : prefix + '…',percent:null}
}

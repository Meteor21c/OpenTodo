import { clean as h, chord, displayKey, composing, dayName, reminderText, applyEdit, classify, targetQuery, suggestions, accentColors, formatUpdateProgress } from './model.js'
import { icon } from './icons.js'

const root = document.querySelector('#panel')
const notice = document.querySelector('#notice')
const alertView = window.meteorSurface === 'alert'
const invoke = (action, data = {}) => window.__TAURI_INTERNALS__.invoke('panel_action', {action,data})
const $ = selector => root.querySelector(selector)
const button = (cmd, text, cls = 'quiet', extra = '') => '<button type="button" class="' + cls + '" data-action="' + cmd + '" ' + extra + '>' + text + '</button>'
const tool = (cmd, shape, label, dot = false) => button(cmd, icon(shape), 'icon' + (dot ? ' dot' : ''), 'aria-label="' + h(label) + '" title="' + h(label) + '"')
const space = '<span class="spacer"></span>'
const mark = '<span class="mark">' + icon('mark') + '</span>'
const msg = text => '<p class="warning">' + h(text) + '</p>'
const fresh = () => ({text:'',target:'',label:'',local:null,preview:null,edit:-1,fields:null,picker:'',error:'',question:'',retry:false})
// The main web view owns the job (25 s to submit, 130 s to poll, plus
// delivery/cleanup). Only a lost bridge reply should reach this watchdog.
const aiWatchdog = 180_000
let draft = fresh(), host = {}, state, page = 'capture', beforeSettings = 'agenda', recording = false
let selected = 0, ringing, actionId = 0, pending = null, messageTimer, closeTimer, lastHeight = 0, prefsBusy = false, switching = false, updateProgress = null
const bridge = (action, data = {}) => {
  if (pending) return
  const request = (alertView ? 'alert-' : 'panel-') + ++actionId
  const session = alertView ? ringing?.session : state?.session
  if (!session) { error('请先回到主窗口登录或解锁。'); return }
  const ai = action === 'parse' && data.ai === true
  const slowTimer = ai ? setTimeout(() => {
    if (pending?.request !== request) return
    pending.slow = true
    if (page === 'capture') render()
  }, 12_000) : null
  const timer = setTimeout(() => {
    if (pending?.request !== request) return
    clearPending()
    if (ai) {
      draft.retry = true
      error('未收到最终结果，原文已保留。请打开主窗口检查连接，并核对流星 API 用量后再手动重试。')
      return
    }
    if (action === 'save') draft.preview = null
    error(action === 'save' ? '连接中断，请先回到主窗口核对是否已保存。' : '主窗口暂时没有响应，请打开日程后重试。')
  }, ai ? aiWatchdog : 12_000)
  pending = {request,action,timer,ai,slowTimer}
  void invoke('command', { ...data, action, request, session }).catch(e => {
    if (pending?.request !== request) return
    clearPending()
    if (ai) draft.retry = true
    error(String(e))
  })
}
function clearPending() {
  if (pending) {
    clearTimeout(pending.timer)
    if (pending.slowTimer !== null) clearTimeout(pending.slowTimer)
  }
  pending = null
}
function toast(text) {
  notice.textContent = text
  notice.hidden = false
  clearTimeout(messageTimer)
  messageTimer = setTimeout(() => { notice.hidden = true }, 2800)
}
function error(text) {
  if (alertView || page !== 'capture') { toast(text); return }
  draft.error = text
  render()
}
function setDirty() { void invoke('draft', {dirty:!!draft.text.trim() || !!draft.preview}).catch(() => {}) }
function reset() {
  clearPending()
  draft = fresh()
  if (!alertView) setDirty()
}
function cancelPreview() {
  if (pending?.action === 'save') return
  const canceledAI = pending?.ai === true
  if (state) void invoke('command', {action:'cancel',request:'discard',session:state.session}).catch(() => {})
  clearPending()
  draft.preview = null
  draft.error = ''
  draft.retry = canceledAI
  draft.question = canceledAI ? '已停止等待，原文已保留。上游可能仍在处理，请核对用量后再重试。' : ''
  draft.edit = -1
  draft.fields = null
  render()
}
function fit(center = false) {
  const height = Math.ceil(root.getBoundingClientRect().height)
  if (!center && Math.abs(lastHeight-height)<2) return
  lastHeight = height
  void invoke('fit',{height,center,page:alertView?'alert':page}).catch(() => {})
}
function close() {
  if (alertView) void invoke('silence')
  void invoke('close')
}
function mode(current) {
  const dark = current?.mode === 'dark' || (current?.mode !== 'light' && matchMedia('(prefers-color-scheme:dark)').matches)
  document.documentElement.dataset.mode = dark ? 'dark' : 'light'
  const accent = accentColors(current?.accent, dark)
  document.documentElement.style.setProperty('--accent',accent.text)
  document.documentElement.style.setProperty('--button',accent.button)
}
function heading(name='流星日程', opts={}) {
  const prefs = opts.back
  const workspace = !prefs && state?.workspace ? '<span class="workspace">' + h(state.workspace) + '</span>' : ''
  return '<header data-drag>' + (prefs ? tool('back','back','返回') : mark) +
    '<h1>' + h(name) + '</h1>' + workspace + space + '<div class="tools">' +
    (!prefs && state ? tool(page==='capture'?'agenda':'capture',page==='capture'?'calendar':'plus',page==='capture'?'今天的安排':'一句话安排') : '') +
    (!prefs ? tool('preferences','settings','桌面偏好设置',!!host.next) : '') +
    tool('main','open','打开主窗口') + tool('close','close','收起') + '</div></header>'
}
function summaryLine() {
  const target = state.targets.find(t=>t.key===draft.target)
  if (draft.target && !target) return msg('原项目或成员已不可用，请返回原文重新选择。')
  const description = classify(target,draft.label)
  return description ? '<div class="caption">' + icon('person',true) + h(description) + '</div>' : ''
}
function renderChooser() {
  if (!draft.picker) return ''
  const targets = draft.picker === 'target'
  const list = targets ? state.targets : state.labels.map(label => ({key:label,name:label,hint:'个人分类'}))
  const item = t => button('choose', '<span class="clip">' + h(t.name) + '</span><small>' + h(t.hint) + '</small>' +
    (draft[draft.picker] === t.key ? icon('check',true) : ''), 'choice', 'data-value="' + h(t.key) + '"')
  return '<div class="chooser"><input class="search" type="search" autocomplete="off" aria-label="筛选" placeholder="' +
    (targets ? '查找项目或成员' : '查找分类') + '"><div class="choices">' +
    item({key:'',name:targets?'个人收件箱':'自动分类',hint:targets?'仅自己可见':'按录入偏好'}) + list.map(item).join('') +
    '</div></div>'
}
function suggest() {
  const box = $('#mentions'), entry = $('#entry')
  if (!box || !entry) return
  const found = entry.selectionStart===entry.value.length && !pending && !draft.picker ? suggestions(draft.text,state) : []
  selected = Math.max(0,Math.min(selected,found.length-1))
  box.hidden = !found.length
  box.innerHTML = found.map((item,i)=>button('mention','<span class="clip">'+h(item.name)+'</span><small>'+h(item.hint)+'</small>',
    'choice'+(selected===i?' active':''),'data-index="'+i+'"')).join('')
}
function inputArea() {
  const target = state.targets.find(t=>t.key===draft.target)
  const ai = draft.local === null ? state.ai : !draft.local
  const busy = pending?.action === 'parse'
  const submit = draft.retry ? '重试' : draft.question ? '继续' : '整理'
  const picker = (id,pic,label,selected)=>button(id,icon(pic,true)+'<span>'+h(label)+'</span>','chip'+(selected?' chosen':''),busy?'disabled':'')
  return '<div class="surface compose"><textarea maxlength="2000" aria-label="一句话安排" id="entry" rows="2" placeholder="明天下午 3 点开组会，提前半小时提醒我" '+
    (busy?'readonly':'')+'>'+h(draft.text)+'</textarea><div id="mentions" class="choices" hidden></div>' + renderChooser() +
    '<div class="bar">' +
      picker('target','person', target?.name || (draft.target?'重新选择':'项目或成员'),!!draft.target) +
      picker('label','tag', draft.label || '分类',!!draft.label) + space +
      '<div class="mode">' + (ai?icon('star',true):'') + (state.ai || ai ?
        '<select id="mode" aria-label="整理方式" '+(busy?'disabled':'')+'><option value="ai" '+(ai?'selected ':'')+(state.ai?'>AI 整理':'disabled>AI 暂不可用')+'</option><option value="local" '+(draft.local?'selected':'')+'>本地整理</option></select>' :
        (state.online?'本地整理':'离线 · 本地')) + '</div>' +
      (busy ? button('revise','取消整理','step') : button('parse',submit+icon('arrow',true),'primary',draft.text.trim()?'':'disabled')) +
    '</div></div>' + (pending?.ai ? '<div class="footnote" role="status">'+(pending.slow?'AI 仍在整理，可先收起浮窗。完成后回来查看，无需重复提交。':'AI 正在整理…')+'</div>' : '') +
    (target ? '<div class="footnote">'+h(target.hint+' · '+target.name)+'</div>' :
        (!state.online || state.combined ? '<div class="footnote">'+h(!state.online?'离线保存后，联网时自动同步。':'新事项默认保存到「'+state.workspace+'」。')+'</div>' : ''))
}
const option = (key, text, current) => '<option value="'+key+'" '+(key===current?'selected':'')+'>'+text+'</option>'
function editor(task) {
  const [date='',time=''] = task.due.split('T')
  const reminder = task.reminderMinutes===null?'none':task.urgent?'urgent':'notify'
  const field = (label,key,value,type='text',attrs='',wide=false) =>
    '<label class="field'+(wide?' wide':'')+'">'+label+'<input name="'+key+'" type="'+type+'" value="'+h(value)+'" '+attrs+'></label>'
  return '<form id="edit" class="draft"><div class="edit-grid">' +
    field('事项','title',task.title,'text','required maxlength="2000"',true) + field('日期','date',date,'date') + field('时间','time',time,'time') +
    '<label class="field">提醒<select name="reminder">' + option('none','不提醒',reminder)+option('notify','普通通知',reminder)+option('urgent','紧急响铃',reminder)+'</select></label>' +
    field('提前几分钟','minutes',task.reminderMinutes??0,'number','min="0" max="525600" step="1" '+(reminder==='none'?'disabled':'')) +
    field('截止日期','deadline',task.deadline,'date')+field('分类','project',task.project,'text','maxlength="48"') +
    '<label class="field wide">备注<textarea name="notes" rows="2">'+h(task.notes)+'</textarea></label></div>'+
    '<div class="bar">'+button('cancel-edit','取消')+space+'<button class="primary" type="submit">完成修改</button></div></form>'
}
function review() {
  const result = draft.preview
  const list = result.tasks.map((t,i)=>{
    if (draft.edit===i) return editor(t)
    const [date,time] = t.due.split('T')
    const notice = t.reminderMinutes!==null
    const info = '<div class="detail-line"><span>'+icon('calendar',true)+h(dayName(date,state.today)+(time?'  '+time:''))+'</span>' +
      (t.deadline ? '<span>'+icon('flag',true)+h(dayName(t.deadline,state.today))+' 截止</span>':'') +
      (notice ? '<span class="'+(t.urgent?'negative':'')+'">'+icon(t.urgent?'alarm':'bell',true)+h(reminderText(t))+'</span>':'')+
      (t.project?'<span class="accent">'+icon('tag',true)+h(t.project)+'</span>':'')+'</div>'
    return '<div class="draft"><div class="bar">'+
      button('edit','<strong>'+h(t.title)+'</strong>'+info+(t.notes?'<span class="note">'+h(t.notes)+'</span>':''),'summary','data-index="'+i+'"') +
      button('edit',icon('edit'),'icon','aria-label="修改第 '+(i+1)+' 项" data-index="'+i+'"')+
      (result.tasks.length>1?button('remove',icon('close'),'icon','aria-label="移除第 '+(i+1)+' 项" data-index="'+i+'"'):'')+'</div></div>'
  }).join('')
  const locked = draft.edit>=0 || !!pending
  return summaryLine() + '<div class="review surface">' + list + '</div>' +
    (result.warning?msg(result.warning):'') +
    '<div class="bar">'+button('revise',icon('back',true)+'修改原文','quiet',locked?'disabled':'')+
      '<span class="sub">'+(result.source==='ai'?'AI 整理':'本地整理')+'</span>'+space+
      button('save',pending?.action==='save'?'正在保存…':'确认添加'+(result.tasks.length>1?' '+result.tasks.length+' 项':''),'primary',locked?'disabled':'')+'</div>'
}
function compose() {
  return heading(draft.preview?'确认安排':'一句话安排') + (draft.preview ? review() : inputArea()) +
    (draft.question?'<div class="warning" role="status">'+h(draft.question)+'</div>':'') +
    (draft.error?'<div class="error" role="alert">'+h(draft.error)+'</div>':'')
}
function agenda() {
  const rows = state.rows.map(t=>{
    let time = t.time || (t.deadline?'截止':'全天')
    if (t.late && t.date) time = Number(t.date.slice(5,7)) + '月' + Number(t.date.slice(8)) + '日  ' + (t.time || '逾期')
    return '<div class="item">'+button('complete',icon('done'),'check','data-id="'+h(t.id)+'" aria-label="完成 '+h(t.title)+'" '+(!t.editable?'disabled':''))+
      button('open','<strong>'+h(t.title)+'</strong><time class="'+(t.late?'negative':'')+'">'+h(time)+'</time>','item-go','data-id="'+h(t.id)+'"')+'</div>'
  }).join('')
  const title = new Date(state.today+'T12:00:00Z').toLocaleDateString('zh-CN',{month:'long',day:'numeric',weekday:'long',timeZone:'UTC'})
  return heading('今天')+'<div class="bar"><h2>'+h(title)+'</h2>'+space+'<span class="sub">'+h(state.total)+' 项待办 · '+h(state.completed)+' 项完成</span></div>'+
    (rows?'<div class="list surface">'+rows+'</div>':'<div class="empty">'+icon('done')+'<h2>'+(state.completed?'今天的安排都完成了':'今天还没有安排')+'</h2></div>')+
    '<div class="bar">'+button('today','查看全部日程','text-action')+space+
      '<span class="sub">'+(!state.online?'离线':state.pending?'正在同步':'')+'</span>'+button('capture',icon('plus',true)+(draft.text?'继续录入':'一句话安排'),'primary')+'</div>'
}
function preferences() {
  const toggle = (name,on,label) => button(name,'','toggle','role="switch" aria-checked="'+!!on+'" aria-label="'+label+'"')
  const row = (title,detail,control) => '<div class="settings-row"><div><h3>'+h(title)+'</h3>'+(detail?'<p>'+h(detail)+'</p>':'')+'</div>'+control+'</div>'
  const label = recording?'按下组合键…':displayKey(host.shortcut,host.mac)
  const signed = host.permission===1
  const status = !host.mac?(signed?'运行时通过 Windows 通知中心提醒。':'通知中心不可用，日程运行时将弹窗提醒。'):signed?'已允许系统通知。':host.permission===-1?'系统通知已关闭，请在系统设置中允许流星日程。':'首次发送时需要允许系统通知。'
  const progress = switching ? formatUpdateProgress(updateProgress) : null
  const updateDetail = progress ? progress.detail : (host.next ? (host.updateError ? '发现桌面新版 ' + host.next + ' · ' + host.updateError : '发现桌面新版 ' + host.next) : host.updateText || '桌面客户端')
  const updateControl = host.next
    ? button('install', progress ? progress.button : '更新并重启', 'primary', switching ? 'disabled' : '')
    : button('check', '检查更新', 'text-action')
  const updateBar = progress
    ? '<div class="update-track" role="progressbar" aria-valuemin="0" aria-valuemax="100"' +
      (progress.percent === null ? '' : ' aria-valuenow="' + progress.percent + '"') +
      '><div class="update-fill' + (progress.percent === null ? ' indeterminate' : '') + '"' +
      (progress.percent === null ? '' : ' style="width:' + progress.percent + '%"') + '></div></div>'
    : ''
  return heading('桌面偏好设置',{back:true})+
    '<section class="surface settings">'+row('全局快捷录入',recording?'按 Esc 取消。':host.shortcut&&!host.registered?'组合键已被占用，请重新设置。':'点击组合键可重新设置。', '<div class="row gap">'+button('record',h(label),'shortcut')+(host.shortcut?tool('disable','close','停用快捷键'):'')+'</div>')+
    row('登录电脑时在后台启动','关闭主窗口后，日程会继续运行。',toggle('startup',host.autostart,'登录电脑时在后台启动'))+
    row('紧急提醒重复响铃','弹窗保留到处理为止，提示音最多响一分钟。',toggle('sound',host.sound,'紧急提醒重复响铃'))+
    row('系统通知',status,button('test','发送测试通知','text-action'))+
    (state?row('事项提醒','管理此设备的提醒开关和标题隐私。',button('notifications','提醒设置','text-action')):'')+'</section>'+
    '<section class="surface settings"><div class="settings-row"><div><h3>'+h('流星日程 '+host.version)+'</h3><p id="update-detail">'+h(updateDetail)+'</p>'+updateBar+'</div>'+updateControl+'</div>'+
    '</section><div class="bar">'+button('website','造物工坊 ↗','text-action')+space+button('quit','退出流星日程','quiet')+'</div>'
}
function alarm() {
  const t=ringing?.item
  if (!t) return ''
  const time=new Date(t.fireAt).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false})
  return '<div class="row gap" data-drag><span class="halo">'+icon(t.urgent?'alarm':'bell')+'</span><div><h3>'+(t.urgent?'紧急提醒':'日程提醒')+
    (ringing.count>1?' · 共 '+ringing.count+' 项':'')+'</h3><span class="muted">流星日程</span></div>'+space+'<time>'+h(time)+'</time>'+tool('silence','close','收起并静音')+'</div>'+
    '<h2>'+h(t.title||'有一项日程需要处理')+'</h2><p class="sub">'+h(t.due||'')+'</p>'+
    '<div class="bar">'+button('dismiss','知道了','quiet')+space+button('open-alert','查看事项','primary')+'</div>'+
    '<div class="caption">稍后提醒'+[5,10,30].map(n=>button('snooze',n+' 分钟','step','data-minutes="'+n+'"')).join('')+'</div>'
}
function render(center=false) {
  if (alertView) {
    root.classList.add('alert')
    root.innerHTML=alarm()
  } else if (page==='quit') {
    root.innerHTML='<header data-drag>'+mark+'<h1>退出流星日程？</h1></header>'+
      '<p class="warning">还有草稿、未同步的更改或待处理的提醒。退出会丢失未保存的录入，桌面弹窗和响铃也会停止。</p>'+
      '<div class="bar">'+button('confirm-quit','仍然退出','quiet')+space+button('continue','返回处理','primary')+'</div>'
  } else if (page==='preferences') root.innerHTML=preferences()
  else if (page==='offline') root.innerHTML=heading()+'<div class="empty">'+icon('offline')+'<h2>暂时无法连接日程</h2><p>请检查网络连接。已保存的本地数据会保留。</p>'+button('retry','重新连接','primary')+'</div>'
  else if (!state) root.innerHTML=heading()+'<div class="empty">'+icon('calendar')+'<h2>先打开你的日程</h2><p>在主窗口登录或解锁后，即可在这里查看和添加安排。</p>'+button('main','打开流星日程','primary')+'</div>'
  else root.innerHTML=page==='agenda'?agenda():compose()
  const entry=$('#entry')
  if (entry) {
    entry.style.height='auto'
    entry.style.height=Math.min(142,entry.scrollHeight+2)+'px'
    const focus=$('.search')||entry
    focus.focus()
    if (focus===entry) entry.setSelectionRange(entry.value.length,entry.value.length)
    suggest()
  }
  if ($('#edit')) {
    if (draft.fields) {
      for (const [name,value] of Object.entries(draft.fields)) $('#edit').elements.namedItem(name).value=value
      $('[name="minutes"]').disabled=draft.fields.reminder==='none'
    }
    $('#edit [name=title]').focus()
    $('#edit').scrollIntoView({block:'nearest'})
  }
  const submit = $('[data-action="save"]')
  if (submit && !submit.disabled) submit.focus({preventScroll:true})
  if (recording) $('[data-action="record"]')?.focus()
  fit(center)
}

function parse(manual=false) {
  if (pending || !draft.text.trim() || draft.preview || !state) return
  if (draft.retry && !manual) { toast('请核对上一条请求后，点击「重试」。'); return }
  draft.local ??= !state.ai
  if (!draft.local && !state.ai) { error('AI 整理暂不可用，原文已保留。请打开主窗口检查连接，或手动选择本地整理。'); return }
  draft.picker=''
  draft.error=''
  draft.question=''
  draft.retry=false
  bridge('parse',{text:draft.text,ai:!draft.local,target:draft.target,label:draft.label})
  render()
}
function save() {
  if (!draft.preview || draft.edit>=0 || pending) return
  bridge('save',{ticket:draft.preview.ticket,tasks:draft.preview.tasks})
  render()
}
async function change(patch) {
  if (prefsBusy) return
  recording=false
  prefsBusy=true
  try { host=await invoke('preferences',{shortcut:host.shortcut,sound:host.sound,...patch}) }
  catch(e) { toast(String(e)) }
  finally { prefsBusy=false;render() }
}
async function check() {
  if (prefsBusy) return
  prefsBusy=true
  host.updateError=''
  host.updateText='正在检查…'
  render()
  try {
    host.next=await invoke('check')
    host.updateText=host.next?'':'已是最新版本'
  } catch(e) {host.updateText=String(e)}
  prefsBusy=false
  render()
}
function updateState(data) {
  if (data?.session !== state?.session) reset()
  state=data
  mode(state)
}
function receive(data) {
  if (data.kind==='clear') {
    reset()
    state=ringing=null
    render()
    return
  }
  if (data.kind==='reply') {
    if (pending?.request!==data.request || data.session!==(alertView?ringing?.session:state?.session)) return
    const {action,ai}=pending
    clearPending()
    if (action==='parse' && (data.resultKind==='clarify' || (data.question && !data.tasks?.length))) {
      draft.question = data.question || data.error || '请补充要整理的内容。'
      render(true)
      return
    }
    if (action==='parse' && (data.error || data.resultKind==='error' || !data.ticket || !Array.isArray(data.tasks) || !data.tasks.length || (ai && data.source==='local'))) {
      draft.retry = ai
      error(data.error || data.warning || '未收到可确认的安排，已保留原文。请打开主窗口核对。')
      return
    }
    if (data.error) { error(data.error); return }
    if (action==='parse') {draft.preview=data;draft.edit=-1;draft.fields=null;render(true)}
    else if (action==='save') {
      reset()
      render()
      toast(data.offline?'已保存到本机，联网后同步':'已添加 '+data.saved+' 项安排')
      closeTimer=setTimeout(()=>{ if (!draft.text && page==='capture') close() },850)
    } else if (action==='complete') toast('已完成')
    else if (data.handled || (data.opened && alertView)) void releaseAlert()
    return
  }
  if (alertView && data.kind==='alarm') {
    const changed=ringing?.item?.id!==data.item?.id || ringing?.item?.fireAt!==data.item?.fireAt
    if (changed) clearPending()
    ringing=data
    mode(data)
    render(changed)
    return
  }
  if (alertView) return
  if (data.kind==='show') {
    clearTimeout(closeTimer)
    notice.hidden=true
    recording=false
    host=data
    switching=!!data.updating
    updateProgress=data.updating?(data.updateProgress||null):null
    updateState(data.state)
    page=data.page==='updates'?'preferences':(data.page||'capture')
    render(true)
    if (data.page==='updates' && !switching) void check()
  } else if (data.kind==='update-progress') {
    switching=true
    updateProgress=data
    if (page==='preferences') {
      const info=formatUpdateProgress(updateProgress)
      const detail=$('#update-detail')
      const btn=$('[data-action="install"]')
      const fill=$('.update-fill')
      const track=$('.update-track')
      if (detail && btn && fill && track) {
        detail.textContent=info.detail
        btn.textContent=info.button
        btn.disabled=true
        if (info.percent===null) {
          track.removeAttribute('aria-valuenow')
          fill.classList.add('indeterminate')
          fill.style.width=''
        } else {
          track.setAttribute('aria-valuenow',String(info.percent))
          fill.classList.remove('indeterminate')
          fill.style.width=info.percent+'%'
        }
      } else render()
    }
  } else if (data.kind==='state') {
    const prior=state
    updateState(data)
    if (!prior || prior.session!==state.session || page==='agenda') render()
    else if (page==='capture' && draft.preview && draft.target && prior.targets.some(t=>t.key===draft.target)!==data.targets.some(t=>t.key===draft.target)) render()
    else if (page==='capture' && !draft.preview && (prior.online!==data.online || prior.ai!==data.ai || prior.workspace!==data.workspace)) {
      if (!draft.text || prior.ai!==data.ai) render()
    }
  } else if (data.kind==='upgrade') {
    host.next=data.version
    if (page==='preferences') render()
    else $('[data-action="preferences"]')?.classList.add('dot')
  }
}
async function releaseAlert() {
  const item=ringing?.item
  if (item) await invoke('release-alert',{id:item.id,fireAt:item.fireAt})
}
async function action(el) {
  const cmd=el.dataset.action
  clearTimeout(closeTimer)
  if (el.disabled || switching) return
  const wasRecording=recording
  recording=false
  if (pending && !['close','revise','main','silence','continue','confirm-quit'].includes(cmd)) return
  switch(cmd) {
    case 'close':close();return
    case 'continue':
      if (draft.text.trim() || draft.preview) {page='capture';render(true)}
      else await invoke('main')
      return
    case 'main':case 'website':case 'retry':case 'quit':case 'confirm-quit':await invoke(cmd);return
    case 'capture':case 'agenda':page=cmd;render(true);return
    case 'back':page=beforeSettings;render(true);return
    case 'preferences':
      beforeSettings=page
      host=await invoke('snapshot')
      switching=!!host.updating
      updateProgress=host.updating?(host.updateProgress||null):null
      page='preferences';render(true);return
    case 'notifications':case 'today':bridge(cmd);return
    case 'target':case 'label':draft.picker=draft.picker===cmd?'':cmd;render();return
    case 'mention': {
      const q=targetQuery(draft.text)
      const t=suggestions(draft.text,state)[Number(el.dataset.index)]
      if (!q || !t) return
      draft[q.tag?'label':'target']=t.key
      draft.text=q.rest
      selected=0
      setDirty()
      render()
      return
    }
    case 'choose':
      if (draft.picker==='target' || draft.picker==='label') draft[draft.picker]=el.dataset.value
      draft.picker='';render();return
    case 'parse':parse(true);return
    case 'save':save();return
    case 'revise':cancelPreview();return
    case 'edit':
      if (draft.edit>=0) {toast('请先完成当前修改。');return}
      draft.fields=null;draft.edit=Number(el.dataset.index);render(true);return
    case 'remove':if (draft.edit>=0) {toast('请先完成当前修改。');return} draft.preview.tasks.splice(Number(el.dataset.index),1);draft.edit=-1;render();return
    case 'cancel-edit':draft.edit=-1;draft.fields=null;render(true);return
    case 'complete':case 'open':bridge(cmd,{id:el.dataset.id});return
    case 'disable':await change({shortcut:''});return
    case 'record':recording=!wasRecording;render();return
    case 'sound':await change({sound:!host.sound});return
    case 'startup':
      host.autostart=await invoke('startup',{enabled:!host.autostart})
      render()
      return
    case 'test': {
      const sent=await invoke('test')
      toast(sent?'测试通知已提交':'请在系统提示中允许通知，或检查通知设置。')
      if (host.mac) setTimeout(async()=>{
        if (page!=='preferences') return
        host.permission=(await invoke('snapshot')).permission
        render()
      },2200)
      return
    }
    case 'check':await check();return
    case 'install':
      if (draft.text.trim() || state?.pending) {toast('请先保存草稿并等待同步。');return}
      host.updateError=''
      switching=true
      updateProgress={stage:'checking',source:'primary',fallback:false,downloaded:0,total:null}
      render()
      try{ await invoke('install',{version:host.next}) }
      catch(e){ host.updateError=String(e); toast(String(e)) }
      finally{ switching=false;updateProgress=null;render() }
      return
    case 'silence':await invoke('silence');await releaseAlert();return
    case 'open-alert':await invoke('silence');bridge('open',{id:ringing.item.taskId});return
    case 'dismiss':case 'snooze':
      await invoke('silence')
      bridge(cmd,{id:ringing.item.id,fireAt:ringing.item.fireAt,minutes:Number(el.dataset.minutes)||undefined})
  }
}
root.addEventListener('click',e=>{
  const el=e.target.closest('[data-action]')
  if (el) void action(el).catch(e=>toast(String(e)))
})
root.addEventListener('mousedown',e=>{
  if (e.button===0 && e.target.closest('[data-drag]') && !e.target.closest('button')) void invoke('drag')
})
function keepEditing() {
  const form=$('#edit')
  if (!form) return
  draft.fields=Object.fromEntries(new FormData(form))
}
root.addEventListener('input',e=>{
  if (e.target.form?.id==='edit') keepEditing()
  if (e.target.id==='entry') {
    const entry=e.target
    clearTimeout(closeTimer)
    draft.text=entry.value
    if (draft.text.trim()) draft.local ??= !state.ai
    const submit=$('[data-action="parse"]')
    if (submit) submit.disabled=!draft.text.trim()
    entry.style.height='auto';entry.style.height=Math.min(142,entry.scrollHeight+2)+'px'
    if (!composing(e)) {selected=0;suggest()}
    setDirty()
  }
  if (e.target.classList.contains('search')) {
    const q=e.target.value.trim().toLowerCase()
    for (const el of root.querySelectorAll('.choice')) el.hidden=!!q && !el.textContent.toLowerCase().includes(q)
  }
})
root.addEventListener('compositionend',()=>{selected=0;suggest()})
root.addEventListener('change',e=>{
  if (e.target.id==='mode') {
    draft.local=e.target.value==='local'
    if (draft.local) {draft.retry=false;draft.error=''}
    render()
  }
  if (e.target.name==='reminder') $('[name="minutes"]').disabled=e.target.value==='none'
  if (e.target.name==='date' && !e.target.value) {
    $('[name="time"]').value=''
    $('[name="reminder"]').value='none'
    $('[name="minutes"]').disabled=true
  }
  if (e.target.form?.id==='edit') keepEditing()
})
root.addEventListener('submit',e=>{
  e.preventDefault()
  if (e.target.id!=='edit') return
  try{
    draft.preview.tasks[draft.edit]=applyEdit(draft.preview.tasks[draft.edit],Object.fromEntries(new FormData(e.target)))
    draft.edit=-1
    draft.fields=null
    draft.error=''
    render(true)
  }catch(err){toast(err.message)}
})
window.addEventListener('keydown',e=>{
  if (composing(e)) return
  if (recording) {
    e.preventDefault()
    if (e.key==='Escape') {recording=false;render();return}
    if (['Shift','Control','Alt','Meta'].includes(e.key))return
    const key=chord(e)
    if (key) void change({shortcut:key})
    else toast('请用两个修饰键加字母，或修饰键加空格。')
    return
  }
  if (e.target.id==='entry' && $('#mentions') && !$('#mentions').hidden) {
    const count=$('#mentions').childElementCount
    if (['ArrowDown','ArrowUp'].includes(e.key)) {
      e.preventDefault()
      selected=(selected+(e.key==='ArrowDown'?1:-1)+count)%count
      suggest()
      return
    }
    if (e.key==='Escape') {e.preventDefault();$('#mentions').hidden=true;return}
    if (e.key==='Enter' && !e.shiftKey) {e.preventDefault();if(!e.repeat)$('#mentions .active')?.click();return}
  }
  if (e.key==='Enter' && e.repeat) {e.preventDefault();return}
  if (e.key==='Escape') {
    e.preventDefault()
    if (alertView) {void invoke('silence');void releaseAlert();return}
    if (page==='quit') close()
    else if (draft.picker) {draft.picker='';render()}
    else if (draft.edit>=0 && page==='capture') {draft.edit=-1;draft.fields=null;render(true)}
    else if (pending?.action==='parse') cancelPreview()
    else close()
  }
  if (e.key==='Enter' && !e.shiftKey && !e.repeat) {
    if (e.target.id==='entry') {e.preventDefault();parse()}
    else if (e.target.classList.contains('search')) {e.preventDefault();$('.choice:not([hidden])')?.click()}
    else if ((e.metaKey || e.ctrlKey) && draft.preview && draft.edit<0) {e.preventDefault();save()}
  }
})
window.addEventListener('focus',()=>{ if (page==='capture' && !draft.preview && !draft.picker) $('#entry')?.focus() })
matchMedia('(prefers-color-scheme:dark)').addEventListener('change',()=>mode(alertView?ringing:state))
new ResizeObserver(()=>fit()).observe(root)
window.meteorPanel=receive
void invoke('snapshot').then(receive).catch(()=>{root.textContent='无法连接桌面程序，请重新打开流星日程。'})

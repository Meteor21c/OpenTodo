import {test} from 'node:test'
import assert from 'node:assert/strict'
import {clean,chord,displayKey,composing,dayName,applyEdit,reminderText,suggestions,targetQuery,accentColors,formatUpdateProgress} from '../ui/model.js'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'

test('Chinese shorthand is local and does not convert email addresses to recipients', () => {
  const team = {targets:[{key:'abc',name:'小林',hint:'分派 · 组会'}],labels:['生活','科研']}
  assert.equal(targetQuery('给 a@example.com'),null)
  assert.deepEqual(suggestions('开会＠林',team),team.targets)
  assert.equal(targetQuery('开会 @林').rest,'开会')
  assert.equal(suggestions('开会 #科',team)[0].key,'科研')
  assert.equal(suggestions('周四开会',team).length,0)
})
test('text is never interpreted as markup in a local panel', () => {
  assert.equal(clean('Tom & "<b>"'), 'Tom &amp; &quot;&lt;b&gt;&quot;')
  assert.equal(clean(null),'')
})
test('shortcut capture rejects unsafe single key combinations and respects composition', () => {
  assert.equal(chord({code:'KeyQ',metaKey:true}),null)
  assert.equal(chord({code:'Space',shiftKey:true}),null)
  assert.equal(chord({code:'Space',altKey:true}),'Alt+Space')
  assert.equal(chord({code:'KeyJ',ctrlKey:true,shiftKey:true}),'Control+Shift+J')
  assert.equal(displayKey('Control+Shift+Space',false),'Ctrl + Shift + 空格')
  assert.equal(composing({keyCode:229}),true)
  assert.equal(composing({isComposing:true}),true)
})
test('labels are relative to the calendar day and survive year boundaries', () => {
  assert.match(dayName('2027-01-01','2026-12-31'),/^明天/)
  assert.match(dayName('2027-05-01','2026-12-31'),/^2027年5月1日/)
  assert.equal(dayName('','2026-01-01'),'未排期')
  assert.equal(reminderText({reminderMinutes:0,urgent:true}),'准时响铃')
  assert.equal(reminderText({reminderMinutes:60,urgent:false}),'提前 1 小时提醒')
})
test('edited drafts require a title and a date for reminders', () => {
  const data={title:' 组会 ',date:'2026-12-19',time:'17:30',project:' 教学 ',notes:'备课',deadline:'',reminder:'urgent',minutes:'0'}
  const reviewed=applyEdit({},data)
  assert.equal(reviewed.title,'组会')
  assert.equal(reviewed.urgent,true)
  assert.equal(reviewed.due,'2026-12-19T17:30')
  assert.equal(reviewed.reminderMinutes,0)
  assert.equal(applyEdit(reviewed,{...data,reminder:'none'}).urgent,false)
  for(const patch of [{date:''},{date:'',time:''},{title:' '},{minutes:'1.5'},{minutes:'-1'},{minutes:''}]){
    assert.throws(()=>applyEdit({}, {...data,...patch}))
  }
})
test('custom accent retains contrast in both modes', () => {
  assert.notEqual(accentColors('#ffffff',false).button,'#ffffff')
  assert.notEqual(accentColors('#000000',true).text,'#000000')
  assert.equal(accentColors('url(bad)',true).text,accentColors('#176be4',true).text)
})
test('update progress formats Chinese stages, percentages and mirror fallback labels', () => {
  assert.deepEqual(formatUpdateProgress({stage:'checking',downloaded:0,total:null}),{
    button:'核对版本…',detail:'正在核对版本信息…',percent:null,
  })
  assert.deepEqual(formatUpdateProgress({stage:'downloading',source:'primary',fallback:false,downloaded:3670016,total:8945664}),{
    button:'下载中 41%',detail:'下载中 41%（3.5 MB / 8.5 MB）',percent:41,
  })
  assert.deepEqual(formatUpdateProgress({stage:'downloading',source:'primary',fallback:true,downloaded:1048576,total:8388608}),{
    button:'下载中 13%',detail:'下载中（已启用备用线路） 13%（1.0 MB / 8.0 MB）',percent:13,
  })
  assert.deepEqual(formatUpdateProgress({stage:'downloading',source:'backup',fallback:true,downloaded:8388608,total:8388608}),{
    button:'下载中 99%',detail:'备用线路下载中 99%（8.0 MB / 8.0 MB）',percent:99,
  })
  assert.deepEqual(formatUpdateProgress({stage:'verifying',downloaded:8388608,total:8388608}),{
    button:'验签中…',detail:'下载完成，正在核验数字签名…',percent:100,
  })
  assert.deepEqual(formatUpdateProgress({stage:'installing',downloaded:8388608,total:8388608}),{
    button:'安装中…',detail:'验签通过，正在安装并重启…',percent:100,
  })
})
test('only the configured top-level calendar receives the limited bridge', async () => {
  const src=readFileSync(new URL('../src-tauri/src/bridge.js',import.meta.url),'utf8').replace('__CALENDAR__','https://todo.example')
  for(const [origin,top,allowed] of [['https://todo.example',true,true],['https://todo.example.evil',true,false],
    ['https://todo.example',false,false],['https://api.example',true,false]]) {
    const calls=[]
    const window={addEventListener(){},__TAURI_INTERNALS__:{invoke:async (...req)=>calls.push(req)}}
    window.top=top?window:{}
    runInNewContext(src,{window,document:{addEventListener(){}},location:{origin},setTimeout(){}})
    assert.equal(!!window.meteorDesktop,allowed)
    if(!allowed)continue
    assert.equal(window.opentodoShell.platform,'desktop')
    await window.opentodoShell.scheduleReminders('[]')
    assert.equal(calls.at(-1)[0],'desktop_event')
    assert.equal(calls.at(-1)[1].event.kind,'schedule')
    assert.equal(window.meteorDesktop.install,undefined)
    const browser=window.meteorDesktop.browser
    assert.equal(Object.isFrozen(browser),true)
    await browser.reserve()
    await browser.open(54321,'fixture')
    await browser.close(54321)
    await window.meteorDesktop.authorize('fallback')
    assert.deepEqual(calls.slice(-4).map(([name,{event}])=>[name,{...event}]),[
      ['desktop_event',{kind:'browser-prepare'}],
      ['desktop_event',{kind:'browser-open',port:54321,url:'fixture'}],
      ['desktop_event',{kind:'browser-close',port:54321}],
      ['desktop_event',{kind:'authorize',url:'fallback'}],
    ])
  }
})

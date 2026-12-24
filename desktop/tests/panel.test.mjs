import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import * as model from '../ui/model.js'
import {icon} from '../ui/icons.js'

// Run the actual panel event handlers with a simulated native bridge. The VM
// imports the same helpers as the Tauri page and uses an isolated virtual clock.
const src = readFileSync(new URL('../ui/panel.js', import.meta.url), 'utf8').replace(/^import .*$/gm, '')
const text = '请根据课表安排物理课'
const preview = {source:'ai',ticket:'preview',tasks:[{title:'物理课',due:'2027-01-04T08:00',reminderMinutes:null}]}
async function panel(ai = true) {
  const handlers = {}, commands = [], timers = new Map()
  let seq = 0, now = 0
  const state = {kind:'state',session:'a',online:true,ai,targets:[],labels:[],rows:[],today:'2027-01-01'}
  const listen = (name,fn) => { handlers[name]=fn }
  const root = {addEventListener:listen,querySelector:()=>null,getBoundingClientRect:()=>({height:240})}
  const window = {addEventListener:listen,__TAURI_INTERNALS__:{invoke:async (_name,{action,data})=>{
    if(action==='snapshot') return {kind:'show',page:'capture',state}
    if(action==='command') commands.push(data)
  }}}
  runInNewContext(src,{
    ...model,h:model.clean,icon,window,
    document:{querySelector:q=>q==='#panel'?root:{},documentElement:{dataset:{},style:{setProperty(){}}}},
    matchMedia:()=>({matches:false,addEventListener(){}}),ResizeObserver:class {observe(){}},
    setTimeout:(fn,ms)=>{timers.set(++seq,{fn,at:now+ms});return seq},clearTimeout:id=>timers.delete(id),
  })
  await new Promise(resolve=>setImmediate(resolve))
  const input = value => handlers.input({target:{id:'entry',value,style:{},classList:{contains:()=>false}}})
  input(text)
  return {
    commands,input,html:()=>root.innerHTML,
    click:action=>handlers.click({target:{closest:()=>({dataset:{action}})}}),
    mode:value=>handlers.change({target:{id:'mode',value}}),
    enter:()=>handlers.keydown({key:'Enter',target:{id:'entry'},preventDefault(){}}),
    state:over=>window.meteorPanel({...state,...over}),
    reply:(data,n=0)=>window.meteorPanel({kind:'reply',session:'a',request:commands[n].request,...data}),
    tick(ms){
      const end=now+ms
      for(;;) {
        const next=[...timers].sort(([,a],[,b])=>a.at-b.at)[0]
        if(!next || next[1].at>end) break
        timers.delete(next[0]);now=next[1].at;next[1].fn()
      }
      now=end
    },
  }
}

test('slow AI replies stay pending beyond the job budget and cannot be submitted twice',async()=>{
  const p=await panel()
  p.click('parse')
  assert.match(p.html(),/AI 正在整理/)
  p.tick(48_001)
  assert.match(p.html(),/AI 仍在整理/)
  p.enter(); p.click('parse')
  p.tick(110_000)
  assert.equal(p.commands.length,1)
  assert.match(p.html(),/取消整理/)
  p.reply(preview)
  p.tick(50_000)
  assert.match(p.html(),/确认添加/)
  assert.doesNotMatch(p.html(),/重试|未收到最终结果/)
})

test('a lost reply retains text, guards Enter, and a manual retry rejects the prior result',async()=>{
  const p=await panel()
  p.click('parse'); p.tick(181_000)
  assert.ok(p.html().includes(text))
  assert.match(p.html(),/未收到最终结果.*用量/)
  p.enter()
  assert.equal(p.commands.length,1)
  p.click('parse')
  assert.equal(p.commands.length,2)
  assert.equal(p.commands[1].ai,true)
  assert.equal(p.commands[1].text,text)
  p.reply(preview)
  assert.doesNotMatch(p.html(),/确认添加/)
  p.reply(preview,1)
  assert.match(p.html(),/确认添加/)
})

test('a clarification uses the editable input and never renders a saveable preview',async()=>{
  const p=await panel()
  p.click('parse')
  p.reply({resultKind:'clarify',error:'请粘贴<课表>，或在主窗口补图。'})
  assert.match(p.html(),/role="status">请粘贴&lt;课表&gt;/)
  assert.ok(p.html().includes(text))
  assert.doesNotMatch(p.html(),/确认添加|role="alert"/)
  p.input(text+'，周一 08:00 上物理课')
  p.enter()
  assert.equal(p.commands[1].text,text+'，周一 08:00 上物理课')
  p.reply({resultKind:'clarify',question:'星期几？',tasks:[]},1)
  assert.match(p.html(),/星期几？/)
  assert.equal(p.commands.length,2)
})

test('AI failure or a connection change does not switch an existing draft to local',async()=>{
  const p=await panel()
  p.click('parse')
  p.reply({resultKind:'error',error:'AI 未完成，原文已保留。'})
  p.state({ai:false}); p.click('parse')
  assert.match(p.html(),/AI 整理暂不可用/)
  assert.equal(p.commands.length,1)
  p.state({ai:true}); p.click('parse')
  assert.equal(p.commands[1].ai,true)
  p.reply({...preview,source:'local'},1)
  assert.doesNotMatch(p.html(),/确认添加/)
  p.mode('local'); p.enter()
  assert.equal(p.commands[2].ai,false)
  p.reply({...preview,source:'local'},2)
  assert.match(p.html(),/确认添加/)
})

test('a local draft stays local when a connection appears, and account changes clear pending input',async()=>{
  const p=await panel(false)
  p.state({ai:true}); p.enter()
  assert.equal(p.commands[0].ai,false)
  p.state({session:'b'}); p.reply(preview); p.tick(181_000)
  assert.doesNotMatch(p.html(),/课表|确认添加|重试/)
})

test('stop waiting sends one cancellation, retains text and ignores a late reply',async()=>{
  const p=await panel()
  p.enter(); p.tick(13_000); p.click('revise'); p.reply(preview); p.tick(181_000)
  assert.deepEqual(p.commands.map(c=>c.action),['parse','cancel'])
  assert.ok(p.html().includes(text))
  assert.match(p.html(),/已停止等待/)
  assert.doesNotMatch(p.html(),/确认添加|未收到最终结果/)
})

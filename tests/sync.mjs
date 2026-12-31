import assert from 'node:assert/strict'
import {signature,match} from '../sync.js'
// 合成移动纹理，模拟不同帧率与压缩亮度差。
function pixels(ms,fps,seed=0){
  const t=Math.floor(ms*fps/1000)/fps
  return Array.from({length:640},(_,i)=>i%4===3?255:
    Math.round(120+seed+45*Math.sin((i>>2)*.5+t*6+seed)+41*Math.cos((i>>2)*.31+t*3.5+seed)))
}
function clip(offset,fps,seed=0){
  return Array.from({length:170},(_,i)=>({at:i*100,key:signature(pixels(i*100+offset,fps,seed))}))
}
for(const lag of [-3500,0,700,12300]){
  const result=match(clip(lag,60),clip(0,25))
  assert.equal(result,lag)
}
assert.equal(match(clip(0,60),clip(0,25,3)),null)
const still=Array(40).fill(clip(0,60)[0])
assert.equal(match(still,still),null)
const elements={}
globalThis.document={getElementById:id=>elements[id]??={replaceChildren(){}}}
globalThis.Option=class {}
const tabs=[{id:1,mutedInfo:{muted:false}},{id:2,mutedInfo:{muted:true}}]
let tick,delta=0,frozenId=0,ad=false
// 让面板计时和合成帧共用同一时钟。
Date.now=()=>delta
globalThis.setInterval=f=>tick=f
const pauses=[]
globalThis.chrome={
 tabs:{query:async()=>tabs,get:async id=>tabs[id-1],update:async(id,state)=>tabs[id-1].mutedInfo=state},
 storage:{session:{get:async()=>({}),set:async()=>{},remove:async()=>{}}},
 scripting:{executeScript:async({target,args})=>{
   if(args[0])pauses.push([target.tabId,args[0]])
   const english=target.tabId===2
   const time=target.tabId===frozenId?0:delta+(english?500:0)
   const frame=pixels(time,english?25:60)
   // 不同广告使用不同空间纹理，单独改变周期波形的相位可能等同于时间平移。
   if(english&&ad)frame.reverse()
   return [{frameId:0,result:{pixels:frame,at:delta,rate:1}}]
 }}
}
await import('../panel.js')
elements.cn.value='1'
elements.en.value='2'
await elements.start.onclick()
const mute=()=>tabs.map(t=>t.mutedInfo.muted)
assert.deepEqual(mute(),[true,false])
const states=[]
for(let i=0;i<45&&!pauses.length;i++){
  delta=i*100
  tick()
  await new Promise(setImmediate)
  states.push(elements.status.textContent)
}
for(const label of ['采集 1/16','搜索相同镜头','核验 1/3','调整后复核']){
  assert.ok(states.some(s=>s.includes(label)),label)
}
async function advance(n){
  for(let i=0;i<n;i++){
    delta+=100
    tick()
    await new Promise(setImmediate)
  }
}
frozenId=2
await advance(48)
assert.match(elements.hint.textContent,/切到英文标签页/)
assert.match(elements.feeds.textContent,/静止 4 秒/)
assert.match(elements.clock.textContent,/本轮 4 秒/)
frozenId=0
ad=true
await advance(210)
assert.match(elements.status.textContent,/搜索相同镜头/)
assert.match(elements.hint.textContent,/超过 15 秒/)
assert.match(elements.feeds.textContent,/可比对 15.0 秒/)

assert.deepEqual(pauses,[[2,.5]])
await elements.stop.onclick()
assert.deepEqual(mute(),[false,true])

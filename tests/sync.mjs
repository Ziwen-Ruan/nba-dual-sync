import assert from 'node:assert/strict'
import {policy} from '../policy.js'
for(const sign of [-1,1]){
  assert.equal(policy(sign*49).mode,'aligned')
  assert.deepEqual(policy(sign*50),{mode:'small',required:3})
  assert.deepEqual(policy(sign*500),{mode:'small',required:3})
  assert.deepEqual(policy(sign*501),{mode:'large',required:2})
}
import {signature,match} from '../sync.js'
// 合成移动纹理，模拟不同帧率与压缩亮度差。
function pixels(ms,fps,seed=0,repeat=false){
  const t=Math.floor(ms*fps/1000)/fps
  return Array.from({length:640},(_,i)=>i%4===3?255:
    Math.round(120+seed+45*Math.sin((i>>2)*.5+t*6+seed)+41*Math.cos((i>>2)*.31+t*3.5+seed)+(repeat?0:23*Math.sin((i>>2)*.17+t*2.27+seed))))
}
function clip(offset,fps,seed=0,repeat=false){
  return Array.from({length:680},(_,i)=>({at:i*25,key:signature(pixels(i*25+offset,fps,seed,repeat))}))
}
assert.equal(match(clip(0,60,0,true),clip(0,25,0,true)),null)
for(const lag of [-3500,-100,-75,0,75,100,700,12300]){
  const result=match(clip(lag,60),clip(0,25))
  assert.ok(result!==null&&Math.abs(result-lag)<=25,JSON.stringify({result,lag}))
}
assert.equal(match(clip(0,60),clip(0,25,3)),null)
const still=Array(80).fill(clip(0,60)[0])
assert.equal(match(still,still),null)
const elements={}
globalThis.document={getElementById:id=>elements[id]??={replaceChildren(){}}}
globalThis.Option=class {}
const tabs=[{id:1,mutedInfo:{muted:false}},{id:2,mutedInfo:{muted:true}}]
let offset=500, reads=0, changed=false, unavailable=false
let tick,delta=0,frozenId=0,ad=false
// 让面板计时和合成帧共用同一时钟。
Date.now=()=>delta
globalThis.setInterval=(f,ms)=>{assert.equal(ms,25);tick=f}
const pauses=[]
const manifest=JSON.parse((await import('node:fs')).readFileSync(new URL('../manifest.json',import.meta.url),'utf8'))
globalThis.chrome={
 runtime:{getManifest:()=>manifest},
 tabs:{query:async()=>tabs,get:async id=>tabs[id-1],update:async(id,state)=>tabs[id-1].mutedInfo=state},
 storage:{session:{get:async()=>({}),set:async()=>{},remove:async()=>{}}},
 scripting:{executeScript:async({target,args})=>{
   if(args[0])pauses.push([target.tabId,args[0]])
   if(args[2])return [{frameId:0,result:{changed,unavailable}}]
   if(args[1])reads++
   const english=target.tabId===2
   const time=target.tabId===frozenId?0:delta+(english?offset:0)
   const frame=pixels(time,english?25:60)
   // 不同广告使用不同空间纹理，单独改变周期波形的相位可能等同于时间平移。
   if(english&&ad)frame.reverse()
   return [{frameId:0,result:{pixels:frame,at:delta,rate:1}}]
 }}
}
await import('../panel.js')
assert.equal(elements.meta.textContent,'v'+manifest.version+' · 作者 Ziwen')
elements.cn.value='1'
elements.en.value='2'
await elements.start.onclick()
assert.equal(elements.hint.textContent,'请保持此窗口打开，无需切换直播标签页。')
const mute=()=>tabs.map(t=>t.mutedInfo.muted)
assert.deepEqual(mute(),[true,false])
const states=[]
for(let i=0;i<180&&!pauses.length;i++){
  delta=i*25
  tick()
  await new Promise(setImmediate)
  states.push(elements.status.textContent)
}
for(const label of ['采集 1/64','搜索相同镜头','核验 1/3','调整后复核']){
  assert.ok(states.some(s=>s.includes(label)),label)
}
async function advance(n){
  for(let i=0;i<n*4;i++){
    delta+=25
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

function verifyPauses(expected){
  assert.equal(pauses.length,expected.length)
  expected.forEach(([tab,ms],i)=>{
    assert.equal(pauses[i][0],tab)
    assert.ok(Math.abs(pauses[i][1]*1000-ms)<=25)
  })
}
verifyPauses([[2,500]])
// 首次同步后持续核验五秒，之后不再高频读取画面。
ad=false
offset=25
await elements.retry.onclick()
await advance(40)
assert.match(elements.syncState.textContent,/已同步 · 持续核验中/)
assert.match(elements.hint.textContent,/确认稳定性/)
await advance(50)
assert.match(elements.feeds.textContent,/下次画面复核/)
const before=reads
await advance(270)
assert.equal(reads,before)
await advance(30)
assert.ok(reads>before)
assert.match(elements.status.textContent,/定时复核/)
await advance(85)
assert.match(elements.feeds.textContent,/下次画面复核/)
const periodicReads=reads
await advance(180)
assert.equal(reads,periodicReads)
await advance(30)
assert.ok(reads>periodicReads)
await advance(45)
changed=true
await advance(10)
changed=false
assert.match(elements.status.textContent,/播放变化后复核/)
await advance(90)
unavailable=true
await advance(10)
assert.match(elements.status.textContent,/暂停或缓冲/)
unavailable=false
offset=900
await advance(10)
assert.match(elements.status.textContent,/播放变化后复核/)
const trace=[]
for(let i=0;i<50&&pauses.length===1;i++){
  await advance(1)
  trace.push(elements.status.textContent)
}
assert.ok(trace.some(s=>s.includes('核验 1/2')))
verifyPauses([[2,500],[2,900]])
offset=-100
await elements.retry.onclick()
await advance(40)
verifyPauses([[2,500],[2,900],[1,100]])
await elements.stop.onclick()
assert.equal(elements.syncState.textContent,'')
assert.deepEqual(mute(),[false,true])

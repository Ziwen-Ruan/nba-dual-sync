import assert from 'node:assert/strict'
import {gap,correction} from '../sync.js'
// 合成样本，两路时间原点相差 100 秒，采样相差 200 毫秒。
assert.equal(gap([{time:110,at:1000},{time:10.2,at:1200}]),100)
assert.deepEqual(correction(.6),[0,.6])
assert.deepEqual(correction(-2),[1,1])
assert.equal(correction(.2),null)
assert.throws(()=>correction(4))
const elements={}
globalThis.document={getElementById:id=>elements[id]??={replaceChildren(){}}}
globalThis.Option=class {}
const tabs=[{id:1,mutedInfo:{muted:false}},{id:2,mutedInfo:{muted:true}}]
let tick,delta=0
globalThis.setInterval=f=>tick=f
const pauses=[]
globalThis.chrome={
 tabs:{query:async()=>tabs,get:async id=>tabs[id-1],update:async(id,state)=>tabs[id-1].mutedInfo=state},
 storage:{session:{get:async()=>({}),set:async()=>{},remove:async()=>{}}},
 scripting:{executeScript:async({target,args})=>{
   if(args[0])pauses.push([target.tabId,args[0]])
   return [{frameId:0,result:{time:target.tabId===1?100+delta:0,at:0,rate:1}}]
 }}
}
await import('../panel.js')
elements.cn.value='1'
elements.en.value='2'
await elements.start.onclick()
const mute=()=>tabs.map(t=>t.mutedInfo.muted)
assert.deepEqual(mute(),[true,false])
await elements.lock.onclick()
delta=-.5
tick()
await new Promise(setImmediate)
assert.deepEqual(pauses,[])
tick()
await new Promise(setImmediate)
assert.deepEqual(pauses,[[2,.5]])
await elements.stop.onclick()
assert.deepEqual(mute(),[false,true])

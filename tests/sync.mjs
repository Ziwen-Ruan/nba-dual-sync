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
let tick,delta=0
globalThis.setInterval=f=>tick=f
const pauses=[]
globalThis.chrome={
 tabs:{query:async()=>tabs,get:async id=>tabs[id-1],update:async(id,state)=>tabs[id-1].mutedInfo=state},
 storage:{session:{get:async()=>({}),set:async()=>{},remove:async()=>{}}},
 scripting:{executeScript:async({target,args})=>{
   if(args[0])pauses.push([target.tabId,args[0]])
   return [{frameId:0,result:{pixels:pixels(delta+(target.tabId===2?500:0),target.tabId===2?25:60),at:delta,rate:1}}]
 }}
}
await import('../panel.js')
elements.cn.value='1'
elements.en.value='2'
await elements.start.onclick()
const mute=()=>tabs.map(t=>t.mutedInfo.muted)
assert.deepEqual(mute(),[true,false])
for(let i=0;i<45&&!pauses.length;i++){
  delta=i*100
  tick()
  await new Promise(setImmediate)
}
assert.deepEqual(pauses,[[2,.5]])
await elements.stop.onclick()
assert.deepEqual(mute(),[false,true])

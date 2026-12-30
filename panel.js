import {gap,correction} from './sync.js'
const el=id=>document.getElementById(id)
const show=text=>el('status').textContent=text
let pair, baseline, busy=false, previous=0

async function refresh(){
  const tabs=await chrome.tabs.query({url:'https://*.qq.com/*'})
  for(const [i,id] of ['cn','en'].entries()){
    const select=el(id)
    select.replaceChildren(...tabs.map(t=>new Option(
      '窗口 '+t.windowId+' · 第 '+(t.index+1)+' 页 '+t.title,t.id)))
    select.selectedIndex=i<tabs.length?i:0
  }
}
async function video(index,seconds=0){
  const tabId=pair[index].id
  const results=await chrome.scripting.executeScript({
    target:seconds?{tabId,frameIds:[pair[index].frame]}:{tabId,allFrames:true},args:[seconds],
    func:async (delay)=>{
      const v=[...document.querySelectorAll('video')]
        .filter(v=>!v.paused&&!v.ended&&v.readyState>=3)
        .sort((a,b)=>b.clientWidth*b.clientHeight-a.clientWidth*a.clientHeight)[0]
      if(!v) return null
      if(delay){
        v.pause()
        await new Promise(resolve=>setTimeout(resolve,delay*1000))
        try{await v.play()}catch{return {error:true}}
      }
      return {time:v.currentTime,at:Date.now(),area:v.clientWidth*v.clientHeight,
        silent:v.muted||!v.volume,rate:v.playbackRate}
    }
  })
  const best=results.filter(r=>r.result).sort((a,b)=>b.result.area-a.result.area)[0]
  if(!best||best.result.error) throw Error('请确认两页均在播放，必要时手动恢复播放再连接')
  pair[index].frame=best.frameId
  if(index===1&&best.result.silent) throw Error('请先在英文播放器打开声音')
  if(best.result.rate!==1) throw Error('请将两路都设为正常速度')
  return best.result
}
async function measure(){
  return gap(await Promise.all([video(0),video(1)]))
}
function render(){
  for(const id of ['cn','en','refresh','start']) el(id).disabled=!!pair
  for(const id of ['picture','sound','lock','stop']) el(id).disabled=!pair
}
async function run(fn){
  if(busy)return
  busy=true
  try{await fn()}catch(e){baseline=undefined;show(e.message+' · 自动同步已停')}
  finally{busy=false;render()}
}
async function stop(){
  baseline=undefined
  for(const t of pair){
    const tab=await chrome.tabs.get(t.id).catch(()=>null)
    if(tab) await chrome.tabs.update(t.id,{muted:t.muted})
  }
  pair=null
  await chrome.storage.session.remove('pair')
  show('已恢复原来的标签页静音设置')
}
el('refresh').onclick=()=>run(refresh)
el('stop').onclick=()=>run(stop)
el('start').onclick=()=>run(async()=>{
  const ids=['cn','en'].map(id=>Number(el(id).value))
  if(!ids.every(Boolean)||ids[0]===ids[1])throw Error('请选择两个不同的标签页')
  pair=await Promise.all(ids.map(async id=>({id,muted:(await chrome.tabs.get(id)).mutedInfo.muted})))
  try{
    await measure()
    await chrome.storage.session.set({pair})
    for(const [i,t] of pair.entries())await chrome.tabs.update(t.id,{muted:i===0})
    show('已连接，请手动对齐后开启保持同步')
  }catch(e){await stop();throw e}
})
for(const [i,id] of ['picture','sound'].entries()){
  el(id).onclick=()=>run(async()=>{
    baseline=undefined
    show('正在暂停领先的一路…')
    await video(i,Number(el('delay').value))
    show('已恢复播放，对齐后请点击保持同步')
  })
}
el('lock').onclick=()=>run(async()=>{
  baseline=await measure()
  previous=0
  show('已记录同步点，请保持控制窗打开')
})
await refresh()
pair=(await chrome.storage.session.get('pair')).pair
if(pair){
  el('cn').value=pair[0].id
  el('en').value=pair[1].id
  show('已找回上次连接，请重新确认同步点或断开')
}
render()
setInterval(()=>{
  if(baseline===undefined)return
  run(async()=>{
    const delta=await measure()-baseline
    const fix=correction(delta)
    show('相对偏差 '+delta.toFixed(2)+' 秒 · 正值表示画面领先')
    // 连续两次同方向超限才调整，避免瞬时抖动造成频繁暂停。
    if(fix&&previous*delta>0){
      previous=0
      await video(...fix)
    }else previous=fix?delta:0
  })
},2000)

import {signature,match} from './sync.js'
const el=id=>document.getElementById(id)
const show=text=>el('status').textContent=text
let pair, busy=false, previous, active=false, streams=[]
let history=[[],[]], confirmations=0
const names=['中文','英文']
const normal='保持控制窗打开，两路正常播放时无需切换标签页。'
let started, lastChange, count, phase, stalled
function reset(){
  lastChange=[null,null]
  stalled=false
  count=0
  el('clock').textContent=''
  el('feeds').textContent=''
  el('hint').textContent=normal
  history=[[],[]]
  previous=undefined
  confirmations=0
}

async function refresh(){
  const tabs=await chrome.tabs.query({url:'https://*.qq.com/*'})
  for(const [i,id] of ['cn','en'].entries()){
    const select=el(id)
    select.replaceChildren(...tabs.map(t=>new Option(
      '窗口 '+t.windowId+' · 第 '+(t.index+1)+' 页 '+t.title,t.id)))
    select.selectedIndex=i<tabs.length?i:0
  }
}
async function video(index,seconds=0,read=false){
  const tabId=pair[index].id
  const results=await chrome.scripting.executeScript({
    target:seconds||read?{tabId,frameIds:[pair[index].frame]}:{tabId,allFrames:true},args:[seconds,read],
    func:async (delay,sample)=>{
      const v=[...document.querySelectorAll('video')]
        .filter(v=>!v.paused&&!v.ended&&v.readyState>=3)
        .sort((a,b)=>b.clientWidth*b.clientHeight-a.clientWidth*a.clientHeight)[0]
      if(!v) return null
      if(sample){
        try{
          const canvas=globalThis.nbaSyncCanvas??=document.createElement('canvas')
          if(canvas.width!==16){canvas.width=16;canvas.height=10}
          const ctx=canvas.getContext('2d',{willReadFrequently:true})
          const w=v.videoWidth,h=v.videoHeight
          const at=Date.now()
          ctx.drawImage(v,w*.12,h*.12,w*.76,h*.68,0,0,16,10)
          return {at,pixels:Array.from(ctx.getImageData(0,0,16,10).data)}
        }catch{return {blocked:true}}
      }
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
  if(!best||best.result.error) throw Error('请切到'+names[index]+'标签页确认播放，待缓冲结束后再试')
  pair[index].frame=best.frameId
  if(read)return best.result
  if(index===1&&best.result.silent) throw Error('请先在英文播放器打开声音')
  if(best.result.rate!==1) throw Error('请将两路都设为正常速度')
  return best.result
}
function render(){
  for(const id of ['cn','en','refresh','start']) el(id).disabled=!!pair
  for(const id of ['retry','stop','share']) el(id).disabled=!pair
}
async function run(fn){
  if(busy)return
  busy=true
  try{await fn()}catch(e){active=false;reset();show(e.message+' · 自动同步已停')}
  finally{busy=false;render()}
}
async function stop(){
  active=false
  release()
  reset()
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
  show('正在检查两路播放器…')
  const ids=['cn','en'].map(id=>Number(el(id).value))
  if(!ids.every(Boolean)||ids[0]===ids[1])throw Error('请选择两个不同的标签页')
  pair=await Promise.all(ids.map(async id=>({id,muted:(await chrome.tabs.get(id)).mutedInfo.muted})))
  try{
    await Promise.all([video(0),video(1)])
    await chrome.storage.session.set({pair})
    for(const [i,t] of pair.entries())await chrome.tabs.update(t.id,{muted:i===0})
    begin()
  }catch(e){await stop();throw e}
})

function begin(label='首次匹配'){
  reset()
  active=true
  phase=label
  started=Date.now()
  show(phase+' · 正在采集 0/16 帧')
}
function release(){
  for(const v of streams)v.srcObject.getTracks().forEach(t=>t.stop())
  streams=[]
}
el('retry').onclick=()=>run(async()=>{
  await Promise.all([video(0),video(1)])
  begin()
})
// 跨域视频禁止读取像素时，通过浏览器授权的标签页共享获取画面。
el('share').onclick=()=>run(async()=>{
  active=false
  reset()
  if(streams.length===2)release()
  const stream=await navigator.mediaDevices.getDisplayMedia({
    video:{displaySurface:'browser',frameRate:12},audio:false,monitorTypeSurfaces:'exclude'
  })
  const track=stream.getVideoTracks()[0]
  if(track.getSettings().displaySurface!=='browser'){
    track.stop()
    throw Error('请选择 Chrome 标签页')
  }
  const v=document.createElement('video')
  v.muted=true
  v.srcObject=stream
  streams.push(v)
  await v.play()
  if(streams.length===1)show('请再次点击共享，选择英文标签页')
  else begin()
})
async function sample(i){
  if(!streams.length)return video(i,0,true)
  const v=streams[i]
  if(!v||v.srcObject.getVideoTracks()[0].readyState!=='live')throw Error('请完成两路共享')
  const canvas=v.canvas??=document.createElement('canvas')
  if(canvas.width!==16){canvas.width=16;canvas.height=10}
  const ctx=canvas.getContext('2d',{willReadFrequently:true})
  const w=v.videoWidth,h=v.videoHeight,at=Date.now()
  ctx.drawImage(v,w*.12,h*.12,w*.76,h*.68,0,0,16,10)
  return {at,pixels:ctx.getImageData(0,0,16,10).data}
}
await refresh()
pair=(await chrome.storage.session.get('pair')).pair
if(pair){
  el('cn').value=pair[0].id
  el('en').value=pair[1].id
  show('已找回上次连接，请点击重新匹配或断开')
}
render()

setInterval(()=>{
  if(!active)return
  run(async()=>{
    const frames=await Promise.all([sample(0),sample(1)])
    if(frames.some(f=>f.blocked))throw Error('播放器限制读帧，请依次共享中文、英文标签页')
    count++
    frames.forEach(({at,pixels},i)=>{
      const key=signature(pixels)
      const last=history[i].at(-1)
      // 读帧成功也可能反复读到同一张图，单独记录每路实际画面的变化。
      if(!last||key.some((v,j)=>v!==last.key[j]))lastChange[i]=at
      history[i].push({at,key})
      if(history[i].length>180)history[i].shift()
    })
    const now=Date.now()
    const elapsed=Math.floor((now-started)/1000)
    const still=lastChange.map(t=>Math.floor((now-t)/1000))
    const frozen=names.filter((_,i)=>still[i]>=4)
    if(count>=16 && count%4 && count<180 && !frozen.length)return
    el('clock').textContent='本轮 '+elapsed+' 秒'
    el('feeds').textContent=names.map((name,i)=>name+' '+count+' 帧'+
      (still[i]>=4?' · 静止 '+still[i]+' 秒':'')).join('　/　')
    if(frozen.length){
      stalled=true
      show('等待'+frozen.join('、')+'画面变化')
      el('hint').textContent='若比赛仍在进行，请切到'+frozen.join('、')+'标签页检查播放。若离开就停，可将两页分到两个可见窗口。画面恢复后会自动继续。'
      return
    }
    // 停滞期间的旧帧不能用于恢复后的纠偏。
    if(stalled){
      begin('恢复后匹配')
      return
    }
    el('hint').textContent=normal
    if(count<16){
      show(phase+' · 正在采集 '+count+'/16 帧')
      return
    }
    const ms=match(...history)
    if(ms===null){
      previous=undefined
      confirmations=0
      const span=Math.min(15,...history.map(h=>(h.at(-1).at-h[15].at)/1000))
      show(phase+' · 搜索相同镜头')
      el('feeds').textContent+=' · 可比对 '+Math.max(0,span).toFixed(1)+' 秒时差'
      if(elapsed>=20)el('hint').textContent='仍在搜索。广告或回放不同可等待比赛恢复。若一直无结果，请检查是否同场、时差是否超过 15 秒，或尝试共享。'
      return
    }
    confirmations=Math.abs(previous-ms)<130?confirmations+1:1
    previous=ms
    const lead=ms===0?'两路同时':(ms>0?'中文':'英文')+'领先约 '+(Math.abs(ms)/1000).toFixed(2)+' 秒'
    if(confirmations<3){
      show(lead+' · 核验 '+confirmations+'/3')
      return
    }
    if(Math.abs(ms)<180){
      phase='持续复核'
      show('画面已对齐 · 估计偏差 '+Math.abs(ms)+' 毫秒 · 持续比对中')
      return
    }
    show(lead+' · 正在暂停领先一路')
    el('hint').textContent='即将自动恢复播放并复核，无需切换标签页。'
    await video(ms>0?0:1,Math.abs(ms)/1000)
    begin('调整后复核')
  })
},100)

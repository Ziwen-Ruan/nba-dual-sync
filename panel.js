import {policy,stabilityMs,intervalMs} from './policy.js'
import {signature,match} from './sync.js'
const el=id=>document.getElementById(id)
const {version,author}=chrome.runtime.getManifest()
el('meta').textContent='v'+version+' · 作者 '+author
const show=text=>el('status').textContent=text
let pair, busy=false, previous, active=false, streams=[]
let history=[[],[]], confirmations=0
const names=['中文','英文']
const normal='请保持此窗口打开，无需切换直播标签页。'
let started, lastChange, count, phase, stalled
let stableSince, nextCheck, lastProbe, waiting, synced
function reset(){
  stableSince=nextCheck=undefined
  lastProbe=-Infinity
  waiting=false
  synced=false
  el('syncState').textContent=''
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
async function video(index,seconds=0,read=false,probe=false){
  const tabId=pair[index].id
  const results=await chrome.scripting.executeScript({
    target:seconds||read||probe?{tabId,frameIds:[pair[index].frame]}:{tabId,allFrames:true},args:[seconds,read,probe],
    func:async (delay,sample,probeOnly)=>{
      const v=[...document.querySelectorAll('video')]
        .filter(v=>!v.paused&&!v.ended&&v.readyState>=3)
        .sort((a,b)=>b.clientWidth*b.clientHeight-a.clientWidth*a.clientHeight)[0]
      if(!v)return sample||probeOnly?{unavailable:true}:null
      // 页面内仅记录事件标记，即使缓冲在两次状态检查之间结束也能发现。
      if(!v.nbaSyncObserver){
        v.nbaSyncObserver={changed:false}
        for(const event of ['pause','waiting','seeking','emptied']){
          v.addEventListener(event,()=>{v.nbaSyncObserver.changed=true})
        }
      }
      const changed=v.nbaSyncObserver.changed
      v.nbaSyncObserver.changed=false
      if(probeOnly)return {changed}
      if(sample&&changed)return {changed:true}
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
  if(read||probe)return best.result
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
  const reviewing=synced&&label!=='首次匹配'
  reset()
  synced=reviewing
  if(synced)el('syncState').textContent='首次同步已完成 · 正在重新核验'
  active=true
  phase=label
  started=Date.now()
  show(phase+' · 正在采集 0/64 帧')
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
    video:{displaySurface:'browser',frameRate:40},audio:false,monitorTypeSurfaces:'exclude'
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

function playbackInterrupted(results){
  const missing=names.filter((_,i)=>results[i].unavailable)
  if(missing.length){
    if(!waiting)begin('播放恢复后复核')
    waiting=true
    lastProbe=Date.now()
    show(missing.join('、')+'暂停或缓冲中')
    el('hint').textContent='播放恢复后会自动复核。若长时间未恢复，请切到对应标签页检查。'
    return true
  }
  if(waiting||results.some(r=>r.changed)){
    begin('播放变化后复核')
    return true
  }
  return false
}

function aligned(ms,now){
  synced=true
  el('syncState').textContent='已同步 · 持续核验中'
  stableSince??=now
  // 正常定时复核从本轮开始计时，避免每轮把采样时间叠加到 30 秒间隔。
  const periodic=phase==='定时复核'&&now-started<intervalMs
  const remaining=periodic?0:stabilityMs-(now-stableSince)
  show('估计偏差 '+Math.abs(ms)+' 毫秒')
  if(remaining>0){
    el('hint').textContent='正在确认稳定性，还需约 '+Math.ceil(remaining/1000)+' 秒。无需切换标签页。'
    return
  }
  nextCheck=(periodic?started:now)+intervalMs
  lastProbe=now
  history=[[],[]]
  countdown(now)
  el('clock').textContent=''
  el('hint').textContent=normal
}

function countdown(now){
  el('feeds').textContent='播放状态监测中 · 下次画面复核约 '+Math.ceil((nextCheck-now)/1000)+' 秒后'
}

setInterval(()=>{
  if(!active||busy)return
  const time=Date.now()
  // 稳定期停止画面取样，仅每秒读取播放器事件标记。
  if((waiting||nextCheck)&&time-lastProbe<1000&&!(nextCheck&&time>=nextCheck))return
  run(async()=>{
    if((waiting||nextCheck||streams.length)&&time-lastProbe>=1000){
      lastProbe=time
      const states=await Promise.all([0,1].map(i=>video(i,0,false,true)))
      if(playbackInterrupted(states))return
    }
    if(nextCheck){
      if(time<nextCheck){
        countdown(time)
        return
      }
      begin('定时复核')
    }
    const frames=await Promise.all([sample(0),sample(1)])
    if(playbackInterrupted(frames))return
    if(frames.some(f=>f.blocked))throw Error('播放器限制读帧，请依次共享中文、英文标签页')
    count++
    frames.forEach(({at,pixels},i)=>{
      const key=signature(pixels)
      const last=history[i].at(-1)
      // 读帧成功也可能反复读到同一张图，单独记录每路实际画面的变化。
      if(!last||key.some((v,j)=>v!==last.key[j]))lastChange[i]=at
      history[i].push({at,key})
      if(history[i].length>720)history[i].shift()
    })
    const now=Date.now()
    const elapsed=Math.floor((now-started)/1000)
    const still=lastChange.map(t=>Math.floor((now-t)/1000))
    const frozen=names.filter((_,i)=>still[i]>=4)
    if(count>=64 && count%16 && !frozen.length)return
    el('clock').textContent='本轮 '+elapsed+' 秒'
    el('feeds').textContent=names.map((name,i)=>name+' '+count+' 帧'+
      (still[i]>=4?' · 静止 '+still[i]+' 秒':'')).join('　/　')
    if(frozen.length){
      stableSince=undefined
      if(synced)el('syncState').textContent='首次同步已完成 · 等待画面恢复'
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
    if(count<64){
      show(phase+' · 正在采集 '+count+'/64 帧')
      return
    }
    const ms=match(...history)
    if(ms===null){
      stableSince=undefined
      if(synced)el('syncState').textContent='首次同步已完成 · 等待相同镜头'
      previous=undefined
      confirmations=0
      const span=Math.min(15,...history.map(h=>(h.at(-1).at-h[63].at)/1000))
      show(phase+' · 搜索相同镜头')
      el('feeds').textContent+=' · 可比对 '+Math.max(0,span).toFixed(1)+' 秒时差'
      if(synced)el('hint').textContent='暂未匹配，可能正在播放不同广告。找到共同画面前不会纠偏。'
      if(elapsed>=20)el('hint').textContent='仍在搜索。广告或回放不同可等待比赛恢复。若一直无结果，请检查是否同场、时差是否超过 15 秒，或尝试共享。'
      return
    }
    const {mode,required}=policy(ms)
    // 不把容忍区间内的样本计入纠偏次数，也不混用不同方向的偏差。
    const consistent=previous!==undefined&&policy(previous).mode===mode&&
      (mode==='aligned'||(Math.sign(previous)===Math.sign(ms)&&Math.abs(previous-ms)<50))
    confirmations=consistent?confirmations+1:1
    previous=ms
    if(mode!=='aligned'){
      stableSince=undefined
      if(synced)el('syncState').textContent='首次同步已完成 · 检测到偏差'
    }
    const lead=ms===0?'两路同时':(ms>0?'中文':'英文')+'领先约 '+(Math.abs(ms)/1000).toFixed(2)+' 秒'
    if(confirmations<required){
      show(lead+' · 核验 '+confirmations+'/'+required)
      return
    }
    if(mode==='aligned'){
      aligned(ms,now)
      return
    }
    show(lead+' · 正在暂停领先一路')
    el('hint').textContent='即将自动恢复播放并复核，无需切换标签页。'
    await video(ms>0?0:1,Math.abs(ms)/1000)
    begin('调整后复核')
  })
},25)

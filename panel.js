import {signature,match} from './sync.js'
const el=id=>document.getElementById(id)
const show=text=>el('status').textContent=text
let pair, busy=false, previous, active=false, streams=[]
let history=[[],[]], confirmations=0
function reset(){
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
  if(!best||best.result.error) throw Error('请确认两页均在播放，必要时手动恢复播放再连接')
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
  try{await fn()}catch(e){active=false;show(e.message+' · 自动同步已停')}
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

function begin(){
  reset()
  active=true
  show('正在比对两路画面…')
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
    frames.forEach(({at,pixels},i)=>{
      history[i].push({at,key:signature(pixels)})
      if(history[i].length>180)history[i].shift()
    })
    const n=history[0].length
    if(n%4 && n<180)return
    const ms=match(...history)
    if(ms===null){
      previous=undefined
      confirmations=0
      show('寻找相同镜头中，未确认前不会暂停。若长时间无结果，请检查两路画面或使用共享。')
      return
    }
    confirmations=Math.abs(previous-ms)<130?confirmations+1:1
    previous=ms
    if(confirmations<3)return
    if(Math.abs(ms)<180){
      show('画面已对齐 · 估计偏差 '+Math.abs(ms)+' 毫秒 · 持续比对中')
      return
    }
    show((ms>0?'中文':'英文')+'领先约 '+(Math.abs(ms)/1000).toFixed(2)+' 秒，正在暂停追齐…')
    await video(ms>0?0:1,Math.abs(ms)/1000)
    begin()
  })
},100)

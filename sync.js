// 只使用中央区域的亮度分布，避开角标和底部字幕。消除整体亮度差异。
export function signature(rgba){
  const out=[]
  let sum=0
  for(let i=0;i<rgba.length;i+=4){
    const y=(rgba[i]+2*rgba[i+1]+rgba[i+2])/4
    sum+=y
    out.push(y)
  }
  return out.map(y=>Math.round(y-sum/out.length))
}
function distance(a,b){
  let total=0
  for(let i=0;i<a.length;i++)total+=Math.abs(a[i]-b[i])
  return total/a.length
}
// 正数表示中文领先。用落后一路最近的画面，在另一路历史中寻找同一段动作。
export function match(a,b){
  if(Math.min(a.length,b.length)<64)return null
  const candidates=[]
  for(const [recent,history,sign] of [[b,a,1],[a,b,-1]]){
    const clip=recent.slice(-64)
    // 后台调度可能放慢采样，按实际时间戳匹配，遇到长间断则等待新镜头。
    if(clip.some((f,i)=>i>0&&f.at-clip[i-1].at>250))continue
    const motion=clip.reduce((s,f)=>s+distance(f.key,clip[0].key),0)/clip.length
    if(motion<5)continue
    for(let end=63;end<history.length;end++){
      const lag=clip.at(-1).at-history[end].at
      if(lag < -60 || lag>15000)continue
      let j=end,total=0,count=0
      const offsets=[]
      for(let i=63;i>=0;i--){
        const target=clip[i].at-lag
        while(j>0&&Math.abs(history[j-1].at-target)<Math.abs(history[j].at-target))j--
        if(Math.abs(history[j].at-target)>30)continue
        // 总分已超过可信上限时省去像素运算，仍保留时间点用于排除重复镜头。
        if(total<=64*15)total+=distance(clip[i].key,history[j].key)
        offsets.push(sign*(clip[i].at-history[j].at))
        count++
      }
      if(count>=56)candidates.push({ms:offsets.sort((x,y)=>x-y)[count>>1],score:total/count})
    }
  }
  candidates.sort((x,y)=>x.score-y.score)
  const best=candidates[0]
  if(!best||best.score>10)return null
  // 重复镜头可能对应多个时间点，无法区分时继续观察。
  const other=candidates.find(c=>Math.abs(c.ms-best.ms)>260)
  return other&&other.score>best.score*1.35+1 ? best.ms : null
}

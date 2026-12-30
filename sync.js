// 两路直播的时间原点可能不同，只比较人工对齐之后的相对进度。
export function gap([a,b]){
  return a.time-b.time+(b.at-a.at)/1000
}
export function correction(delta){
  if(Math.abs(delta)>3) throw Error('偏差超过 3 秒，请检查广告或直播跳转并重新校准')
  if(Math.abs(delta)<0.35) return null
  return [delta>0?0:1,Math.min(Math.abs(delta),1)]
}

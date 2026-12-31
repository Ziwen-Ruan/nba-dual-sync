// 轻微抖动不打断观看。大偏差也至少复核一次，以免单次误判打断直播。
export function policy(ms){
  const offset=Math.abs(ms)
  if(offset<200)return {mode:'aligned',required:3}
  if(offset<=500)return {mode:'small',required:3}
  return {mode:'large',required:2}
}
export const stabilityMs=5000
export const intervalMs=30000

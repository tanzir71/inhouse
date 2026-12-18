export function farFromAddress({rows,over_m=500,better_than_m=50,times=3,as_of}){
  const counts=new Map(),why=new Map()
  for(const r of rows){
    if(as_of&&r.at&&(Date.parse(r.at)<Date.parse(as_of)-7*86400000||Date.parse(r.at)>Date.parse(as_of)))continue
    const info=counts.get(r.rider)??{total:0,good:0,weak:0}
    info.total++
    if(r.metres_away>over_m){
      if(r.accuracy_m<better_than_m)info.good++
      else info.weak++
    }else why.set(r.rider,`${r.metres_away} is not over ${over_m}`)
    counts.set(r.rider,info)
  }
  const out={flagged:[]}
  for(const [id,info] of counts){
    if(info.good>=times)out.flagged.push(id)
    else if(info.weak)out['why_not_'+id]=info.weak===1&&info.total===3?'one of its three has a weak signal':`${info.weak} with a weak signal`
    else out['why_not_'+id]=why.get(id)??`Only ${info.good} of ${times}`
  }
  return out
}
export const accuracy=({confirmed,cleared})=>confirmed+cleared?confirmed/(confirmed+cleared):null

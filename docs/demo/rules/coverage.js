export function coverage({planned,visited}){
  return {missed:planned-visited,percent:planned?Math.round(visited*100/planned):0}
}
export const countsVisit=({complete,rejected,required=[],answers})=>Boolean(complete&&!rejected&&required.every(key=>answers?.[key]!=null&&answers[key]!==''))
export const checkIn=({metres,accuracy})=>({marked:metres>100||accuracy>50,far:metres>100,weak:accuracy>50})
export function planCatchup(shops,people,distance){
  const assignments=people.map(person=>({...person,extra:[]}))
  const left=[]
  for(const shop of [...shops].sort((a,b)=>b.misses-a.misses)){
    const nearest=assignments.filter(p=>p.extra.length<16&&p.minutes>=shop.minutes)
      .sort((a,b)=>distance(a,shop)-distance(b,shop))[0]
    if(nearest){
      nearest.extra.push(shop)
      nearest.minutes-=shop.minutes
    }else left.push(shop)
  }
  return {assignments,left}
}

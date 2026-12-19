const radians=x=>x*Math.PI/180
export function distance(a,b){
  const sinSq=x=>Math.sin(radians(x)/2)**2
  const h=sinSq(b.lat-a.lat)+Math.cos(radians(a.lat))*Math.cos(radians(b.lat))*sinSq(b.lng-a.lng)
  return 12742000*Math.asin(Math.sqrt(Math.min(1,h)))
}
// A missing pin cannot contribute measured distance or establish proximity.
const pinned=p=>Number.isFinite(p.lat)&&Number.isFinite(p.lng)
const measured=(a,b)=>pinned(a)&&pinned(b)?distance(a,b):0
export function orderStops(start,stops,metric=distance){
  const left=[...stops].sort((a,b)=>String(a.id).localeCompare(String(b.id)))
  const route=[start]
  while(left.length){
    const here=route.at(-1)
    let next=0
    for(let i=1;i<left.length;i++)if(metric(here,left[i])<metric(here,left[next]))next=i
    route.push(...left.splice(next,1))
  }
  let changed
  do{
    changed=false
    for(let i=1;i<route.length-1;i++)for(let j=i+1;j<route.length;j++){
      const a=route[i-1],b=route[i],c=route[j],d=route[j+1]??start
      if(metric(a,c)+metric(b,d)+0.01<metric(a,b)+metric(c,d)){
        route.splice(i,j-i+1,...route.slice(i,j+1).reverse())
        changed=true
      }
    }
  }while(changed)
  return route.slice(1)
}
export function trip(hub,stops,{speed=18,minutes=6,factor=1.35}={}){
  const sorted=orderStops(hub,stops,measured)
  let last=hub,metres=0,cash=0
  for(const stop of sorted){
    metres+=measured(last,stop);last=stop
    cash+=stop.paid?0:stop.cash??0
  }
  if(sorted.length)metres+=measured(last,hub)
  const km=metres*factor/1000
  return {stops:sorted,cash,km,minutes:Math.ceil(km/speed*60+minutes*sorted.length)}
}
export function planRuns(hub,parcels,riders,settings={}){
  const {capacity=14,maxMinutes=480,cashLimit=6000000}=settings
  const rank=p=>p.time?0:p.tries>0?1:2
  const queue=[...parcels].sort((a,b)=>rank(a)-rank(b)||String(a.created_at).localeCompare(String(b.created_at))||String(a.id).localeCompare(String(b.id)))
  const runs=[],left=[]
  for(const stop of queue){
    const choices=[]
    for(const rider of riders){
      const run=runs.find(r=>r.rider===rider.id),current=run?.stops??[]
      if(current.length>=(rider.capacity??capacity))continue
      const next=trip(hub,[...current,stop],settings)
      if(next.cash+(rider.cash_held??0)>(rider.cash_limit??cashLimit)||next.minutes>(rider.available_minutes??maxMinutes))continue
      const same=current.some(p=>p.area===stop.area)
      const nearby=pinned(stop)&&current.some(p=>pinned(p)&&distance(p,stop)<(settings.neighbour_m??1800))
      choices.push({run,next,rider:rider.id,priority:same?0:nearby?1:current.length?3:2,extra:next.km-(run?.km??0)})
    }
    const chosen=choices.sort((a,b)=>a.priority-b.priority||a.extra-b.extra)[0]
    if(!chosen){left.push({...stop,reason:'No rider has enough time, space or cash allowance.'});continue}
    if(chosen.run)Object.assign(chosen.run,chosen.next)
    else runs.push({rider:chosen.rider,...chosen.next})
  }
  return {runs,left}
}

// A dispatch review covers each run and the stops in delivery order.
export function dispatchReview({input,get}){
  return [...new Set(input.runs)].map(id=>{
    const run=get('run',id)
    return {id,place:run.hub,version:run.version,stops:run.stops.map(stop=>[stop,get('parcel',stop).version])}
  })
}

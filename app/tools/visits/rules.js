import {distance} from '../../rules/routes.js'
import {coverage} from '../../rules/coverage.js'
export const weekdays=['mon','tue','wed','thu','fri','sat','sun']
export const weekday=d=>weekdays[(new Date(d+'T12:00:00Z').getUTCDay()+6)%7]
export function routeStats(stops,speed=6){
  let metres=0
  for(let i=1;i<stops.length;i++)if([stops[i],stops[i-1]].every(r=>Number.isFinite(r.lat)&&Number.isFinite(r.lng)))metres+=distance(stops[i-1],stops[i])*1.35
  const km=Math.round(metres/100)/10,minutes=Math.round(metres*60/1000/speed)+stops.reduce((s,r)=>s+(r.minutes??7),0)
  return {km,minutes,hours:Math.round(minutes/6)/10,too_long:minutes>480}
}
export function areasOf(records,by){
  const groups=new Map()
  for(const v of records){
    const id=v[by]||'Unassigned'
    if(!groups.has(id))groups.set(id,{id,name:v[by+'_name']??id,planned:0,visited:0,order:0,flagged:0,time:0,early:0})
    const r=groups.get(id)
    r.planned++
    if(v.state==='done'){
      r.visited++;r.order+=v.order||0;r.time+=v.minutes??7;r.early+=v.on_time?1:0;r.flagged+=v.flagged?1:0
    }
  }
  return [...groups.values()].map(r=>({...r,...coverage(r),on_time:r.visited?Math.round(100*r.early/r.visited):0,minutes:r.visited?Math.round(r.time/r.visited):0}))
}
export function checkSteps(steps){
  if(!Array.isArray(steps)||!steps.length||steps.length>40)throw new RangeError('Choose between one and 40 steps.')
  const seen=new Set()
  return steps.map((step,i)=>{
    const id=step.id||'step-'+i
    if(!/^[a-z][a-z0-9-]{0,39}$/i.test(id)||seen.has(id)||!['choice','text','number','photo','yes'].includes(step.type)||!step.label?.trim())throw new RangeError('Give each step a separate name, label and answer type.')
    seen.add(id)
    return {id,label:step.label.trim(),type:step.type,must:!!step.must}
  })
}
export function printDistance(a,b){
  if(!a||!b||a.length!==16||b.length!==16)return Infinity
  let n=0
  for(let i=0;i<16;i++){
    let x=parseInt(a[i],16)^parseInt(b[i],16)
    while(x){n++;x&=x-1}
  }
  return n
}
export function validMarks(marks){
  if(!Array.isArray(marks)||marks.length>1000||marks.some(m=>!m||![m.x,m.y].every(n=>Number.isFinite(n)&&n>=0&&n<=1)||typeof m.tag!=='string'))throw new RangeError('Keep each mark inside the photo.')
  return marks
}
export const exampleMarks=n=>Array.from({length:n},(_,i)=>({
  x:.44+(i%6)*.046,y:.405+Math.floor(i/6)*.07,tag:'Our strips'
}))
export const productCount=marks=>marks.filter(m=>m.tag!=='Rival strips'&&m.tag!=='Our rack').length

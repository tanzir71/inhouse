import {answerDeadline} from '../../rules/shop.js'
import {hour,after} from '../../core/clock.js'
import {missing,refuse} from '../../core/schema.js'
import {planRuns,distance,dispatchReview} from '../../rules/routes.js'
import {cashCount,reconcile} from '../../rules/cash.js'
import {sum} from '../../core/money.js'
import {custody,lookup,safeParcel,invalid,select} from './actions.js'

const live=['planned','draft']
const minutes=time=>time.split(':').reduce((h,m)=>h*60+Number(m),0)
const fetchRun=ctx=>ctx.get('run',ctx.input.run)
const stops=(ctx,r)=>r.stops.map(id=>ctx.get('parcel',id))
const amount=rows=>sum(rows,p=>p.paid?0:p.cash)
function runInfo(ctx,run){
  const rows=stops(ctx,run)
  const cash=amount(rows)
  const done=rows.filter(p=>p.tried_run===run.id||['delivered','failed'].includes(p.status))
  const link=ctx.state.tables.links.findLast(l=>l.record===run.id&&l.kind==='rider'&&!l.revoked)
  const rider=ctx.state.tables.rider.find(r=>r.company===run.company&&r.id===run.rider)
  const info={...run,stops:rows.map(p=>ctx.who.link?select(p,['id','address','area','recipient','phone','lat','lng','contents','note','instructions','answer','cash','paid','weight_g','merchant_name','status','result','paid_by','tried_run','version','stop','detail','landmark','time','tries']):safeParcel(ctx,p)),
    cash,done:done.length,vehicle:rider?.vehicle,limit:rider?.cash_limit??6000000,holding:rider?.cash_held??0,
    link:link?.id,first:rider?.first}
  return info
}
function list(ctx){
  const {input,who}=ctx
  const runs=ctx.rows('run').filter(r=>(!input.hub||r.hub===input.hub)&&(!input.state||input.state===r.state)&&(!input.day||input.day===r.day)&&(!input.run||input.run===r.id))
  if(who.link&&!runs.length)missing()
  return {runs:runs.map(r=>runInfo(ctx,r)),left:who.link?[]:ctx.rows('parcel').filter(p=>p.status==='at_hub'&&!p.run&&(!input.hub||p.hub===input.hub)&&(!input.day||!p.day||p.day<=input.day)).map(p=>({id:p.id,area:p.area,cash:p.paid?0:p.cash,no_run:needsAnswer(ctx,p)?'Waiting for an answer':p.no_run||'Waiting for a run'}))}
}
function needsAnswer(ctx,p){
  return ctx.state.tables.problem?.some(b=>b.company===p.company&&b.parcel===p.id&&!b.closed&&b.state==='open')
}
function plan(ctx){
  const {input,rows,get,put}=ctx
  const hub=get('place',input.hub),day=input.day??ctx.at.slice(0,10)
  if(day<ctx.at.slice(0,10))invalid('Choose today or a later day.')
  const riders=rows('rider').filter(r=>!r.paused&&!['Off','Paused'].includes(r.state)&&r.hub===hub.id)
  const current=rows('run').filter(r=>r.hub===hub.id&&r.day===day&&live.includes(r.state))
  const replace=new Set(current.map(r=>r.id))
  const closed=new Set(rows('run').filter(r=>r.state==='closed').map(r=>r.id))
  const parcels=rows('parcel').filter(p=>p.hub===hub.id&&p.status==='at_hub'&&(!p.run||replace.has(p.run)||closed.has(p.run))&&!needsAnswer(ctx,p)&&(!p.day||p.day<=day))
  const maxMinutes=minutes(input.back_by??'21:00')-minutes(input.leaves_at)
  if(maxMinutes<=0)invalid('Leave before the end of the shift.')
  const {runs,left}=planRuns(hub,parcels,riders,{capacity:input.max_parcels,maxMinutes})
  const plan=crypto.randomUUID()
  const summary={plan,runs:runs.map(r=>({...r,stops:r.stops.map(p=>p.id)})),left:left.map(p=>({id:p.id,reason:p.reason}))}
  if(input.dry_run)return summary
  if(!runs.length)invalid('No parcel fits these runs. Change the times or add a rider.')
  let next=Math.max(...ctx.state.tables.run.map(r=>Number(r.id.slice(2))||0),120)
  for(const run of current)put('run',{id:run.id,closed:true})
  for(const row of left)put('parcel',{id:row.id,run:null,no_run:row.reason})
  for(const run of summary.runs){
    const rider=get('rider',run.rider), id='R-'+(++next)
    Object.assign(run,{id,plan,day,state:'planned',hub:hub.id,rider_name:rider.name,back_by:input.back_by??'21:00'})
    put('run',run)
    run.stops.forEach((stop,index)=>put('parcel',{id:stop,run:id,rider:run.rider,rider_name:rider.name,stop:index+1,no_run:null}))
  }
  ctx.says='Planned '+runs.length+' runs from '+hub.name
  return summary
}
function undoPlan(ctx){
  const entry=ctx.state.log.findLast(e=>e.company===ctx.who.company&&e.action==='parcels.plan_run'&&e.changes.some(c=>c.after.plan===ctx.input.plan))
  if(!entry||entry.undo_until<=ctx.at||entry.undone_by)refuse('too_late','That plan cannot be undone.')
  for(const change of entry.changes){
    const current=ctx.state.tables[change.table].find(r=>r.id===change.id)
    if(current.version!==change.after.version)refuse('conflict','A run has changed. Plan again.')
    ctx.put(change.table,change.before??{id:change.id,closed:true})
  }
  entry.undone_by=ctx.state.sequence+1
  return {undone:entry.id}
}
function assign(ctx){
  const {input,record,get,put}=ctx
  if(!live.includes(record.state))invalid('Choose a run that has not left yet.')
  if(input.stop){
    const parcel=get('parcel',input.stop)
    if(parcel.status!=='at_hub'||parcel.hub!==record.hub)invalid('This parcel is not ready at the same hub.')
    const dest=input.to_run?get('run',input.to_run):record
    if(!live.includes(dest.state)||dest.hub!==record.hub)invalid('Choose a planned run at this hub.')
    if(needsAnswer(ctx,parcel)||parcel.day&&parcel.day>dest.day)invalid('Check the delivery day and resolve any open problem first.')
    if(parcel.run&&parcel.run!==dest.id){
      const original=get('run',parcel.run)
      if(!live.includes(original.state))invalid('The parcel already left.')
      put('run',{id:original.id,stops:original.stops.filter(id=>id!==parcel.id)})
    }
    const ids=[...new Set([...dest.stops,parcel.id])]
    const rider=get('rider',dest.rider)
    if(ids.length>(rider.capacity??14)||amount(ids.map(id=>get('parcel',id)))+rider.cash_held>rider.cash_limit)invalid('The rider would be over the load or cash limit.')
    put('parcel',{id:parcel.id,run:dest.id,rider:rider.id,rider_name:rider.name,stop:ids.indexOf(parcel.id)+1,no_run:null})
    return put('run',{id:dest.id,stops:ids})
  }
  const rider=get('rider',input.rider)
  if(rider.hub!==record.hub||rider.state==='Paused'||rider.paused||rider.cash_held+amount(stops(ctx,record))>rider.cash_limit)invalid('Choose an available rider under the cash limit.')
  for(const id of record.stops)put('parcel',{id,rider:rider.id,rider_name:rider.name})
  return put('run',{id:record.id,rider:rider.id,rider_name:rider.name})
}
function send(ctx){
  const {get,put,at,input}=ctx
  if(!input.runs.length)invalid('Select the runs to send.')
  const results=[]
  for(const id of new Set(input.runs)){
    const run=get('run',id)
    if(!live.includes(run.state)||!run.stops.length)invalid('Only a planned run with stops can be sent.')
    if(!ctx.state.example&&run.day>at.slice(0,10))invalid('Send this plan on the delivery day so the link stays valid.')
    const rider=ctx.rows('rider').find(r=>r.id===run.rider)
    if(!rider||rider.hub!==run.hub||rider.state==='Paused')invalid('Choose an active rider at this hub.')
    const parcels=stops(ctx,run)
    if(rider.paused||amount(parcels)+rider.cash_held>rider.cash_limit)invalid('Check the rider’s cash limit before sending.')
    const link=put('links',{record:id,person_id:run.rider,kind:'rider',until:after(at,12*hour)},{internal:true})
    for(const p of parcels){
      if(needsAnswer(ctx,p)||p.day&&p.day>run.day)invalid('Check the delivery day and resolve any open problem first.')
      if(!['at_hub','on_run'].includes(p.status)||p.run!==id)invalid('Check the status of '+p.id+' before sending.')
      custody(ctx,p,'on_run',rider.name,{rider:rider.id,run:id},'Sent on '+id)
    }
    put('run',{id,state:'sent',sent_at:at})
    results.push({id,link:link.id,rider:rider.name})
  }
  ctx.says='Sent '+results.length+' runs to riders'
  return results
}
function attempt(ctx){
  const {record:p,input,get,put}=ctx
  if(!p.run||p.status!=='on_run'||p.tried_run===p.run)refuse('conflict','This stop has already changed. Open the run again.',{theirs:p})
  if(!input.place||Math.abs(input.place.lat)>90||Math.abs(input.place.lng)>180||input.place.accuracy_m<0)invalid('Save the place where you tried.')
  const run=get('run',p.run)
  if(!['out','sent'].includes(run.state))invalid('The hub has not sent this run.')
  const delivered=input.result==='delivered'
  if(!delivered&&!input.reason&&!input.photo)invalid('Choose a reason or attach a photo.')
  if(delivered&&p.cash&&!p.paid&&(!['cash','mobile','card'].includes(input.paid_by)||input.amount!==p.cash))invalid('The amount must match the cash to collect.')
  const away=distance(p,input.place),marked=away>300
  const tries=p.tries+Number(!marked)
  put('try',{...input,run:run.id,merchant:p.merchant,metres_away:Math.round(away),marked,counted:!marked,rider:run.rider})
  const next=custody(ctx,p,input.result,delivered?'Customer':run.rider_name,
    {tries,marked,tried_run:run.id,result:input.result,paid_by:delivered?(p.paid?'prepaid':input.paid_by??'none'):'none',proof_photo:delivered?input.photo:null,attempted_at:input.at},
    delivered?'Delivered':input.reason?.replaceAll('_',' ')??'Could not deliver')
  if(!delivered)put('problem',{parcel:p.id,merchant:p.merchant,run:run.id,at:ctx.at,due:answerDeadline(ctx.at,ctx.state.firms?.find(f=>f.id===p.company)?.zone),reason:input.reason,state:'open'},{internal:true})
  const complete=stops(ctx,run).every(s=>s.tried_run===run.id)
  put('run',{id:run.id,state:complete?'back':'out'})
  ctx.says=(delivered?'Delivered ':'Could not deliver ')+p.id
  return {parcel:next.id,complete,marked,tries}
}
export function totals(stops){
  const take=kind=>sum(stops.filter(p=>p.status==='delivered'&&p.paid_by===kind),'cash')
  return {cash_due:take('cash'),mobile:take('mobile')+take('card'),came_back:sum(stops.filter(p=>p.status==='failed'&&!p.paid),'cash')}
}
function count(ctx){
  const {input,record:run,who,put,rows}=ctx
  if(run.state!=='back')invalid('Finish the run before counting the cash.')
  const amounts=totals(stops(ctx,run))
  const value=cashCount({...input,...amounts})
  const side=who.link?.kind==='rider'?'rider':'hub'
  const previous=rows('cash_count').filter(c=>c.run===run.id)
  if(previous.some(c=>c.side===side))invalid('This count was already saved.')
  const other=previous.find(c=>c.side==='rider')
  if(side==='hub'&&(!other||other.person===who.id))invalid('The rider must count first. Then someone else counts at the hub.')
  put('cash_count',{...input,...value,side,person:who.id,at:ctx.at,hub:run.hub})
  return {...value,...(other?reconcile(amounts.cash_due,other.counted,value.counted):{})}
}
function close(ctx){
  const {record:run,input,put}=ctx
  const counts=ctx.rows('cash_count').filter(c=>c.run===run.id)
  const hub=counts.find(c=>c.side==='hub'),rider=counts.find(c=>c.side==='rider')
  if(!hub||!rider||run.state!=='back')invalid('Both counts are needed to close an open run.')
  const due=totals(stops(ctx,run)).cash_due
  const check=reconcile(due,rider.counted,hub.counted)
  if(!check.balanced&&!input.why_short?.trim())invalid('Give a reason for the difference.')
  const bag=put('cash_bag',{run:run.id,hub:run.hub,cash_due:due,counted:hub.counted,gap:hub.counted-due,by:hub.person,rider:run.rider_name,state:'in_safe'})
  for(const [person,amount] of [[run.rider,check.rider_gap],[hub.person,check.hub_gap]]){
    if(amount)put('cash_gap',{amount,person,run:run.id,why:input.why_short,bag:bag.id})
  }
  for(const link of ctx.rows('links').filter(l=>l.record===run.id))put('links',{id:link.id,revoked:true},{internal:true})
  put('run',{id:run.id,state:'closed'})
  return bag
}
export const dispatchActions={
  'parcels.list_runs':{run:list},
  'parcels.plan_run':{run:plan},
  'parcels.undo_plan':{run:undoPlan},
  'parcels.assign_rider':{lookup:fetchRun,run:assign},
  'parcels.send_runs':{run:send,review:dispatchReview},
  'parcels.record_try':{lookup,run:attempt},
  'parcels.list_cash':{run:ctx=>({bags:ctx.rows('cash_bag').filter(r=>(!ctx.input.hub||ctx.input.hub===r.hub)&&(!ctx.input.state||ctx.input.state===r.state)),
    runs:ctx.rows('run').filter(r=>r.state!=='closed').map(r=>({...runInfo(ctx,r),...totals(stops(ctx,r)),
      hub_count:ctx.rows('cash_count').find(c=>c.run===r.id&&c.side==='hub')?.counted})),gaps:ctx.rows('cash_gap').filter(g=>!g.settled_at)})},
  'parcels.count_cash':{lookup:fetchRun,run:count},
  'parcels.settle_gap':{lookup:ctx=>ctx.get('run',ctx.get('cash_gap',ctx.input.gap).run),run:ctx=>{
    const gap=ctx.get('cash_gap',ctx.input.gap)
    if(gap.settled_at||!ctx.input.how.trim())invalid('Choose an open difference and give the settlement reference.')
    return ctx.put('cash_gap',{id:gap.id,settled_at:ctx.at,settled_how:ctx.input.how.trim()})
  }},
  'parcels.close_cash':{lookup:fetchRun,run:close},
  'parcels.bank_cash':{run:ctx=>ctx.input.bags.map(id=>{
    const bag=ctx.get('cash_bag',id)
    if(bag.state==='in_bank')invalid('This bag is already in the bank.')
    return ctx.put('cash_bag',{id,state:'in_bank',slip:ctx.input.slip})
  })}
}

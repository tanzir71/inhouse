import {distance,orderStops} from '../../rules/routes.js'
import {checkIn,planCatchup} from '../../rules/coverage.js'
import {areasOf,routeStats,weekday,checkSteps,printDistance,validMarks,productCount} from './rules.js'
import {after,day} from '../../core/clock.js'
import {missing,refuse} from '../../core/schema.js'
const bad=msg=>refuse('bad_input',msg)
const date=(ctx,n=0)=>after(ctx.at,n*day).slice(0,10)
const row=(ctx,table,id)=>ctx.state.tables[table]?.find(r=>r.id===id&&r.company===ctx.who.company&&!r.closed)??missing()
const visible=(ctx,table)=>ctx.state.tables[table]?.filter(r=>r.company===ctx.who.company&&!r.closed)??[]
const index=(ctx,table)=>new Map(ctx.rows(table).map(r=>[r.id,r]))
const me=ctx=>ctx.who.id
const readable=v=>String(v??'').trim()
const idOf=(ctx,id)=>ctx.get('field_person',id)
const byArea=(ctx,r)=>!ctx.input.area||ctx.input.area===r.area
const newest=(ctx,kind='regular',number)=>visible(ctx,'visit_steps').filter(r=>r.kind===kind&&(number?r.number===number:r.state==='live'&&r.from<=date(ctx))).sort((a,b)=>b.number-a.number)[0]??missing()
function weekly(ctx){
  const places=index(ctx,'shop'),routes=index(ctx,'route'),people=index(ctx,'field_person')
  const photos=new Set(ctx.rows('visit_photo').filter(p=>p.state==='new').map(p=>p.visit))
  const {from=date(ctx,-6),to=date(ctx),kind}=ctx.input
  const records=[]
  for(const r of ctx.rows('visit')){
    const shop=places.get(r.shop)
    if(!shop||kind&&r.kind!==kind||r.day<from||r.day>to)continue
    records.push({...r,area:shop.area,shop_name:shop.name,address:shop.address,lat:shop.lat,lng:shop.lng,best_time:shop.best_time,person:r.person_id,person_name:people.get(r.person_id)?.name,route_name:routes.get(r.route)?.name,flagged:photos.has(r.id)})
  }
  return records
}
function missed(ctx){
  return weekly(ctx).filter(v=>v.state!=='done'&&byArea(ctx,v)&&(!ctx.input.route||v.route===ctx.input.route)&&Math.max(1,v.misses||0)>=ctx.input.times_in_a_row)
    .sort((a,b)=>(b.misses||0)-(a.misses||0))
}
function plan(ctx){
  const {shops,people,day:when,dry_run,finish_by}=ctx.input
  if(!shops.length||shops.length>500||new Set(shops).size!==shops.length)bad('Choose up to 500 different shops.')
  const recent=new Map(ctx.rows('visit').map(r=>[r.shop,r]))
  const selected=shops.map(id=>{
    const s=ctx.get('shop',id),last=recent.get(id)
    return {...s,minutes:7,misses:last?.misses??1,why:last?.why}
  })
  const staff=ctx.rows('field_person').filter(p=>(!people?.length||people.includes(p.id))&&!ctx.rows('leave').some(l=>l.person_id===p.id&&l.state==='yes'&&l.from<=when&&l.to>=when))
  const room=staff.map(p=>({...p,minutes:Math.min(p.minutes,finish_by?Math.max(0,(parseInt(finish_by)-8)*60+Number(finish_by.slice(3,5))):480)}))
  const {assignments,left}=planCatchup(selected,room,distance)
  const routes=assignments.filter(p=>p.extra.length).map(person=>{
    const stops=orderStops(person,person.extra)
    const data={name:person.name+' · Catch-up',person:person.name,person_id:person.id,day:when,state:'draft',kind:'catch_up',area:stops[0].area,...routeStats(stops)}
    const route=dry_run?data:ctx.put('route',{...data,stops:stops.map(s=>s.id),week:{[weekday(when)]:stops.map(s=>s.id)}})
    return {...route,stops}
  })
  return {routes,left}
}
function send(ctx){
  const r=ctx.record
  if(r.state==='sent'||!r.person_id||!r.stops.length)bad('Choose an unsent route with shops and a person.')
  const link=crypto.randomUUID(),person=idOf(ctx,r.person_id)
  ctx.put('route',{id:r.id,state:'sent'})
  for(const shop of r.stops)ctx.put('visit',{shop,day:r.day,person_id:r.person_id,route:r.id,state:'planned',kind:'regular'})
  ctx.put('links',{id:link,kind:'visits',record:r.id,person_id:r.person_id,until:after(r.day,2*day)})
  return {link,person:person.name}
}
function routeList(ctx){
  const mobile=!!ctx.who.link
  const shops=new Map(visible(ctx,'shop').map(s=>[s.id,s]))
  const visits=ctx.rows('visit')
  const routes=ctx.rows('route').filter(r=>byArea(ctx,r)&&(!ctx.input.too_long||r.hours>8)).map(r=>{
    const stops=r.stops.map(id=>{
      const s=shops.get(id)
      if(!s)return null
      const visit=visits.find(v=>v.route===r.id&&v.shop===id&&v.day===r.day)
      const step=newest(ctx,visit?.kind,visit?.started?visit.step_version:null)
      const {name,address,area,owner,phone,owes,lat,lng,status}=s
      return {id,name,address,area,owner,phone,owes,lat,lng,status,state:visit?.state??'planned',visit:visit?.id,
        started:visit?.started,why:visit?.why,kind:step.kind,step_version:step.number,...mobile?{steps:step.steps}:{}}
    }).filter(Boolean)
    if(mobile)return {id:r.id,person:r.person,name:r.name,day:r.day,km:r.km,stops}
    return {...r,stops}
  })
  return {routes,people:mobile?[]:ctx.rows('field_person')}
}
function changeRoute(ctx){
  const {route,person,area,name,day:which,shops}=ctx.input
  const old=route==='new'?{week:{},name,area,day:date(ctx),state:'draft',stops:[]}:ctx.get('route',route)
  if(!old.name||!old.area)bad('Name the route and area.')
  const p=idOf(ctx,person??old.person_id)
  const ids=shops??old.week?.[which]??old.stops
  if(ids.length>200||new Set(ids).size!==ids.length)bad('Choose each shop once, up to 200.')
  const stops=ids.map(id=>ctx.get('shop',id))
  const week={...old.week,[which??weekday(old.day)]:ids}
  if(old.state==='sent'&&ctx.rows('visit').some(v=>v.route===old.id&&v.day===old.day&&v.started))bad('This route has started. Make a new route for the remaining shops.')
  if(old.id)for(const link of ctx.rows('links').filter(l=>l.record===old.id))ctx.put('links',{id:link.id,revoked:true})
  return ctx.put('route',{...old,person_id:p.id,person:p.name,stops:ids,week,state:'draft',counts:Object.values(week).map(a=>a.length),...routeStats(stops)})
}
function balance(ctx){
  const rows=ctx.rows('route').filter(r=>byArea(ctx,r)&&r.stops.length).map(r=>structuredClone(r))
  const moves=[],limit=ctx.input.most_hours
  for(const r of rows.filter(r=>r.hours>limit)){
    while(r.hours>limit&&r.stops.length>1){
      const target=rows.filter(t=>t.id!==r.id&&t.hours+.35<=limit).sort((a,b)=>a.hours-b.hours)[0]
      if(!target)break
      const id=r.stops.pop()
      target.stops.push(id);r.hours=+(r.hours-.35).toFixed(2);target.hours=+(target.hours+.35).toFixed(2)
      moves.push({shop:ctx.get('shop',id).name,from:r.name,to:target.name})
    }
  }
  if(!ctx.input.dry_run)for(const r of rows.filter(r=>moves.some(m=>[m.from,m.to].includes(r.name))))changeRoute({...ctx,input:{route:r.id,shops:r.stops}})
  return {moves}
}
const normalized=s=>s.toLowerCase().replace(/[^a-z0-9]/g,'')
function shops(ctx){
  const i=ctx.input,visits=new Map(ctx.rows('visit').map(v=>[v.shop,v]))
  const rows=ctx.rows('shop').filter(s=>byArea(ctx,s))
  const count=new Map()
  for(const row of rows){const key=normalized(row.name);count.set(key,(count.get(key)||0)+1)}
  const matches=rows.filter(s=>(!i.text||normalized([s.id,s.name,s.address,s.owner,s.phone].join(' ')).includes(normalized(i.text)))&&
    (!i.doubles||count.get(normalized(s.name))>1)&&(!i.not_seen_days||(visits.get(s.id)?.day??'')<date(ctx,-i.not_seen_days)))
  return {total:matches.length,rows:matches.slice((i.page-1)*100,i.page*100).map(s=>({...s,last:s.last??visits.get(s.id)?.day,similar:count.get(normalized(s.name))>1}))}
}
function addShop(ctx){
  const {shop,place={},...s}=ctx.input
  const current=shop?ctx.get('shop',shop):null
  if(!s.name.trim()||!s.address.trim())bad('Give the shop a name and street.')
  const similar=ctx.rows('shop').filter(r=>r.id!==shop&&(normalized(r.name)===normalized(s.name)||s.phone&&s.phone===r.phone))
  if(similar.length&&!ctx.options.confirm)bad('Possible duplicate of '+similar[0].name+' at '+similar[0].address+'. Confirm it is a different shop.')
  if(current)return ctx.put('shop',{id:shop,...s,...place.lat!=null?{lat:place.lat,lng:place.lng}:{}})
  return ctx.put('shop',{...s,owes:0,lat:place.lat??null,lng:place.lng??null,place:'cebu'})
}
function join(ctx){
  const keep=ctx.get('shop',ctx.input.keep),other=ctx.get('shop',ctx.input.join)
  if(keep.id===other.id)bad('Choose two different shops.')
  for(const table of ['visit','visit_photo','ticket','shop_order'])for(const r of ctx.rows(table).filter(r=>r.shop===other.id))ctx.put(table,{id:r.id,shop:keep.id})
  const replace=ids=>[...new Set(ids.map(v=>v===other.id?keep.id:v))]
  for(const r of ctx.rows('route'))if(r.stops.includes(other.id)||Object.values(r.week??{}).flat().includes(other.id))
    ctx.put('route',{id:r.id,stops:replace(r.stops),week:Object.fromEntries(Object.entries(r.week??{}).map(([k,v])=>[k,replace(v)]))})
  ctx.put('shop',{id:other.id,closed:true,joined:keep.id})
  return ctx.put('shop',{id:keep.id,owes:keep.owes+other.owes})
}
function visit(ctx){
  const r=ctx.rows('visit').find(v=>v.shop===ctx.input.shop&&v.person_id===me(ctx)&&v.state==='planned'&&row(ctx,'route',v.route).day===v.day)
  if(!r&&ctx.who.link&&ctx.rows('visit').some(v=>v.shop===ctx.input.shop&&v.route===ctx.who.link.record))refuse('conflict','This visit has already changed.')
  if(!r)missing()
  return r
}
function arrive(ctx){
  const {place,at,open}=ctx.input,r=ctx.record,s=row(ctx,'shop',r.shop)
  if(r.started)refuse('conflict','You already checked in here.',{theirs:r})
  const known=[s.lat,s.lng,place.lat,place.lng].every(Number.isFinite)
  const metres=known?Math.round(distance(s,place)):null
  const flags=checkIn({metres:metres??0,accuracy:place.accuracy_m??9999})
  const version=newest(ctx,r.kind,ctx.input.version)
  if(version.state==='draft'||!version.from||version.from>date(ctx))bad('Choose published steps.')
  const saved=ctx.put('visit',{id:r.id,metres,flags,started:at,step_version:version.number,why:place.why??'',open,state:open==='open'?'planned':'missed'})
  return {id:saved.id,metres,flags,number:version.number}
}
function save(ctx){
  const r=ctx.record,i=ctx.input
  if(r.started&&(i.started!==r.started||i.version!==r.step_version))refuse('conflict','This visit started with different steps or a different time.',{theirs:r})
  if(r.kind!==i.kind||r.step_version!==i.version||!r.started||i.started!==r.started||Date.parse(i.ended)<Date.parse(i.started))bad('Use the steps and time from check-in.')
  const version=newest(ctx,i.kind,i.version),photos=i.photos??[]
  for(const step of version.steps){
    const v=i.answers[step.id]
    if(step.must&&(step.type==='photo'?!photos.some(p=>p.step===step.id):v==null||v===''))bad('Finish '+step.label+' first.')
    if(step.type==='number'&&v!=null&&(!Number.isSafeInteger(v)||v<0))bad('Enter a whole count for '+step.label+'.')
  }
  for(const photo of photos){
    if(!Number.isSafeInteger(photo.counted??0)||(photo.counted??0)<0)bad('Enter the count first.')
    if(!/^[a-f0-9]{16}$/.test(photo.print)||!photo.live||!photo.file)bad('Take a clear photo here.')
    const match=visible(ctx,'visit_photo').find(p=>printDistance(photo.print,p.print)<=6)
    ctx.put('visit_photo',{shop:r.shop,person_id:me(ctx),route:r.route,day:r.day,visit:r.id,area:row(ctx,'shop',r.shop).area,
      print:photo.print,file:photo.file,marks:validMarks(photo.marks??[]),counted:photo.counted??0,reason:match?'Used before':'Review count',used_before:match?.id,state:'new'})
  }
  ctx.put('visit',{id:r.id,state:'done',answers:i.answers,ended:i.ended,minutes:Math.round((Date.parse(i.ended)-Date.parse(i.started))/60000),sent:ctx.at})
  return {id:r.id,state:'done'}
}
function draft(ctx){
  const i=ctx.input,kind=i.kind??crypto.randomUUID(),old=ctx.rows('visit_steps').filter(r=>r.kind===kind).sort((a,b)=>b.number-a.number)[0]
  const steps=i.steps??(i.describe||'').split(/[.\n]/).map(v=>v.trim()).filter(Boolean).map((label,n)=>({label,type:/photo/i.test(label)?'photo':/count/i.test(label)?'number':'text',must:true,id:'step-'+n}))
  return ctx.put('visit_steps',{kind,description:i.describe??old?.description,name:i.name||old?.name||'Shop visit',state:'draft',number:(old?.number||0)+1,minutes:i.minutes??old?.minutes??7,steps:checkSteps(steps)})
}
function publish(ctx){
  const r=ctx.rows('visit_steps').find(r=>r.kind===ctx.input.kind&&r.number===ctx.input.version)??missing()
  if(r.state!=='draft'||ctx.input.from<date(ctx))bad('Choose a draft that starts today or later.')
  return ctx.put('visit_steps',{id:r.id,state:'live',from:ctx.input.from})
}
function photos(ctx){
  const {shop,area,tag,from,to,odd}=ctx.input,all=index(ctx,'shop')
  return ctx.rows('visit_photo').filter(p=>(!shop||p.shop===shop)&&(!area||p.area===area)&&(!tag||p.marks.some(m=>m.tag===tag))&&(!from||p.day>=from)&&(!to||p.day<=to)&&(!odd||p.used_before||p.reason!=='Review count')).map(r=>({...r,name:all.get(r.shop)?.name}))
}
function review(ctx){
  const r=ctx.get('visit_photo',ctx.input.photo),{marks=r.marks,result,note}=ctx.input
  if(ctx.who.link)bad('Send your count with the visit. A supervisor reviews it.')
  validMarks(marks)
  return ctx.put('visit_photo',{id:r.id,marks,state:result,reviewed_by:me(ctx),note,counted:result==='fix_count'?productCount(marks):r.counted})
}
function reject(ctx){
  const r=ctx.get('visit',ctx.input.visit)
  if(!readable(ctx.input.why)||r.state!=='done')bad('Choose a completed visit and give a reason.')
  const updated=ctx.put('visit',{id:r.id,state:'rejected',why:ctx.input.why})
  ctx.put('ticket',{shop:r.shop,route:r.route,person_id:r.person_id,kind:'Visit review',text:ctx.input.why,found:ctx.who.name,state:'open',replies:[]})
  return updated
}
function leave(ctx){
  const {from,to,kind,note}=ctx.input
  if(to<from)bad('Check the dates.')
  return ctx.put('leave',{person_id:me(ctx),route:ctx.who.link?.record,name:ctx.who.name,from,to,kind,note,state:'asked'})
}
function decide(ctx){
  const {request,yes,cover,note}=ctx.input,r=ctx.get('leave',request)
  if(r.person_id===me(ctx)||r.state!=='asked')bad('Someone else must decide an open request.')
  if(cover)idOf(ctx,cover)
  if(cover===r.person_id)bad('Choose another person to cover the route.')
  return ctx.put('leave',{id:r.id,state:yes?'yes':'no',cover,answer:note})
}
function ticket(ctx){
  const i=ctx.input
  if(i.ticket){
    const r=ctx.get('ticket',i.ticket)
    return ctx.put('ticket',{id:r.id,state:i.state??r.state,who:i.who??r.who,replies:i.text?[...r.replies,{by:ctx.who.name,text:i.text}]:r.replies})
  }
  const s=row(ctx,'shop',i.shop)
  if(ctx.who.link&&!ctx.get('route',ctx.who.link.record).stops.includes(s.id))missing()
  if(!readable(i.text))bad('Say what needs fixing.')
  return ctx.put('ticket',{shop:s.id,label:s.name,route:ctx.who.link?.record,person_id:me(ctx),kind:i.kind??'Other',text:i.text,who:i.who,found:ctx.who.name,state:'open',replies:[]})
}
export const visitActions={
  'visits.coverage':{run:ctx=>areasOf(weekly(ctx),ctx.input.by)},
  'visits.list_missed':{run:missed},'visits.list_routes':{run:routeList},
  'visits.plan_route':{run:plan},'visits.send_route':{lookup:ctx=>ctx.get('route',ctx.input.route),run:send},
  'visits.change_route':{run:changeRoute},'visits.even_out':{run:balance},
  'visits.list_shops':{run:shops},'visits.add_shop':{run:addShop},'visits.join_shops':{run:join},
  'visits.team_today':{run:ctx=>{
    const day=ctx.input.day??date(ctx),records=weekly({...ctx,input:{from:day,to:day}})
    return ctx.rows('field_person').filter(p=>!ctx.input.team||String(p.team)===ctx.input.team).map(p=>({...p,visits:records.filter(v=>v.person_id===p.id)}))
  }},
  'visits.list_leave':{run:ctx=>({rows:ctx.rows('leave').filter(r=>(!ctx.input.from||r.to>=ctx.input.from)&&(!ctx.input.to||r.from<=ctx.input.to)),people:ctx.rows('field_person')})},
  'visits.ask_leave':{run:leave},'visits.approve_leave':{run:decide},
  'visits.list_steps':{run:ctx=>ctx.rows('visit_steps').filter(r=>(!ctx.input.kind||r.kind===ctx.input.kind)&&(!ctx.input.version||r.number===ctx.input.version))},
  'visits.draft_steps':{run:draft},'visits.publish':{run:publish},
  'visits.check_in':{lookup:visit,run:arrive},'visits.save_visit':{lookup:visit,run:save},
  'visits.find_photos':{run:photos},'visits.review_photo':{run:review},'visits.reject':{run:reject},
  'visits.list_tickets':{run:ctx=>ctx.rows('ticket').filter(r=>['state','kind','who'].every(k=>!ctx.input[k]||ctx.input[k]===r[k]))},'visits.change_ticket':{run:ticket}
}

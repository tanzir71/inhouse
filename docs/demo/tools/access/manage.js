import {active,after,day} from '../../core/clock.js'
import {missing,refuse} from '../../core/schema.js'
const deny=text=>refuse('not_allowed',text)
const bad=text=>refuse('bad_input',text)
const roleBy=(ctx,id)=>ctx.policy.roles.find(r=>r.id===id)??missing()
const owner=ctx=>ctx.who.grants.some(g=>g.role==='owner'&&active(g,ctx.at))
const staff=ctx=>ctx.rows('person').filter(p=>!p.guest&&!p.merchant)
const where=(ctx,p)=>p.grants.filter(g=>active(g,ctx.at)).flatMap(g=>g.places)
const sameTeam=(ctx,p)=>{
  if(p.merchant||p.guest)missing()
  for(const place of where(ctx,p))if(!ctx.can(ctx.policy,ctx.who,ctx.action,{place,at:ctx.at}).ok)missing()
  return p
}
function keepOwner(ctx,p){
  if(p.grants.some(g=>g.role==='owner')&&!staff(ctx).some(o=>o.id!==p.id&&active(o,ctx.at)&&o.grants.some(g=>g.role==='owner'&&active(g,ctx.at))))deny('Keep at least one active owner.')
}
function revoke(ctx,person){
  for(const app of ctx.rows('app_key').filter(k=>k.made_by===person))ctx.put('app_key',{id:app.id,stopped_at:ctx.at})
  for(const table of ['links','session','assistant','shop_key'])for(const r of ctx.state.tables[table]??[]){
    if(r.company!==ctx.who.company||![r.person_id,r.acts_for,r.made_by].includes(person))continue
    ctx.put(table,{id:r.id,revoked:true},{internal:true})
  }
  for(const r of Object.values(ctx.state.approvals))if(r.company===ctx.who.company&&r.asked_by===person&&r.state==='waiting')r.state='withdrawn'
}
function grant(ctx){
  const {role,places=[],until}=ctx.input,r=roleBy(ctx,role)
  if(r.where==='own_records')bad('Use the merchant page for this role.')
  if(!places.length&&['own','own_run','own_route'].includes(r.where))bad('Choose a place.')
  if(until&&until<ctx.at.slice(0,10))bad('Choose a future date.')
  if(!owner(ctx)){
    if(r.where==='all')deny('Only an owner can give access across all places.')
    for(const perm of r.can)for(const place of places){
      if(!ctx.who.grants.some(g=>{
        const held=roleBy(ctx,g.role)
        return active(g,ctx.at)&&!g.until&&held.can.includes(perm)&&(held.where==='all'||held.where==='own'&&g.places.includes(place))
      }))deny('Give only permissions you hold at these places.')
    }
  }
  for(const place of places)ctx.get('place',place)
  return {id:crypto.randomUUID(),role,places:[...new Set(places)],starts:ctx.at,until:until?until+'T23:59:59Z':null}
}
function invite(ctx){
  const list=ctx.input.people,invited=[]
  if(!list.length||list.length>500)bad('Invite one to 500 people.')
  for(const row of list){
    const number=String(row.phone||'').replace(/[\s()-]/g,'')
    const name=String(row.name||'').trim()
    if(!name||!/^\+?[0-9]{8,15}$/.test(number))bad('Enter each name and a valid phone number.')
    if(ctx.rows('person').some(p=>p.phone===number))bad('One of these phone numbers is already on file.')
    const p=ctx.put('person',{name,phone:number,email:row.email,state:'invited',active:false,grants:[grant(ctx)]})
    invited.push({id:p.id,name})
  }
  return {invited}
}
function changePerson(ctx){
  const p=sameTeam(ctx,ctx.record)
  if(p.id===ctx.who.id||p.id===ctx.requester?.id)deny('Ask someone else to change your access.')
  keepOwner(ctx,p)
  if(p.state==='left')bad('This person has left.')
  revoke(ctx,p.id)
  if(ctx.action.name==='access.change_person'){
    const g=grant(ctx)
    const updated=ctx.put('person',{id:p.id,grants:[g]})
    if(g.role==='rider')ctx.put('rider',{id:p.id,name:p.name,hub:g.places[0],state:'Ready',cash_held:0,vehicle:'Motorbike',cash_limit:6000000})
    else if(ctx.rows('rider').some(r=>r.id===p.id))ctx.put('rider',{id:p.id,state:'Paused'})
    return updated
  }
  const {last_day,work_goes_to}=ctx.input
  const to=sameTeam(ctx,ctx.get('person',work_goes_to))
  if(!active(to,ctx.at)||to.id===p.id)bad('Choose another active person to take the work.')
  for(const [table,field] of [['ticket','who'],['route','person_id'],['visit','person_id'],['check_case','owner'],['run','rider'],['pickup','rider']]){
    for(const row of ctx.rows(table)){
      if(![p.id,p.name].includes(row[field])||['done','closed','decided'].includes(row.state)||table==='run'&&!['draft','planned'].includes(row.state)||table==='pickup'&&!['planned','asked'].includes(row.state)||table==='visit'&&row.state!=='planned')continue
      ctx.put(table,{id:row.id,[field]:row[field]===p.name?to.name:to.id,...table==='route'?{person:to.name}:table==='run'?{rider_name:to.name}:{}})
    }
  }
  if(ctx.rows('rider').some(r=>r.id===p.id))ctx.put('rider',{id:p.id,state:'Paused'})
  ctx.put('person',{id:p.id,grants:[],active:false,state:'left',left_on:last_day,work_goes_to})
  ctx.put('final_pay',{person:p.id,last_day,by:to.id,state:'needs_count'})
  return {removed:p.id,work_goes_to}
}
function roleChecks(ctx,r){
  const allowed=new Set([...ctx.actions.values()].map(a=>a.needs))
  const rules=[
    [r.id!=='owner','The owner role stays intact'],
    [r.where!=='own_records','Merchant access stays on the shop page'],
    [r.can.length>0&&r.can.every(p=>allowed.has(p)&&!p.includes('.link.')),'Every permission belongs to a staff action'],
    [Object.values(r.limits).every(n=>Number.isSafeInteger(n)&&n>=0),'Limits are whole, non-negative amounts'],
    [!r.can.some(p=>['access.roles.approve','access.system.approve'].includes(p)),'Owner-only decisions stay with the owner'],
    [r.where==='all'||!r.can.some(p=>p.startsWith('access.roles.')&&p!=='access.roles.see'),'A local role cannot grant access across the company']
  ]
  const policy={...ctx.policy,roles:[...ctx.policy.roles.filter(x=>x.id!==r.id),r]}
  const person={id:'subject',grants:[{role:r.id,places:['here']}],active:true}
  for(const [name,field] of Object.entries({'pay.approve_run':'made_by','pay.release_line':'held_by','access.answer':'asked_by','checks.decide':'flagged_person'})){
    const action=ctx.actions.get(name)
    rules.push([!ctx.can(policy,person,action,{at:ctx.at,record:{[field]:person.id}}).ok,'No self-approval for '+action.title.toLowerCase()])
  }
  if(r.where==='own')rules.push([[...ctx.actions.values()].filter(a=>a.places!=='anyone').every(a=>!ctx.can(policy,person,a,{at:ctx.at,place:'elsewhere'}).ok),'Other places remain outside this role'])
  return rules.map(([ok,name])=>({ok,name}))
}
function draftRole(ctx){
  const i=ctx.input,existing=i.role?roleBy(ctx,i.role):null
  const role=existing?.id??crypto.randomUUID(),name=existing?.name||i.name?.trim()
  if(!name)bad('Give the new role a name.')
  const can=Object.keys(i.can).filter(k=>i.can[k]===true)
  const previous=ctx.rows('role_draft').filter(r=>r.role===role)
  const revision=1+Math.max(existing?.version??(existing?1:0),...previous.map(d=>d.revision))
  const data={role,name,where:existing?.where??'own',can,limits:i.limits??existing?.limits??{},revision}
  const checks=roleChecks(ctx,{...data,id:role})
  if(checks.every(c=>c.ok))ctx.put('role_draft',{...data,checks})
  return {role,version:revision,checks,can}
}
function changeRole(ctx){
  const {role,version}=ctx.input
  const draft=ctx.rows('role_draft').filter(d=>d.role===role).at(-1)
  if(!draft||draft.revision!==version||draft.live)refuse('conflict','Choose the latest draft.')
  const {name,where,can,limits}=draft
  const next={id:role,name,where,can,limits}
  if(!roleChecks(ctx,next).every(c=>c.ok))bad('Resolve all permission issues before saving.')
  ctx.put('role_draft',{id:draft.id,live:true})
  return ctx.put('role',next)
}
function review(ctx){
  const {who,due,target}=ctx.input
  if(due<ctx.at.slice(0,10)||who!=='everyone'&&!target)bad('Choose a group and a future date.')
  const r=ctx.put('review',{about:who,due_on:due,started_by:ctx.who.id})
  let items=0
  for(const p of staff(ctx).filter(p=>active(p,ctx.at)))for(const g of p.grants){
    if(!active(g,ctx.at)||who==='role'&&g.role!==target||who==='place'&&!g.places.includes(target))continue
    const last=ctx.state.log.findLast(e=>e.person===p.id&&e.company===p.company&&e.result==='done')?.at
    ctx.put('review_item',{review_id:r.id,grant_id:g.id,person:p.id,name:p.name,role:g.role,place:g.places[0],last_used_at:last,suggest_keep:!!last&&last>after(ctx.at,-60*day)})
    items++
  }
  if(!items)bad('There are no active grants in that group.')
  return {id:r.id,items}
}
function reviewItem(ctx){
  const {input:i}=ctx,item=ctx.get('review_item',i.item)
  if(item.decided_at)refuse('conflict','Someone has already reviewed this grant.')
  const p=ctx.get('person',item.person)
  if(!i.keep){
    if(item.role==='owner')keepOwner(ctx,p)
    const grants=p.grants.filter(g=>item.grant_id?g.id!==item.grant_id:g.role!==item.role)
    if(grants.length===p.grants.length)bad('This grant has changed since the review started.')
    ctx.put('person',{id:p.id,grants})
    revoke(ctx,p.id)
  }
  const result=ctx.put('review_item',{id:item.id,keep:i.keep,note:i.note,decided_at:ctx.at,decided_by:ctx.who.id})
  if(ctx.rows('review_item').every(r=>r.review_id!==item.review_id||r.decided_at))ctx.put('review',{id:item.review_id,finished_at:ctx.at})
  return result
}
function assistant(ctx){
  const i=ctx.input,p=ctx.get('person',i.acts_for),until=i.until+'T23:59:59Z'
  if(!active(p,ctx.at)||!i.name.trim()||!i.can.length||until<=ctx.at||until>after(ctx.at,90*day))bad('Choose an active person, actions and an end date within 90 days.')
  for(const name of i.can){
    const action=ctx.actions.get(name)
    if(ctx.policy.assistants.never.includes(name)||![p,ctx.who].every(user=>ctx.can(ctx.policy,user,action,{at:ctx.at,via:'mcp'}).ok))deny('Choose actions both people are allowed to use.')
  }
  const secret=ctx.options.keyHash
  const key=ctx.put('assistant',{...i,used:0,person_id:p.id,until,daily_limit:i.a_day,key_hash:secret,key_ends:secret?.slice(-4)})
  return {id:key.id,issued:secret,until}
}
function stop(ctx){
  const ids=[]
  for(const a of ctx.rows('assistant'))if(ctx.input.all||a.id===ctx.input.assistant){
    ctx.put('assistant',{id:a.id,revoked:true})
    for(const req of Object.values(ctx.state.approvals))if(req.company===ctx.who.company&&req.assistant===a.id&&req.state==='waiting')req.state='withdrawn'
    ids.push(a.id)
  }
  if(!ids.length)missing()
  return ids
}
export const management={
  'access.connect_app':{run:ctx=>{
    const {name,actions}=ctx.input
    if(!name.trim()||!actions.length||actions.some(k=>!ctx.actions.has(k)||['anyone','link'].includes(ctx.actions.get(k).places)))bad('Name the app and choose internal actions.')
    const key=ctx.put('app_key',{name,actions,made_by:ctx.who.id,key_hash:ctx.options.keyHash})
    return {id:key.id,issued:ctx.options.keyHash}
  }},
  'access.list_apps':{run:ctx=>ctx.rows('app_key').map(({key_hash,...r})=>r)},
  'access.stop_app':{run:ctx=>ctx.put('app_key',{id:ctx.get('app_key',ctx.input.app).id,stopped_at:ctx.at})},
  'access.invite':{run:invite},
  'access.change_person':{lookup:ctx=>ctx.get('person',ctx.input.person),run:changePerson},
  'access.remove_person':{lookup:ctx=>ctx.get('person',ctx.input.person),run:changePerson},
  'access.draft_role':{run:draftRole},'access.change_role':{run:changeRole},
  'access.list_roles':{run:ctx=>ctx.policy.roles.filter(r=>!ctx.input.role||ctx.input.role===r.id).map(r=>({...r,draft:ctx.rows('role_draft').findLast(d=>d.role===r.id&&!d.live)?.revision}))},
  'access.list_limits':{run:ctx=>ctx.policy.two_people_over},
  'access.set_limits':{run:ctx=>{
    const value=ctx.input.limits
    for(const [key,n] of Object.entries(value))if(!ctx.actions.get(key)?.asks_a_person||!Number.isSafeInteger(n)||n<0)bad('Choose an approval action and a positive amount.')
    ctx.put('limits',{id:'limits-'+ctx.who.company,value})
    return value
  }},
  'access.start_review':{run:review},'access.review':{run:reviewItem},
  'access.list_reviews':{run:ctx=>ctx.rows('review').filter(r=>!ctx.input.review||ctx.input.review===r.id).reverse().map(r=>({...r,items:ctx.rows('review_item').filter(item=>item.review_id===r.id)}))},
  'access.connect_assistant':{run:assistant},'access.stop_assistant':{run:stop},
  'access.list_assistants':{run:ctx=>ctx.rows('assistant').filter(r=>!ctx.input.assistant||ctx.input.assistant===r.id).map(({key_hash,...r})=>r)},
  'access.set_map':{run:ctx=>{if(!owner(ctx))deny('Only the owner can choose a tile provider.');return {configured:false}}}
}

import {refuse,missing} from '../../core/schema.js'
import {undo} from '../../core/act.js'
import {active,after,day} from '../../core/clock.js'
import {backups} from './backups.js'
import {management} from './manage.js'

const search=(row,term)=>!term||row.name.toLowerCase().includes(term.toLowerCase())
const filterLog=({input,who,state,options,rows:visible})=>{
  const {who:person,action,parcel,from,to,page}=input
  const rows=state.log.filter(e=>e.company===who.company&&(!person||e.person===person)&&
    (!action||e.action===action)&&(!parcel||e.says.includes(parcel)||e.changes.some(c=>c.id===parcel))&&
    (!from||e.at>=from)&&(!to||e.at<=to)).reverse()
  const conflicts=options.via==='page'&&who.grants.some(g=>g.role==='owner')?visible('edit_conflict'):[]
  return {conflicts,total:rows.length,rows:rows.slice((page-1)*50,page*50).map(({changes,...entry})=>({...entry,
    changes:changes.map(({table,id})=>({table,id}))}))}
}
function explain(ctx,user){
  const {can,policy,input,actions,at}=ctx
  const action=actions.get(input.action)
  return can(policy,user,action,{place:input.place,at})
}
function grantable(action,place){
  return action&&!['anyone','link'].includes(action.places)&&!(place&&action.places==='all')&&
    !['access.roles.approve','access.system.approve'].includes(action.needs)
}
function request({state,who,input,actions,at}){
  if(who.merchant||!grantable(actions.get(input.action),input.place)||Date.parse(input.until)<=Date.parse(at))refuse('bad_input','Choose an action and a future end time.')
  const id=crypto.randomUUID()
  const req={id,company:who.company,merchant:who.merchant,asked_by:who.id,action:input.action,kind:'grant',state:'waiting',
    place:input.place,note:input.why,grant_until:input.until,at,until:after(at,3*day)}
  state.approvals[id]=req
  return {request:id,until:req.until}
}
export function decideGrant(ctx,req){
  const {put,policy,who,at,actions,can}=ctx
  const person=ctx.get('person',req.asked_by)
  const action=actions.get(req.action)
  const verdict=can(policy,who,action,{place:req.place,at})
  if(!verdict.ok||verdict.waiting||person.merchant||req.grant_until<=at)refuse('not_allowed','This request cannot be granted here.')
  const source=who.grants.find(g=>{
    const role=policy.roles.find(r=>r.id===g.role)
    return !g.until&&active(g,at)&&role?.can.includes(action.needs)&&
      (role.where==='all'||role.where==='own'&&req.place&&g.places.includes(req.place))
  })
  if(!source||!grantable(action,req.place)||!active(person,at))refuse('not_allowed','This request cannot be granted here.')
  const limits=source.limits??policy.roles.find(r=>r.id===source.role)?.limits??{}
  const role=put('role',{name:action.title,can:[action.needs],where:req.place?'own':'all',limits})
  put('person',{id:person.id,grants:[...person.grants,{role:role.id,places:req.place?[req.place]:[],until:req.grant_until}]})
  return {role:role.id,granted:person.id}
}
export const accessActions={
  'access.log':{run:filterLog},
  'access.undo':{run:undo},
  'access.resolve_conflict':{run:ctx=>{
    if(!ctx.who.grants.some(g=>g.role==='owner')||ctx.options.via!=='page')missing()
    const entry=ctx.get('edit_conflict',ctx.input.conflict)
    ctx.put('edit_conflict',{id:entry.id,closed:true,decision:ctx.input.why})
    ctx.says='Resolved a phone conflict for '+entry.action+'. '+ctx.input.why
    return {resolved:entry.id}
  }},
  'access.list_actions':{run:({actions,input})=>[...actions.values()].filter(a=>!input.tool||a.name.startsWith(input.tool+'.'))},
  ...management,
  'access.list_people':{run:({rows,input,policy,can,who,action,at})=>rows('person').filter(p=>!p.guest&&!p.merchant&&search(p,input.text)
    &&(!p.grants.length||p.grants.some(g=>(!input.role||g.role===input.role)&&(!input.place||g.places.includes(input.place))&&g.places.some(place=>can(policy,who,action,{place,at}).ok))))},
  'access.list_places':{run:({rows,input})=>rows('place').filter(r=>search(r,input.text))},
  'access.change_place':{run:ctx=>{
    const {place,...values}=ctx.input
    if(values.area?.lat!=null)Object.assign(values,{lat:values.area.lat,lng:values.area.lng})
    if(place)ctx.get('place',place)
    const saved=ctx.put('place',{...values,id:place})
    if(values.kind==='hub'||ctx.rows('hub').some(row=>row.id===saved.id)){
      ctx.put('hub',{id:saved.id,...place?{}:{here:0,late:0,riders:'0',held:0,manager:'Unassigned'},...values,kind:values.kind==='hub'?'Hub':'Counter'})
    }
    return saved
  }},
  'access.who_can':{run:ctx=>ctx.rows('person').filter(p=>explain(ctx,p).ok).map(({id,name})=>({id,name}))},
  'access.explain':{run:ctx=>explain(ctx,ctx.get('person',ctx.input.person))},
  'access.ask':{run:request},
  'access.answer':{grant:decideGrant},
  'access.take_back':{run:({state,input,who})=>{
    const req=state.approvals[input.request]
    if(req?.asked_by!==who.id||req.state!=='waiting')missing()
    req.state='withdrawn'
    return {request:req.id,state:req.state}
  }},
  'access.list_approvals':{run:({state,who,input,at,can,policy,actions,action,options})=>Object.values(state.approvals).filter(r=>r.company===who.company&&!r.quote&&!who.merchant&&
    (r.asked_by===who.id||can(policy,who,action,{place:r.place,at}).ok)).flatMap(r=>{
      const own=r.asked_by===who.id
      const reviewable=!own&&[actions.get(r.action),actions.get('access.answer')].every(task=>{
        if(!task)return false
        const places=r.scope?.map(row=>row.place)??[r.place]
        return places.every(place=>{
          const verdict=can(policy,who,task,{place,amount:r.amount,at})
          return verdict.ok&&!verdict.waiting
        })
      })
      if(r.merchant&&!reviewable&&!own)return []
      const visible=(reviewable||own)&&!who.assistant&&!['browser_tool','mcp'].includes(options.via)
      const {scope,...request}=r
      return [{...request,reviewable,input:visible?r.input:undefined,author:state.tables.person.find(p=>p.id===r.asked_by)?.name,state:r.state==='waiting'&&r.until<=at?'expired':r.state}]
    })
    .filter(r=>!input.state||(input.state==='waiting')===(r.state==='waiting'))},
  ...backups,
  'access.system_check':{run:({state,policy,who,actions,at,contracts})=>({
    demo:true,checks:[
      ['Made-up records only',state.example===true],
      ['A person is active',active(who,at)],
      ['Each role has permissions',policy.roles.every(role=>Array.isArray(role.can))],
      ['All actions have a permission',[...actions.values()].every(a=>!!a.needs)],
      ['Each undo has an action',[...actions.values()].every(a=>!a.undo||actions.has(a.undo))],
      ['The log has times',state.log.every(item=>!!item.at)],
      ['This firm has an owner',state.tables.person.some(p=>p.company===who.company&&active(p,at)&&p.grants.some(g=>g.role==='owner'&&active(g,at)))],
      ['Rate card is present',!!contracts.card.rates.next_day_city]
    ]
  })}
}

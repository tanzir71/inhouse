import {can} from './can.js'
import {after,hour,day,active} from './clock.js'
import {canonical,missing,refuse,validate,ActionError} from './schema.js'
import {appendLog} from './log.js'

const deny=verdict=>refuse(verdict.code,verdict.reason,verdict.code==='not_allowed'?{ask:'access.ask'}:{})
const byId=(state,table,id)=>state.tables[table]?.find(r=>r.id===id)
const randomId=()=>crypto.randomUUID()
const pending=(req,now)=>req.state==='waiting'&&req.until>now
function policyFor(base,state,company){
  const overrides=(state.tables.role??[]).filter(role=>role.company===company&&!role.closed)
  const roles=new Map(base.roles.map(role=>[role.id,role]))
  for(const role of overrides)roles.set(role.id,role)
  const limits=(state.tables.limits??[]).find(r=>r.company===company&&!r.closed)
  return {...base,roles:[...roles.values()],two_people_over:{...base.two_people_over,...limits?.value}}
}
function identity(db,actor){
  if(!actor?.id)return {id:'visitor',name:'Visitor',grants:[]}
  const linked=actor.link&&byId(db,'links',actor.link)
  const who=byId(db,'person',linked?.person_id??actor.id)
  if(!who)return {id:actor.id,active:false}
  const user={...who}
  if(user.merchant){
    const settings=(db.tables.merchant_can??[]).filter(row=>row.company===user.company&&!row.closed)
    user.shop_rules={...settings.find(r=>!r.merchant)?.can,...settings.find(r=>r.merchant===user.merchant)?.can}
  }
  for(const [key,table] of [['assistant','assistant'],['key','shop_key'],['link','links']]){
    if(!actor[key])continue
    const item=byId(db,table,actor[key])
    if(!item||item.company!==who.company||item.person_id&&item.person_id!==who.id)return {...user,active:false}
    user[key]=item
  }
  return user
}
function changeset(state,who,action,policy,options){
  const changes=new Map()
  const check=record=>can(policy,who,action,{record,at:state.now,via:options.via})
  const visible=(table,row)=>row&&row.company===who.company&&!row.closed&&check(row).ok
  const rows=table=>(state.tables[table]??[]).filter(r=>visible(table,r))
  function get(table,id){
    const row=byId(state,table,id)
    if(!visible(table,row))missing()
    return row
  }
  function put(table,values,{internal=false}={}){
    if(action.kind==='read')refuse('failed','A read cannot change records.')
    const id=values.id??randomId(), key=table+':'+id
    const list=state.tables[table]??=[]
    const i=list.findIndex(r=>r.id===id)
    const before=i>=0?list[i]:null
    if(before&&(before.company!==who.company||(!internal&&!check(before).ok)))missing()
    const after={...before,...values,id,company:who.company,version:(before?.version??0)+1,changed_by:who.id,changed_at:state.now}
    if(!internal&&!check(after).ok)missing()
    changes.set(key,{table,id,before:changes.has(key)?changes.get(key).before:before,after})
    if(i<0)list.push(after)
    else list[i]=after
    return after
  }
  return {changes,rows,get,put}
}

export function createActions({store,contracts,handlers}){
  const actions=new Map(contracts.actions.map(a=>[a.name,a]))
  function prepare(state,action,input,who,options){
    const policy=policyFor(contracts.roles,state,who.company)
    const basic=can(policy,who,action,{place:input.hub??input.place,at:state.now,via:options.via})
    if(!basic.ok)deny(basic)
    const impl=handlers[action.name]
    if(!impl)refuse('not_allowed','This action is not available in this build.')
    const ctx={state,action,who,policy,options,input,actions,at:state.now,contracts,can,
      ...changeset(state,who,action,policy,options)}
    ctx.record=impl.lookup?.(ctx)
    const amount=ctx.amount=impl.amount?.(ctx)??0
    const verdict=can(policy,who,action,{record:ctx.record,place:input.hub??input.place,amount,at:state.now,via:options.via})
    if(!verdict.ok)deny(verdict)
    const seen=input.seen_version??options.seen_version
    if(ctx.record&&seen!=null&&ctx.record.version!==seen){
      refuse('conflict','This changed while you were working. Choose which lines to keep.',{
        theirs:ctx.record,yours:input.changes??input,by:ctx.record.changed_by,version:ctx.record.version})
    }
    const two=amount>(policy.two_people_over[action.name]??Infinity)
    const confirm=action.asks_a_person&&!options.confirm
    ctx.waiting=verdict.waiting||impl.approval?.(ctx)||(two?'Someone else must also approve this.':confirm?'Review and confirm this action.':null)
    ctx.mustBeDifferent=two||!!verdict.waiting&&!who.assistant&&options.via!=='browser_tool'||!!impl.independent?.(ctx)
    return {ctx,impl}
  }

  function apply(state,action,input,who,options){
    const {ctx,impl}=prepare(state,action,input,who,options)
    if(ctx.waiting&&!options.dry_run){
      const id=randomId()
      const assistant=!!who.assistant||['browser_tool','mcp'].includes(options.via)
      const request={id,company:who.company,merchant:who.merchant,asked_by:who.id,assistant:who.assistant?.id,
        action:action.name,input,place:ctx.record?.place??ctx.record?.hub??input.hub??input.place,amount:ctx.amount,note:options.why??'',at:state.now,until:after(state.now,assistant?hour/4:3*day),
        state:'waiting',different:ctx.mustBeDifferent,reason:ctx.waiting,version:ctx.record?.version}
      if(impl.review)request.scope=impl.review(ctx)
      if(who.merchant&&action.name==='parcels.add_order'&&assistant){
        const copy=structuredClone(state)
        const test=prepare(copy,action,input,who,{...options,dry_run:true})
        const quote=test.impl.run(test.ctx)
        request.quote={orders:quote.orders,ready:quote.ready??quote.added?.length,cash_shown:quote.cash_shown,charge_shown:quote.charge_shown,fix:quote.fix,already_here:quote.already_here}
        request.key=who.key?.id
        state.approvals[id]=request
        return {reply:{ok:false,code:'waiting',say:ctx.waiting,request:id,link:'#/m/connect?request='+id}}
      }
      state.approvals[id]=request
      return {reply:{ok:false,code:'waiting',say:ctx.waiting,request:id,link:'#/access/approvals?request='+id}}
    }
    if(action.name==='parcels.answer_shop_request'){
      const req=state.approvals[input.request]
      if(!req?.quote||req.asked_by!==who.id||!who.merchant||req.merchant!==who.merchant||req.action!=='parcels.add_order'||who.key||who.assistant||options.via!=='page')missing()
      if(req.key&&!active(byId(state,'shop_key',req.key),state.now))missing()
      return approve(ctx,true)
    }
    if(action.name==='access.answer')return approve(ctx)
    const result=impl.run(ctx)
    return {reply:{ok:true,result},changes:[...ctx.changes.values()],says:ctx.says,waiting:ctx.waiting}
  }

  function approve({state,input,who,options,policy},shop=false){
    const req=state.approvals[input.request]
    if(!req||req.company!==who.company||who.merchant&&who.merchant!==req.merchant)missing()
    if(!shop){
      if(req.quote||who.merchant)missing()
      const task=actions.get(req.action)
      if(!task)missing()
      for(const action of [actions.get('access.answer'),task]){
        const permission=can(policy,who,action,{at:state.now,place:req.place,amount:req.amount??0})
        if(!permission.ok||permission.waiting)missing()
      }
    }
    if(!pending(req,state.now))refuse('too_late','This request was answered or expired.')
    if(req.asked_by===who.id&&!shop)refuse('not_allowed','Ask another person to decide this request.')
    let changes=[],result
    if(input.yes&&req.kind==='grant'){
      const ctx={state,input,who,options,actions,at:state.now,policy:policyFor(contracts.roles,state,who.company),can}
      Object.assign(ctx,changeset(state,who,actions.get('access.answer'),ctx.policy,options))
      result=handlers['access.answer'].grant(ctx,req)
      changes=[...ctx.changes.values()]
    }else if(input.yes){
      const requester=identity(state,{id:req.asked_by,assistant:req.assistant,key:req.key})
      const task=actions.get(req.action)
      if(!active(requester,state.now)||!task)refuse('not_allowed','The original access has ended.')
      const original=prepare(state,task,req.input,requester,{confirm:true,seen_version:req.version})
      const confirmed=prepare(state,task,req.input,who,{confirm:true,seen_version:req.version})
      const {ctx,impl}=confirmed
      if(req.assistant&&!active(requester.assistant,state.now))refuse('not_allowed','The assistant key is no longer valid.')
      if(ctx.waiting==='The amount is above your approval limit.')refuse('over_limit',ctx.waiting)
      if(original.ctx.record?.id!==ctx.record?.id)missing()
      if(impl.review){
        const reviewed=canonical(req.scope)
        if(!req.scope||reviewed!==canonical(impl.review(original.ctx))||reviewed!==canonical(impl.review(ctx)))
          refuse('conflict','The records in this request have changed. Ask for a fresh review.')
      }
      ctx.approved_by=who.id
      ctx.requester=requester
      result=impl.run(ctx)
      if(shop&&canonical([result.orders,result.fix,result.already_here])!==canonical([req.quote.orders,req.quote.fix,req.quote.already_here]))refuse('conflict','Ask for a new preview. The available orders changed.')
      changes=[...ctx.changes.values()]
      appendLog(state,who,task,{ok:true,result},options,changes,ctx.says)
    }
    Object.assign(req,{state:input.yes?'approved':'declined',answered_by:who.id,answer:input.note,answered_at:state.now})
    return {reply:{ok:true,result:{decision:req.state,result}}}
  }

  function execute(state,name,raw,actor,options){
    const who=identity(state,actor)
    const action=actions.get(name)
    let fingerprint
    try{
      if(!action)refuse('not_allowed','There is no rule for that action.')
      const input=validate(action.input,raw)
      const permission=can(policyFor(contracts.roles,state,who.company),who,action,{via:options.via,at:state.now,place:input.place??input.hub})
      if(!permission.ok)deny(permission)
      const key=options.once&&!options.dry_run?canonical([who.company,who.id,actor?.key,actor?.assistant,actor?.link,options.once]):null
      fingerprint=key&&canonical([name,input,options.via,who.grants,who.person_can,who.shop_rules,who.assistant?.can,who.key?.can])
      const receipt=key&&state.receipts[key]
      if(receipt){
        if(receipt.fingerprint!==fingerprint)refuse('bad_input','This request key was used for different data.')
        return receipt.reply
      }
      const draft=action.kind==='read'?state:structuredClone(state)
      const outcome=apply(draft,action,input,who,options)
      if(options.dry_run)return {ok:true,result:{preview:outcome.reply.result,changes:outcome.changes??[],waiting:outcome.waiting??null}}
      if(who.assistant){
        const assistant=byId(draft,'assistant',who.assistant.id)
        assistant.used=(assistant.used??0)+1
      }
      const reply=appendLog(draft,who,action,outcome.reply,options,outcome.changes,outcome.says)
      if(key)draft.receipts[key]={fingerprint,reply}
      Object.assign(state,draft)
      return reply
    }catch(error){
      let reply
      if(error instanceof ActionError)reply=error.reply
      else if(error instanceof RangeError)reply={ok:false,code:'bad_input',say:error.message}
      else {console.error(error);reply={ok:false,code:'failed',say:'Nothing changed. Try again.'}}
      if(!options.dry_run&&actor?.link&&reply.code==='conflict'&&['parcels.record_try','visits.check_in','visits.save_visit','plan.save_count'].includes(name)){
        const id=randomId()
        const conflicts=state.tables.edit_conflict??=[]
        conflicts.push({id,company:who.company,who:who.id,action:name,at:state.now,phone:raw,saved:reply.theirs?{version:reply.theirs.version,state:reply.theirs.state??reply.theirs.status}:{note:reply.say}})
        reply={ok:false,code:'conflict',review:id,say:'Both versions saved for review in the Log.'}
        if(options.once&&fingerprint)state.receipts[canonical([who.company,who.id,actor.key,actor.assistant,actor.link,options.once])]={fingerprint,reply}
      }
      return options.dry_run?reply:appendLog(state,who,action??{name},reply,options)
    }
  }
  async function act(name,input={},actor={},options={}){
    // Approval is reachable only through access.answer and its own permission check.
    const {once,why,dry_run=false,confirm=false,via='page',seen_version}=options
    const secret=!dry_run&&['parcels.make_shop_key','access.connect_assistant','access.connect_app','parcels.set_shop_news'].includes(name)?
      crypto.randomUUID().replaceAll('-','')+crypto.randomUUID().replaceAll('-',''):null
    const keyHash=secret?Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(secret))),b=>b.toString(16).padStart(2,'0')).join(''):null
    const reply=await store.transaction(state=>execute(state,name,input,actor,{once,why,dry_run,confirm,via,seen_version,keyHash,mark:options.mark}),{logOnly:actions.get(name)?.kind==='read'&&!actor?.assistant&&!once,readOnly:dry_run})
    if(secret&&reply.ok&&reply.result?.issued===keyHash){
      delete reply.result.issued
      reply.result.secret=secret
    }else if(secret&&reply.result)delete reply.result.issued
    return reply
  }
  act.allowed=(names,actor)=>store.transaction(state=>{
    const who=identity(state,actor),policy=policyFor(contracts.roles,state,who.company)
    return names.filter(name=>can(policy,who,actions.get(name),{via:'browser_tool',at:state.now}).ok)
  },{readOnly:true})
  return act
}

export function undo(ctx){
  const {state,who,input,actions,policy,at,put}=ctx
  const entry=state.log.find(e=>String(e.id)===String(input.entry)&&e.company===who.company)
  if(!entry)missing()
  if(!entry.undo_until||entry.undo_until<=at||entry.undone_by)refuse('too_late','This change can no longer be undone.')
  const task=actions.get(entry.action)
  if(['pay.hold_line','pay.came_back'].includes(entry.action))refuse('not_allowed','Use the payment review page for this change.')
  for(const {table,id,before,after} of entry.changes){
    const current=byId(state,table,id)
    if(current?.version!==after.version)refuse('conflict','Another change was saved after this one. Nothing was undone.')
    const verdict=can(policy,who,task,{record:current,at})
    if(!verdict.ok||verdict.waiting)refuse('not_allowed','You cannot undo this change.')
    const restored=before??{id,closed:true}
    const next=put(table,restored)
    for(const key of Object.keys(next))if(before&&!Object.hasOwn(before,key)&&!['version','changed_at','changed_by'].includes(key))delete next[key]
  }
  entry.undone_by=state.sequence+1
  ctx.says='Undid '+entry.action
  return {undone:entry.id}
}

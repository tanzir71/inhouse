import {shopFields} from '../rules/shop.js'
import {custody,safeParcel,invalid,select} from '../tools/parcels/actions.js'
import {priceOfParcel,answerCost,orderKey} from '../rules/price.js'
import {areas} from '../tools/parcels/fields.js'
import {missing,refuse} from '../core/schema.js'
import {merchantStatement,merchantCharge} from '../rules/statement.js'
import {day,after} from '../core/clock.js'

const unique=list=>[...new Set(list)]
function limited(list){
  if(!list.length||list.length>500||list.some(key=>typeof key!=='string'||!key.trim()))invalid('Choose between one and 500 numbers.')
  return list
}
function shop(ctx){
  const key=ctx.who.merchant??ctx.input.merchant
  if(!key||ctx.who.merchant&&ctx.input.merchant&&ctx.input.merchant!==key)missing()
  const found=ctx.state.tables.merchant.find(m=>m.company===ctx.who.company&&m.id===key&&!m.closed)
  if(!found)missing()
  return found
}
function allows(ctx,name){
  return ctx.can(ctx.policy,ctx.who,ctx.actions.get(name),{at:ctx.at,via:ctx.options.via}).ok
}
function findMany(ctx){
  const parcels=ctx.rows('parcel').map(p=>safeParcel(ctx,p))
  const phone=s=>String(s).replace(/[^0-9]/g,'').replace(/^254/,'0')
  return limited(ctx.input.numbers).map(value=>{
    const key=orderKey(value)
    let matches=parcels.filter(p=>orderKey(p.their_number)===key)
    if(!matches.length)matches=parcels.filter(p=>p.id===key)
    if(!matches.length&&phone(key).length>=8)matches=parcels.filter(p=>phone(p.phone)===phone(key))
    return {number:value,matches}
  })
}
function price(ctx){
  const zone=areas[ctx.input.area]
  if(!zone)invalid('Choose an area from the list.','area')
  const plan=ctx.who.merchant?shop(ctx).plan:'standard'
  return priceOfParcel({...ctx.input,zone,plan},ctx.contracts.card)
}
function problems(ctx){
  const {state,why}=ctx.input
  return ctx.rows('problem').filter(r=>(r.state==='open'?'waiting':r.state)===state&&(!why||why===r.why)).map(r=>{
    const parcel=safeParcel(ctx,ctx.get('parcel',r.parcel))
    return {...r,order:{...parcel,issue_id:r.id,is_return:!!r.return_id,issue_kind:r.why??'asked'},reason:r.reason??r.text,why:r.why??'asked'}
  })
}
function answer(ctx){
  const {answer,day,slot,phone,address}=ctx.input
  if(answer==='fix_phone'&&!phone)invalid('Enter the correct phone number.')
  if(answer==='fix_address'&&!address?.trim())invalid('Enter the correct address.')
  if(day&&(day<ctx.at.slice(0,10)||new Date(day).getUTCDay()===0))invalid('Choose an open delivery day.')
  const answered=[]
  for(const id of unique(limited(ctx.input.parcels))){
    const p=ctx.get('parcel',id)
    const chosen=ctx.input.issues?.[id]
    const issue=ctx.rows('problem').find(r=>r.parcel===id&&r.state==='open'&&(!chosen||chosen===r.id))
    if(chosen&&!issue)refuse('conflict','Someone already answered. Open the list again.')
    if(issue?.return_id){
      if(!ctx.who.merchant||!['bring_back','decline_return'].includes(answer))invalid('The shop must accept or decline this return.')
      const accepted=answer==='bring_back'
      const cost=accepted?14000:0
      ctx.put('return_ask',{id:issue.return_id,state:accepted?'accepted':'declined',answer:accepted?'yes':'no',answered_at:ctx.at})
      ctx.put('problem',{id:issue.id,answer,cost,state:accepted?'coming_back':'answered',answered_at:ctx.at,answered_by:ctx.who.id})
      if(accepted)ctx.put('parcel',{id,return_requested:true})
      answered.push({id,cost})
      continue
    }
    if(answer==='decline_return'||p.status==='delivered')invalid('Choose a return request or reply to the customer.')

    if(!issue&&answer!=='bring_back')refuse('conflict','This one already has an answer. Open the list again.')
    if(answer==='bring_back'&&['returned','returning','cancelled'].includes(p.status))invalid('This parcel is already coming back or cancelled.')
    const {cost,refused}=answerCost({answer,tries_used:p.tries})
    if(refused)invalid('Three tries have already been used.')
    const changes={answer,answer_cost:cost}
    if(answer==='fix_phone')changes.phone=phone
    if(answer==='fix_address')changes.address=address
    if(answer==='bring_back')changes.return_fee=cost
    if(day)changes.day=day
    if(slot)changes.slot=slot
    const back=answer==='bring_back'
    if(p.status==='failed'||back&&p.status==='at_hub')custody(ctx,p,back?'returning':'at_hub',p.hub,changes,answer.replaceAll('_',' '))
    else ctx.put('parcel',{id,...changes,return_requested:back})
    ctx.put('problem',{id:issue?.id,parcel:id,merchant:p.merchant,answer,cost,state:back?'coming_back':'answered',answered_at:ctx.at,answered_by:ctx.who.id})
    answered.push({id,cost})
  }
  ctx.says='Answered for '+answered.length+' parcels'
  return answered
}
function askPickup(ctx){
  const merchant=shop(ctx),{day,slot,parcels,address,cancel}=ctx.input
  if(day<ctx.at.slice(0,10)||new Date(day).getUTCDay()===0)invalid('Choose a pickup day from Monday to Saturday.')
  const old=ctx.rows('pickup').find(p=>p.merchant===merchant.id&&p.day===day&&p.slot===slot&&p.state==='planned')
  if(cancel&&!old)missing()
  if(old?.scans?.length)invalid('The rider has started scanning. Finish the hand-over first.')
  const available=ctx.rows('parcel').filter(p=>p.merchant===merchant.id&&p.status==='new'&&(!p.pickup||p.pickup===old?.id))
  const items=cancel?[]:available.slice(0,parcels??available.length).map(p=>p.id)
  const pickup=ctx.put('pickup',{id:old?.id,day,slot,merchant:merchant.id,name:merchant.name,hub:'kilimani',address:address??old?.address??'Moi Avenue, 2nd floor',
    parcels:parcels??items.length,items,scans:[],state:cancel?'cancelled':'planned'})
  for(const p of available)if(items.includes(p.id)||old&&p.pickup===old.id)ctx.put('parcel',{id:p.id,pickup:items.includes(p.id)?pickup.id:null})
  return pickup
}
function handOver(ctx){
  const {record:r,input:{count,left_behind=[]}}=ctx
  if(r.state!=='planned')invalid('That hand-over is already closed.')
  const items=r.items??[],scanned=unique(r.scans??[])
  if(count>items.length||left_behind.some(id=>!items.includes(id)||scanned.includes(id)))invalid('Check the list against what the rider scanned.')
  const remaining=items.filter(id=>!scanned.includes(id)&&!left_behind.includes(id))
  const done=!remaining.length&&scanned.length===count&&scanned.every(id=>items.includes(id))
  if(done){
    for(const id of scanned){
      const p=ctx.get('parcel',id)
      if(p.status==='new')custody(ctx,p,'picked_up',r.rider??'Pickup rider',{picked_up_at:ctx.at},'Handed over')
    }
    for(const id of left_behind)ctx.put('parcel',{id,pickup:null,left_behind:true})
  }
  ctx.put('pickup',{id:r.id,count,left_behind,remaining,state:done?'sealed':'planned',handed_over_at:done?ctx.at:null})
  return {done,scanned:scanned.length,remaining}
}
function message(ctx){
  const ids=unique(limited(ctx.input.parcels))
  for(const id of ids){
    const p=ctx.get('parcel',id)
    ctx.put('message',{parcel:id,merchant:p.merchant,text:ctx.input.text,state:'queued',at:ctx.at})
  }
  return {queued:ids.length}
}
function shopPage(ctx){
  const merchant=shop(ctx)
  const data=ctx.rows('shop_page').find(s=>s.merchant===merchant.id)??{name:merchant.name,merchant:merchant.id,colour:'#216955',show:{},messages:{},languages:['English']}
  const people=allows(ctx,'parcels.set_shop_person')?ctx.rows('person').filter(p=>p.merchant===merchant.id).map(p=>select(p,['id','name','phone','last','grants','person_can'])):[]
  const keys=allows(ctx,'parcels.stop_shop_key')?ctx.rows('shop_key').filter(r=>r.merchant===merchant.id).map(k=>select(k,['id','name','kind','note','last','orders','can','a_day','last_at','until','at'])):[]
  const news=allows(ctx,'parcels.set_shop_news')?ctx.rows('shop_news').filter(r=>r.merchant===merchant.id).map(r=>select(r,['url','events','on','state','last_ok_at','fails','deliveries'])):[]
  const activity=people.length?ctx.state.log.filter(e=>e.company===ctx.who.company&&e.merchant===merchant.id&&e.changes.length).slice(-15).reverse().map(e=>select(e,['id','author','says','at','result'])):[]
  const requests=Object.values(ctx.state.approvals).filter(r=>r.asked_by===ctx.who.id&&r.merchant===merchant.id&&r.quote&&r.state==='waiting'&&r.until>ctx.at).map(r=>({...select(r,['id','input','quote']),ends_at:r.until}))
  return {...data,show:shopFields(data.show),plan:merchant.plan,people,keys,news,activity,requests,can:ctx.who.shop_rules}
}
const reserved=new Set('api app demo docs m t r o v q c mcp trial data contracts assets admin setup access login track parcels visits plan pay checks guide index server'.split(' '))
function applyMark(ctx,fields){
  if(fields.remove_logo)fields.logo=null
  else if(fields.logo){
    if(!/^data:image\/(?:webp|png);base64,[\w+/=]+$/.test(ctx.options.mark??''))invalid('Choose a shop or courier logo.')
    fields.logo=ctx.options.mark
  }
  delete fields.remove_logo
}
function courierPage(ctx){
  if(ctx.who.merchant||ctx.who.key||ctx.who.assistant||ctx.options.via!=='page')missing()
  const fields={...ctx.input}
  if(!fields.name.trim()||fields.name.length>60||!/^#[a-f0-9]{6}$/i.test(fields.colour))invalid('Choose a name and colour.')
  fields.mobile_money=fields.mobile_money?.trim()||''
  if(fields.mobile_money&&!/^\+?[\d ()-]{5,26}$/.test(fields.mobile_money))invalid('Enter a mobile money number.')
  applyMark(ctx,fields)
  return ctx.put('courier_page',{id:ctx.who.company,...fields})
}
function setPage(ctx){
  const merchant=shop(ctx),fields={...ctx.input}
  applyMark(ctx,fields)
  if(fields.colour&&!/^#[0-9a-f]{6}$/i.test(fields.colour))invalid('Choose a six digit colour.')
  if(fields.address!==undefined){
    const slug=fields.address.trim().toLowerCase()
    if(!/^[a-z][a-z0-9-]{2,29}$/.test(slug)||reserved.has(slug)||ctx.state.tables.shop_page.some(s=>s.merchant!==merchant.id&&s.address===slug))invalid('Choose a different address for your shop.')
    fields.address=slug
  }
  if(fields.messages)fields.messages.on_the_way=true
  return ctx.put('shop_page',{...fields,merchant:merchant.id,id:merchant.id})
}
function merchantCan(ctx){
  const {merchant,can}=ctx.input
  if(merchant)shop(ctx)
  const choices=ctx.policy.roles.find(r=>r.id==='merchant').can
  if(Object.entries(can).some(([key,value])=>!choices.includes(key)||typeof value!=='boolean'))invalid('Choose one of the shop permissions.')
  return ctx.put('merchant_can',{id:ctx.who.company+'-'+(merchant??'default'),merchant,can})
}
function invite(ctx){
  const list=unique(limited(ctx.input.merchants))
  for(const id of list){
    const merchant=ctx.get('merchant',id)
    ctx.put('merchant',{id,invited_at:ctx.at,status:'Invited'})
    ctx.put('message',{merchant:id,text:'Open your shop with '+merchant.name,state:'queued',type:'invite',at:ctx.at})
  }
  return {invited:list.length}
}
function person(ctx){
  const merchant=shop(ctx),{person,name,phone,can}=ctx.input
  const current=person?ctx.get('person',person):null
  if(current&&(current.merchant!==merchant.id||person===ctx.who.id||current.grants.some(g=>g.role==='merchant'&&!current.person_can)))invalid('The owner keeps control of this account.')
  if(!current&&(!name?.trim()||!phone))invalid('Enter a name and phone number.')
  const roles=ctx.policy.roles.filter(r=>r.id.startsWith('merchant_'))
  const role=roles.find(r=>can.length===r.can.length&&can.every(k=>r.can.includes(k)))
  if(!role||ctx.who.merchant&&can.some(key=>!ctx.contracts.actions.some(a=>a.needs===key&&allows(ctx,a.name))))invalid('Choose a shop role within your own permissions.')
  const saved=ctx.put('person',{id:person,merchant:merchant.id,name:name??current?.name,phone:phone??current?.phone,active:true,person_can:can,grants:[{role:role.id}]})
  return select(saved,['id','name','grants'])
}
function remove(ctx){
  const p=ctx.get('person',ctx.input.person)
  if(!p.merchant||p.id===ctx.who.id||p.grants.some(g=>g.role==='merchant'))invalid('An owner cannot be removed here.')
  ctx.put('person',{id:p.id,active:false,closed:true})
  for(const key of ctx.rows('shop_key').filter(k=>k.person_id===p.id))ctx.put('shop_key',{id:key.id,closed:true})
  return {removed:p.id}
}
function makeKey(ctx){
  const {name,can,a_day}=ctx.input
  if(!ctx.who.merchant||!can.length||can.some(k=>!ctx.policy.shop_keys.may_have.includes(k)||!ctx.contracts.actions.some(a=>a.needs===k&&allows(ctx,a.name))))invalid('Choose permissions available to this shop.')
  const key=ctx.put('shop_key',{name,until:ctx.input.assistant?new Date(Date.parse(ctx.at)+90*86400000).toISOString():null,can:unique(can),a_day,merchant:ctx.who.merchant,person_id:ctx.who.id,used:0,hash:ctx.options.keyHash,at:ctx.at})
  return {id:key.id,issued:ctx.options.keyHash}
}
function news(ctx){
  if(!ctx.input.on){
    const merchant=shop(ctx)
    const saved=ctx.rows('shop_news').find(r=>r.merchant===merchant.id)
    if(saved)ctx.put('shop_news',{id:saved.id,on:false,deliveries:(saved.deliveries??[]).map(d=>
      d.next_at?{...d,gave_up_at:ctx.at,next_at:null}:d)})
    return {on:false}
  }
  let url
  try{url=new URL(ctx.input.url)}catch{invalid('Enter an HTTPS address.')}
  if(url.protocol!=='https:'||url.username||url.password||!url.hostname.includes('.')||/^(?:\d+\.){3}\d+$|\.local$|\.internal$|\.localhost$/.test(url.hostname))invalid('Enter a public HTTPS address.')
  const merchant=shop(ctx)
  const now=Date.parse(ctx.at)
  const stamp=minutes=>new Date(now+minutes*60000).toISOString()
  const deliveries=ctx.rows('parcel').filter(p=>p.merchant===merchant.id).slice(0,3).map((p,i)=>({
    code:p.id,event:ctx.input.events[i%ctx.input.events.length],...[
      {tries:1,arrived_at:stamp(-2)},{tries:2,next_at:stamp(5)},{tries:15,gave_up_at:stamp(-80)}
    ][i]
  }))
  if(ctx.input.on&&!ctx.input.events.length)invalid('Choose at least one event.')
  ctx.put('shop_news',{id:merchant.id,merchant:merchant.id,...ctx.input,state:'Saved',deliveries:ctx.input.events.length?deliveries:[],hash:ctx.options.keyHash})
  return {issued:ctx.options.keyHash}
}
export function explainShop(ctx){
  const merchant=shop(ctx)
  const summary=ctx.rows('shop_statement').find(r=>r.merchant===merchant.id)??{collected:0,delivery_and_weight:0,cash_fee:0,returns:0,return_fee:14000,third_tries:0,third_try_fee:10000,hand_carried:0,hand_carried_fee:8000}
  const questions=ctx.rows('pay_question').filter(q=>q.merchant===merchant.id)
  const parcels=ctx.rows('parcel').filter(p=>p.merchant===merchant.id&&!p.shop)
  const receipts=ctx.rows('return_ask').filter(r=>r.merchant===merchant.id&&r.received_at&&!r.pay_line)
  const lines=[]
  for(const p of parcels){
    if(!['delivered','returned'].includes(p.status))continue
    const parts=p.pay_line?[]:[p]
    if(receipts.some(r=>r.parcel===p.id))parts.push({...p,id:'return-'+p.id,status:'returned',tries:0})
    for(const item of parts){
      const questioned=questions.some(q=>q.line===item.id&&q.state==='open')
      lines.push({id:item.id,their_number:p.their_number,recipient:safeParcel(ctx,p).recipient,status:item.status,questioned,...merchantCharge(item)})
    }
  }
  if(ctx.input.order)return lines.find(r=>r.id===ctx.input.order||r.their_number===ctx.input.order)??missing()
  const totals={...summary,questioned:0}
  for(const r of lines){
    if(r.questioned)totals.questioned+=r.net
    if(summary.id&&!r.id.startsWith('return-')&&!parcels.find(p=>p.id===r.id)?.changed_by)continue
    totals.collected+=r.collected
    if(r.back)totals.returns++
    else totals.delivery_and_weight+=r.fee-r.cashFee-r.third
    if(r.third)totals.third_tries++
    totals.cash_fee+=r.cashFee
  }
  return {...totals,...merchantStatement(totals),lines,questions}

}
function question(ctx){
  const merchant=shop(ctx),{line,account,plan,text}=ctx.input
  if(line&&ctx.get('parcel',line.replace(/^return-/, '')).merchant!==merchant.id)missing()
  if(line&&ctx.rows('pay_question').some(q=>q.line===line&&q.state==='open'))invalid('This question is already with accounts.')
  if(account&&(ctx.who.key||ctx.who.assistant||ctx.options.via!=='page'))invalid('The owner must ask for an account change in person.')
  const state=account?'call_existing_number':'open'
  const saved=ctx.put('pay_question',{merchant:merchant.id,line,text,plan,account,at:ctx.at,state})
  return {id:saved.id,state}
}
export const merchantActions={
  'parcels.price_order':{run:price},'parcels.find_many':{run:findMany},'parcels.list_problems':{run:problems},
  'parcels.answer_problem':{run:answer},'parcels.ask_pickup':{run:askPickup},
  'parcels.hand_over':{lookup:ctx=>ctx.get('pickup',ctx.input.pickup),run:handOver},
  'parcels.message_customers':{run:message},'parcels.shop_page':{run:shopPage},'parcels.set_shop_page':{run:setPage},
  'parcels.set_courier_page':{run:courierPage},
  'parcels.set_merchant_can':{run:merchantCan},'parcels.invite_merchant':{run:invite},
  'parcels.set_shop_person':{run:person},'parcels.remove_shop_person':{run:remove},
  'parcels.make_shop_key':{run:makeKey},
  'parcels.answer_shop_request':{lookup:ctx=>ctx.state.approvals[ctx.input.request]},
  'parcels.stop_shop_key':{lookup:ctx=>ctx.get('shop_key',ctx.input.key),run:ctx=>{
    ctx.put('shop_key',{id:ctx.record.id,revoked:true,closed:true})
    return {stopped:true}
  }},
  'parcels.set_shop_news':{run:news},
  'parcels.set_shop_sheet':{run:ctx=>{
    if(!ctx.who.merchant||ctx.who.assistant||ctx.who.key||ctx.options.via!=='page')missing()
    const url=new URL(ctx.input.url)
    if(url.protocol!=='https:'||!url.hostname.includes('.')||url.username||url.password)invalid('Enter a public HTTPS address.')
    for(const row of ctx.rows('shop_key').filter(r=>r.kind==='sheet'))ctx.put('shop_key',{id:row.id,closed:true})
    const saved=ctx.put('shop_key',{merchant:ctx.who.merchant,kind:'sheet',name:'Order sheet',person_id:ctx.who.id,note:'Demo · no file fetched',a_day:2000,can:['parcels.orders.add']})
    return {id:saved.id}
  }},
  'pay.explain':{run:explainShop},'pay.ask_about_line':{run:question},'pay.ask_new_account':{run:question},'pay.ask_plan':{run:question}
}

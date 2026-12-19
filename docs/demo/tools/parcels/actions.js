import {customerNotice} from '../../rules/shop.js'
import {refuse,missing} from '../../core/schema.js'
import {hour,after} from '../../core/clock.js'
import {priceOfParcel,placeManyOrders,orderKey,orderProblem} from '../../rules/price.js'
import {areas,parseOrder,reference} from './fields.js'
import {cents,sum} from '../../core/money.js'
import {move} from '../plan/buy.js'
import {customerTrack} from '../../track/actions.js'

export const invalid=(message,field)=>refuse('bad_input',message,{field})
export const lookup=({get,input})=>get('parcel',input.parcel)
export const select=(source,keys)=>Object.fromEntries(keys.filter(k=>Object.hasOwn(source,k)).map(k=>[k,source[k]]))
const sharedFields=['their_number','recipient','phone','address','area','landmark','contents','pieces','cash','weight_g','paid','note']
function canRead(ctx,name,record){
  const {policy,who,actions,can,at}=ctx
  return can(policy,who,actions.get(name),{record,at}).ok
}
export function safeParcel(ctx,p){
  if(canRead(ctx,'parcels.read_names',p)&&(!ctx.who.assistant||ctx.who.assistant.names_and_phones))return {...p}
  const {recipient,phone,address,landmark,note,street,detail,...rest}=p
  return {...rest,recipient:'Hidden',phone:'Hidden',address:'Hidden'}
}
function parcelEvent(ctx,p,event){
  const table=name=>(ctx.state.tables[name]??[]).filter(r=>!r.closed&&r.company===p.company)
  const destination=table('shop_news').find(r=>r.merchant===p.merchant&&r.on&&r.events.includes(event))
  if(destination){
    const update={code:p.id,event,tries:1,arrived_at:ctx.at}
    ctx.put('shop_news',{id:destination.id,deliveries:[update,...destination.deliveries??[]].slice(0,20),last_ok_at:ctx.at},{internal:true})
  }
  if(p.hidden)return
  const step=event==='on_run'?'on_the_way':event
  const page=table('shop_page').find(row=>row.merchant===p.merchant)
  const rule=table('message_rule').find(row=>row.step===step)
  const text=customerNotice(step,rule,page,page?.messages)
  if(text)ctx.put('message',{parcel:p.id,merchant:p.merchant,text,step,state:'queued',at:ctx.at},{internal:true})
}
export function custody(ctx,p,status,holder,changes={},event=''){
  if(status!==p.status&&!ctx.contracts.card.parcel_states[p.status]?.includes(status))invalid('That step does not follow the current parcel status.')
  const updated=ctx.put('parcel',{...changes,id:p.id,status,held_by:holder,info:event})
  if(p.shop&&p.status!==status&&['on_run','failed','delivered','cancelled','returned'].includes(status)){
    const order=ctx.state.tables.shop_order?.find(o=>o.company===ctx.who.company&&o.parcel===p.id)
    if(order){
      ctx.put('shop_order',{id:order.id,state:status==='on_run'?'on_the_way':status==='failed'?'confirmed':status},{internal:true})
      if(['delivered','cancelled','returned'].includes(status)&&!['delivered','cancelled','returned'].includes(order.state)){
        const arrived=status==='delivered'
        if(!arrived)for(const line of order.lines)if(line.qty)move(ctx,line.item,'cebu',0,'returned',order.id,line.qty)
        const shop=ctx.state.tables.shop.find(s=>s.company===ctx.who.company&&s.id===order.shop)
        ctx.put('shop',{id:shop.id,owes:shop.owes-order.total},{internal:true})
        ctx.put('journal',{date:ctx.at.slice(0,10),time:ctx.at.slice(11,16),amount:order.total,from:shop.name,to:arrived?'Collections':'Shop sales',entries:[-order.total,order.total],author:ctx.who.name,why:(arrived?'Delivery ':'Reverse ')+p.id},{internal:true})
      }
    }
  }
  if(status!==p.status)parcelEvent(ctx,updated,status)
  ctx.put('custody',{parcel:p.id,status,holder,at:ctx.at,merchant:p.merchant,hub:p.hub,run:p.run,event,person:ctx.who.id},{internal:true})
  return updated
}
export function listOrders(ctx){
  const {input,rows}=ctx
  const text=(input.text??'').trim().toLowerCase()
  const result=rows('parcel').filter(row=>
    (!input.status||row.status===input.status)&&(!input.hub||row.hub===input.hub)&&
    (!input.merchant||row.merchant===input.merchant)&&(!input.from||row.created_at.slice(0,10)>=input.from)&&
    (!input.to||row.created_at.slice(0,10)<=input.to)&&(!input.over_a_day||Date.parse(ctx.at)-Date.parse(row.created_at)>=24*hour)
  ).map(row=>({...safeParcel(ctx,row),return_due:row.status==='delivered'&&row.return_requested&&ctx.rows('return_ask').some(r=>r.parcel===row.id&&r.answer==='yes'&&!r.received_at)})).filter(p=>!text||
    [p.id,p.their_number,p.recipient,p.area,p.phone,p.phone?.replace(/\s/g,''),p.address,p.merchant_name,p.run].some(v=>v?.toLowerCase().includes(text)))
  return {rows:result,total:result.length,cash:sum(result,'cash'),areas}
}
function shopFor(ctx,rows){
  const id=ctx.who.merchant??rows[0]?.merchant
  if(!id)invalid('Choose the shop that sent these orders.','merchant')
  const merchant=ctx.state.tables.merchant.find(row=>row.company===ctx.who.company&&row.id===id&&!row.closed)
  if(!merchant)missing()
  return merchant
}
function review(ctx,inputRows,fromFile=false){
  const {contracts}=ctx
  const merchant=shopFor(ctx,inputRows)
  const already_here=ctx.rows('parcel').filter(p=>p.merchant===merchant.id).map(p=>p.their_number)
  const orders=inputRows.map(row=>({...select(row,sharedFields),recipient:String(row.recipient??row.name??''),address:String(row.address??''),their_number:orderKey(row.their_number)}))
  const valid=[],problems=[]
  for(const row of orders){
    let field
    if(!row.recipient?.trim())field='recipient'
    else if(!row.address?.trim()||row.address.trim().length<=3)field='address'
    else if(fromFile&&row.cash>=2000000)field='cash'
    if(field)problems.push({their_number:row.their_number,field})
    else valid.push(row)
  }
  const result=placeManyOrders({orders:valid,areas,already_here,plan:merchant.plan},contracts.card)
  result.fix.push(...problems)
  return {result,merchant,orders}
}
function readFile(ctx,files){
  const {file,columns}=ctx.input
  const cells=files.get(file)
  if(!cells)invalid('Choose the file again. It was kept only in this tab.')
  const mapping=cells[0].map((name,i)=>columns?.[i]??'')
  const seen=new Set()
  const mapped=cells.slice(1).map(row=>({...parseOrder(row,mapping),merchant:columns?.merchant??'mwezi'}))
  const results=[]
  for(let i=0;i<mapped.length;i+=500){
    const batch=mapped.slice(i,i+500)
    const {result}=review(ctx,batch,true)
    const ready=new Map(result.orders.map(p=>[p.their_number,p]))
    for(const row of batch){
      const key=orderKey(row.their_number)
      const price=ready.get(key)
      const duplicate=seen.has(key)||(!price&&result.already_here.includes(key))
      const issue=result.fix.find(e=>e.their_number===key)
      results.push({...row,...price,duplicate,issue:issue?.field})
      if(price)seen.add(key)
    }
  }
  return results
}
function add(ctx){
  const {orders:input}=ctx.input
  if(!input.length||input.length>500)invalid('Enter between one and 500 orders.')
  const {result,merchant,orders}=review(ctx,input)
  if(!result.ready)return {...result,added:[]}
  const hub=ctx.who.merchant?'kilimani':input[0].hub??'kilimani'
  const batch=ctx.put('import',{merchant:merchant.id,hub,at:ctx.at,count:result.ready})
  const added=[]
  let sequence=reference(ctx.state.tables.parcel)
  for(const accepted of result.orders){
    const row=orders.find(p=>p.their_number===accepted.their_number&&p.recipient.trim()&&p.address.trim().length>3&&!orderProblem(p,areas))
    const id='TC-'+String(sequence++).padStart(5,'0')
    const p=ctx.put('parcel',{id,...row,zone:areas[row.area],price:accepted.price,status:'new',tries:0,merchant:merchant.id,
      plan:merchant.plan,merchant_name:merchant.name,held_by:merchant.name,hub,hubs:['Kilimani'],created_at:ctx.at,
      import:batch.id,once:JSON.stringify([merchant.id,accepted.their_number]),lat:-1.289+sequence%23*.00055,lng:36.785+sequence%17*.0006})
    ctx.put('custody',{parcel:id,merchant:p.merchant,hub,at:ctx.at,status:'new',holder:merchant.name,person:ctx.who.id},{internal:true})
    parcelEvent(ctx,p,'made')
    added.push({id,their_number:p.their_number})
  }
  if(ctx.input.pickup){
    const {day,slot}=ctx.input.pickup
    if(!canRead(ctx,'parcels.ask_pickup',batch)||!['am','noon','pm'].includes(slot)||!/^\d{4}-\d\d-\d\d$/.test(day)||day<ctx.at.slice(0,10)||new Date(day).getUTCDay()===0)invalid('Choose an available pickup time.')
    const pickup=ctx.put('pickup',{day,slot,hub,merchant:merchant.id,name:merchant.name,import:batch.id,items:added.map(p=>p.id),parcels:added.length,state:'planned',scans:[]},{internal:true})
    for(const p of added)ctx.put('parcel',{id:p.id,pickup:pickup.id})
  }
  ctx.says='Added '+added.length+' orders from '+merchant.name
  return {...result,import:batch.id,added}
}
function change(ctx){
  const {record:p,input,who}=ctx
  const changes=select(input.changes,['recipient','address','phone','landmark','note','area','weight_g','contents','pieces'])
  if(who.merchant&&(p.run&&p.status==='on_run'||['delivered','cancelled','returning','returned'].includes(p.status))){
    if(p.status!=='on_run'||Object.keys(changes).some(k=>!['phone','note'].includes(k)))invalid('The rider has this parcel. Only the phone and note can still change.')
  }
  if(changes.area!==undefined&&!Object.hasOwn(areas,changes.area))invalid('Choose a delivery area.','area')
  if(changes.phone!==undefined&&!/^\+?\d{8,15}$/.test(changes.phone.replace(/[\s()-]/g,'')))invalid('Enter a valid phone number.','phone')
  if(changes.phone!==undefined&&changes.phone.replace(/[\s()-]/g,'')!==String(p.phone).replace(/[\s()-]/g,'')){
    for(const link of ctx.state.tables.links??[])if(link.company===p.company&&link.kind==='customer'&&link.record===p.id)
      ctx.put('links',{id:link.id,revoked:true},{internal:true})
    if(ctx.state.tables.track_code?.some(c=>c.id===p.id&&c.company===p.company))
      ctx.put('track_code',{id:p.id,used:true},{internal:true})
  }
  const next={...p,...changes}
  if(changes.area)next.zone=areas[changes.area]
  if(changes.weight_g||changes.area)next.price=priceOfParcel(next,ctx.contracts.card).total
  if(input.changes.status){
    const status=input.changes.status
    if(who.merchant&&(status!=='cancelled'||p.status!=='new'))invalid('A shop can only take back an order before pickup.')
    if(['delivered','failed','on_run','returning','returned','missing'].includes(status))invalid('Use the run, return or bag page to record this step.')
    return custody(ctx,p,status,status==='cancelled'?p.merchant_name:ctx.who.name,next,'Status changed')
  }
  ctx.says='Changed '+p.id
  return safeParcel(ctx,ctx.put('parcel',next))
}
function scan(ctx){
  const {record:p,input,contracts}=ctx
  if(input.pickup){
    const pickup=ctx.get('pickup',input.pickup)
    if(pickup.hub!==input.hub||pickup.merchant!==p.merchant||!pickup.items?.includes(p.id)||pickup.state!=='planned'||p.status!=='new')invalid('That order is not waiting at this pickup.')
    const scans=[...new Set([...(pickup.scans??[]),p.id])]
    ctx.put('pickup',{id:pickup.id,scans})
    return {parcel:p.id,scanned:scans.length,total:pickup.items.length}
  }
  const patch=select(input,['hub','weight_g','shelf','damage','photo'])
  patch.price=p.shop?0:priceOfParcel({...p,...patch},contracts.card).total
  const bag=ctx.rows('bag').find(b=>b.state==='open'&&b.expected.includes(p.id))
  if(bag){
    const scans=bag.scans.filter(s=>s.parcel!==p.id)
    scans.unshift({time:ctx.at,parcel:p.id,from:p.merchant_name,area:p.area,said:p.weight_g/1000,
      weight:(patch.weight_g??p.weight_g)/1000,shelf:patch.shelf??p.shelf,detail:patch.damage??'Fine'})
    ctx.put('bag',{id:bag.id,scans})
  }
  ctx.says='Scanned '+p.id+' at '+input.hub
  const row=p.status==='new'?custody(ctx,p,'picked_up',ctx.who.name):p
  return custody(ctx,row,'at_hub',input.hub,patch,'Scanned in')
}
function sendBag(ctx){
  const {hub,destination,parcels,seal}=ctx.input
  if(!parcels.length||parcels.length>500||hub===destination)invalid('Choose parcels and another hub.')
  const source=ctx.get('place',hub)
  const target=ctx.state.tables.place.find(r=>r.company===ctx.who.company&&r.id===destination&&!r.closed)
  if(!target)missing()
  const id='B-'+(1+Math.max(100,...ctx.state.tables.bag.map(b=>Number(b.id.slice(2))||0)))
  const expected=[...new Set(parcels)]
  ctx.put('bag',{id,hub:destination,from:source.name,state:'open',seal,expected,scans:[]},{internal:true})
  for(const code of expected){
    const p=ctx.get('parcel',code)
    if(p.hub!==hub||p.status!=='at_hub'||p.run)invalid('Choose parcels at this hub that have no run.')
    custody(ctx,p,'between_hubs',id,{bag:id},'Sent in '+id)
    ctx.put('parcel',{id:code,hub:destination},{internal:true})
  }
  return {id}
}
function closeBag(ctx){
  const {input,record:bag}=ctx
  const absent=bag.expected.filter(id=>!bag.scans.some(s=>s.parcel===id))
  if(absent.some(id=>!input.missing?.includes(id))||absent.length&&!input.why)invalid('List each parcel that did not arrive and say why.')
  for(const id of absent) custody(ctx,ctx.get('parcel',id),'missing',bag.id,{},input.why)
  return ctx.put('bag',{id:bag.id,state:'sealed',missing:absent,why:input.why})
}
const byFields=(table,keys)=>({run:({input,rows})=>rows(table).filter(row=>keys.every(k=>input[k]==null||row[k]===input[k]))})
function returnParcel(ctx){
  const {record:p,input}=ctx
  if(!input.why.trim())invalid('Add the handover details.')
  if(!input.received)return custody(ctx,p,'returning',p.held_by,{return_fee:14000,return_requested:true},input.why)
  if(ctx.who.merchant)missing()
  if(p.status==='returning')return custody(ctx,p,'returned',p.merchant_name,{return_fee:14000},input.why)
  const req=ctx.rows('return_ask').find(r=>r.parcel===p.id&&r.state==='accepted'&&!r.received_at)
  if(p.status!=='delivered'||!req)invalid('This order has no outstanding approved return.')
  ctx.put('return_ask',{id:req.id,received_at:ctx.at,received_by:ctx.who.id,receipt_note:input.why})
  ctx.put('custody',{parcel:p.id,merchant:p.merchant,status:'returned',holder:p.merchant_name,at:ctx.at,event:input.why},{internal:true})
  parcelEvent(ctx,p,'returned')
  return {received:true}
}
function answerCustomer(ctx){
  const {problem,text}=ctx.input
  if(!text.trim())invalid('Write the message before sending.')
  if(problem){
    const row=ctx.get('problem',problem)
    if(row.state!=='open'||row.parcel!==ctx.record.id||row.return_id||row.why&&row.why!=='asked')invalid('Choose an open customer question.')
    ctx.put('problem',{id:row.id,answer:'replied',state:'answered',answered_by:ctx.who.id,answered_at:ctx.at})
  }
  return ctx.put('message',{parcel:ctx.record.id,merchant:ctx.record.merchant,text,state:'queued',at:ctx.at})
}
export function parcelActions(files){
  return {
    'parcels.list_orders':{run:listOrders},
    'parcels.track':{lookup,run:ctx=>ctx.who.link?customerTrack(ctx):({parcel:{...safeParcel(ctx,ctx.record),
      receipt:ctx.rows('return_ask').find(r=>r.parcel===ctx.record.id),
      issue:ctx.rows('problem').findLast(r=>r.parcel===ctx.record.id&&r.answered_at)},
      history:ctx.rows('custody').filter(r=>r.parcel===ctx.record.id).sort((a,b)=>a.at.localeCompare(b.at))})},
    'parcels.read_names':{lookup,run:ctx=>select(safeParcel(ctx,ctx.record),['recipient','phone','address','landmark'])},
    'parcels.read_file':{run:ctx=>readFile(ctx,files)},
    'parcels.add_order':{run:add},
    'parcels.undo_import':{lookup:ctx=>ctx.get('import',ctx.input.import),run:ctx=>{
      const batch=ctx.record
      const parcels=ctx.rows('parcel').filter(p=>p.import===batch.id)
      if(after(batch.at,hour)<=ctx.at||parcels.some(p=>p.status!=='new'))refuse('too_late','One or more parcels have moved or the first hour has passed.')
      for(const p of parcels)ctx.put('parcel',{id:p.id,status:'cancelled',closed:true})
      for(const pickup of ctx.rows('pickup').filter(r=>r.import===batch.id))ctx.put('pickup',{id:pickup.id,closed:true})
      ctx.put('import',{id:batch.id,closed:true})
      return {removed:parcels.length}
    }},
    'parcels.change_order':{lookup,run:change},
    'parcels.change_cash':{lookup,amount:ctx=>ctx.input.amount,approval:ctx=>ctx.who.merchant&&ctx.record.status!=='new'?'The courier must approve this change.':null,
      independent:ctx=>!!ctx.who.merchant,run:ctx=>{
        const p=ctx.record,cash=ctx.input.amount
        if(p.paid||['delivered','cancelled','returned'].includes(p.status))invalid('This amount can no longer change.')
        return ctx.put('parcel',{id:p.id,cash,price:priceOfParcel({...p,cash},ctx.contracts.card).total})
      }},
    'parcels.list_pickups':byFields('pickup',['hub','day','state']),
    'parcels.add_pickup':{run:ctx=>{
      const merchant=ctx.get('merchant',ctx.input.merchant)
      if(ctx.input.from_time>=ctx.input.to_time)invalid('Choose a later end time.')
      return ctx.put('pickup',{...ctx.input,name:merchant.name,state:'planned',day:ctx.at.slice(0,10)})
    }},
    'parcels.scan':{lookup,run:scan},
    'parcels.send_bag':{run:sendBag},
    'parcels.close_bag':{lookup:ctx=>ctx.get('bag',ctx.input.bag),run:closeBag},
    'parcels.trace':{lookup,run:ctx=>ctx.rows('custody').filter(row=>row.parcel===ctx.record.id)},
    'parcels.list_hubs':{run:ctx=>({hubs:ctx.rows('hub').map(h=>h.company==='rosa'?{...h,here:ctx.rows('parcel').filter(p=>p.hub===h.id&&p.status==='at_hub').length}:h),bags:ctx.rows('bag'),events:ctx.rows('custody').slice(-20).reverse()})},
    'parcels.return_parcel':{lookup,run:returnParcel},
    'parcels.list_riders':byFields('rider',['hub','state']),
    'parcels.pause_rider':{lookup:ctx=>ctx.get('rider',ctx.input.rider),run:ctx=>ctx.put('rider',{id:ctx.record.id,state:ctx.input.paused?'Paused':'Ready',paused:ctx.input.paused})},
    'parcels.list_merchants':{run:ctx=>{
      const config=ctx.rows('merchant_can')
      const defaults=config.find(row=>!row.merchant)?.can
      return ctx.rows('merchant').filter(m=>(!ctx.input.plan||m.plan===ctx.input.plan)&&(!ctx.input.text||m.name.toLowerCase().includes(ctx.input.text.toLowerCase()))).map(m=>({...m,defaults,can:config.find(row=>row.merchant===m.id)?.can}))
    }},
    'parcels.add_merchant':{run:ctx=>ctx.put('merchant',{...select(ctx.input,['name','phone','plan']),status:'Waiting',weekly:0})},
    'parcels.print_labels':{run:ctx=>{
      const ids=[...new Set(ctx.input.parcels)]
      if(!ids.length||ids.length>500)invalid('Choose up to 500 parcels.')
      const parcels=ids.map(id=>ctx.get('parcel',id))
      ctx.put('label_print',{parcels:ids,label:ctx.input.label,merchant:ctx.who.merchant,person:ctx.who.id})
      return {parcels:parcels.map(p=>safeParcel(ctx,p)),label:ctx.input.label}
    }},
    'parcels.list_messages':{run:ctx=>({rules:ctx.rows('message_rule'),messages:ctx.rows('message').filter(m=>(!ctx.input.parcel||m.parcel===ctx.input.parcel)&&(!ctx.input.needs_person||m.needs_person))})},
    'parcels.set_message':{run:ctx=>ctx.put('message_rule',{id:ctx.input.step,...ctx.input})},
    'parcels.answer_customer':{lookup,run:answerCustomer}
  }
}

import {after,day} from '../../core/clock.js'
import {integer,sum} from '../../core/money.js'
import {refuse,missing} from '../../core/schema.js'
import {howMuchToBuy,daysLeft,pickRule,insideBudget,bufferStock} from '../../rules/buy.js'
export const bad=text=>refuse('bad_input',text)
export const date=(ctx,n=0)=>after(ctx.at,n*day).slice(0,10)
export const stock=(ctx,item,place)=>ctx.rows('stock').find(s=>s.item===item&&s.place===place)
export const unique=ids=>{
  if(!Array.isArray(ids)||!ids.length||ids.length>500||new Set(ids).size!==ids.length||!ids.every(x=>typeof x==='string'))bad('Select each line once, up to 500.')
  return ids
}
export function move(ctx,item,place,qty,kind,record,loose=0){
  const unit=ctx.get('item',item).per_case
  ctx.get('place',place)
  const s=stock(ctx,item,place)
  const total=integer(((s?.cases??0)+qty)*unit+(s?.loose??0)+loose)
  if(total<0)bad('There is not enough stock here.')
  ctx.put('stock_move',{item,place,qty,loose,kind,record,at:ctx.at,by:ctx.who.id})
  return ctx.put('stock',{id:s?.id,item,place,cases:Math.floor(total/unit),loose:total%unit})
}
function sales(ctx,item,weeks=4){
  const rows=item.sales??[]
  const recent=rows.slice(-4),days=sum(recent,r=>Math.max(0,7-r.days_out))
  const standard=days?sum(recent,'cases')/days:0
  const events=ctx.rows('event').filter(e=>!e.items?.length||e.items.includes(item.id))
  const forecast=Array.from({length:Math.min(52,weeks)},(_,n)=>{
    const week=date(ctx,n*7+1),last=rows.at(-52+n)
    const base=Math.round(standard*7),season=last?Math.round((last.cases-base)*.25):0
    const selected=events.filter(r=>r.from<=date(ctx,n*7+7)&&r.to>=week)
    const adjustment=Math.round((base+season)*selected.reduce((s,r)=>s+r.effect_percent,0)/100)
    const expected=Math.max(0,base+season+adjustment),yours=item.weeks?.[week]
    return {week,base,season,adjustment,expected,low:Math.floor(expected*.85),high:Math.ceil(expected*1.15),yours,cases:yours??expected}
  })
  return {item:item.id,name:item.name,events,history:rows,forecast,why:item.demand_why,a_day:forecast.length?Math.round(sum(forecast,'cases')/(7*forecast.length)):standard}
}
function advice(ctx,item,place){
  const rule=pickRule(ctx.rows('buy_rule'),item)??{name:'Standard'}
  const supplier=ctx.get('supplier',rule.supplier||item.supplier)
  const {a_day}=sales(ctx,item)
  const in_stock=stock(ctx,item.id,place)?.cases??0
  const orders=new Set(ctx.rows('buy_order').filter(r=>r.place===place&&['sent','confirmed','part_received'].includes(r.state)&&!r.preview).map(r=>r.id))
  const coming=(item.coming??0)+sum(ctx.rows('buy_line').filter(l=>orders.has(l.order)&&l.item===item.id),r=>Math.max(0,r.cases-(r.received??0)))
  const spare=rule.spare_days!=null?Math.ceil(a_day*rule.spare_days):item.spare??bufferStock({a_day,usual_delay:supplier.delay??1,late:supplier.late??0,orders:supplier.previous??0})
  const input={in_stock,coming,a_day,days_to_arrive:supplier.days,days_until_next_look:item.look??7,spare,round_to:rule.round==='pallet'?item.per_pallet:1}
  const {need,buy}=howMuchToBuy(input),{days}=daysLeft(input)
  return {...input,id:item.id,item:item.id,name:item.name,place,supplier:supplier.id,supplier_name:supplier.name,why:item.why,history:item.sales?.map(r=>r.cases)??[],rule:rule.name,need,buy,days,
    cost:integer(buy*item.cost),unit_cost:item.cost,margin:Math.max(0,item.per_case*item.price-item.cost),days_out:Math.max(0,supplier.days+input.days_until_next_look-(days??0)),preferred:(item.preferred??true)&&buy>0}
}
function rows(ctx){
  const i=ctx.input,place=i.place??'cebu'
  ctx.get('place',place)
  return ctx.rows('item').map(r=>advice(ctx,r,place)).filter(r=>!i.supplier||r.supplier===i.supplier)
}
const view=(ctx,r)=>({...r,supplier_name:ctx.get('supplier',r.supplier).name,lines:ctx.rows('buy_line').filter(l=>l.order===r.id)})
function draft(ctx){
  const {budget=110000000,keep_days,items}=ctx.input
  if(items)unique(items)
  const lines=rows(ctx).filter(r=>r.buy&&(items?items.includes(r.id):r.preferred&&r.days<=keep_days))
  const min=Object.fromEntries(ctx.rows('supplier').map(r=>[r.id,r.smallest_order]))
  const {accepted,remaining,left}=insideBudget(lines,budget,min)
  if(!accepted.length)bad('No orders fit. Check your selection, supplier minimums and available money.')
  const batch=crypto.randomUUID(),orders=[]
  for(const supplier of new Set(accepted.map(s=>s.supplier))){
    const list=accepted.filter(s=>s.supplier===supplier)
    const total=sum(list,'cost')
    const r=ctx.put('buy_order',{id:'PO-'+(2217+ctx.rows('buy_order').length),day:date(ctx),supplier,place:'cebu',budget,batch,total,made_by:ctx.who.id,state:'draft',due:date(ctx,list[0].days_to_arrive)})
    for(const s of list)ctx.put('buy_line',{order:r.id,item:s.item,name:s.name,cost:s.unit_cost,cases:s.buy,suggested:s.buy,per_case:ctx.get('item',s.item).per_case,parts:s})
    orders.push(view(ctx,r))
  }
  return {orders,remaining,left}
}
function edit(ctx){
  const {line,cases,why}=ctx.input,l=ctx.get('buy_line',line),order=ctx.get('buy_order',l.order)
  if(!['draft','not_sent'].includes(order.state))bad('Only an unsent order can change.')
  if(cases<0||cases!==l.suggested&&!why?.trim())bad('Give a reason for the change.')
  const total=integer(order.total+(cases-l.cases)*l.cost)
  if(total+sum(ctx.rows('buy_order').filter(r=>r.id!==order.id&&r.batch===order.batch),'total')>order.budget)bad('This would go over the budget.')
  ctx.put('buy_line',{id:l.id,cases,why})
  return ctx.put('buy_order',{id:order.id,total,state:'draft'})
}
function selected(ctx){
  const list=unique(ctx.input.orders).map(id=>ctx.get('buy_order',id))
  const top=list.sort((a,b)=>b.total-a.total)[0]
  return {...top,orders:list}
}
function send(ctx){
  const {by}=ctx.input,{orders}=ctx.record
  if(ctx.requester&&orders.some(r=>r.made_by===ctx.who.id))refuse('not_allowed','A second person must approve the order.')
  if(orders.length!==1)bad('Send one supplier at a time so each approval covers one order.')
  return orders.map(r=>{
    const supplier=ctx.get('supplier',r.supplier)
    if(!['draft','not_sent'].includes(r.state)||!r.total||r.total<supplier.smallest_order)bad('Check the order state and supplier minimum.')
    const failed=by==='email'&&!supplier.email||by==='whatsapp'&&!supplier.phone
    const saved=ctx.put('buy_order',{id:r.id,by,state:failed?'not_sent':'sent',sent:failed?null:ctx.at,second_by:ctx.requester?ctx.who.id:null})
    return view(ctx,saved)
  })
}
function receive(ctx){
  const {order,lines}=ctx.input,r=ctx.get('buy_order',order)
  if(!['sent','confirmed','part_received'].includes(r.state))bad('Choose an order that has been sent.')
  unique(lines.map(l=>l.id))
  for(const l of lines){
    const line=ctx.get('buy_line',l.id)
    if(line.order!==order||!Number.isSafeInteger(l.received)||l.received<0||!Number.isSafeInteger(l.damaged)||l.damaged<0||l.damaged>l.received)bad('Check each quantity and damaged count.')
    ctx.put('buy_line',{id:l.id,received:l.received,damaged:l.damaged,best_before:l.best_before,notes:l.notes})
  }
  return view(ctx,ctx.put('buy_order',{id:order,state:'part_received',...ctx.input.photo?{photo:ctx.input.photo}:{},counted_by:ctx.who.id}))
}
function take(ctx){
  const r=ctx.get('buy_order',ctx.input.order)
  if(r.state!=='part_received')bad('Count the delivery before taking it in.')
  let amount=0
  for(const line of view(ctx,r).lines){
    if(line.received==null)bad('Count each item before taking the delivery in.')
    if(ctx.input.send_back?.includes(line.id)){
      ctx.put('buy_line',{id:line.id,sent_back:true})
      continue
    }
    amount+=line.cost*(line.received-line.damaged)
    move(ctx,line.item,r.place,line.received-line.damaged,'bought',r.id)
  }
  if(amount)ctx.put('journal',{date:date(ctx),time:ctx.at.slice(11,16),amount,from:'Suppliers owed',to:'Stock',entries:[-amount,amount],author:ctx.who.name,why:'Received '+r.id})
  return ctx.put('buy_order',{id:r.id,state:'received',receipt:date(ctx)})
}
function changeItem(ctx){
  const i=ctx.input
  if(ctx.rows('item').some(r=>r.code===i.code)||i.cost<1||i.price<1||i.per_case<1||(i.per_pallet??1)<1)bad('Use a new item code and positive prices and pack sizes.')
  ctx.get('supplier',i.supplier)
  return ctx.put('item',{...i,id:'item-'+crypto.randomUUID(),per_pallet:i.per_pallet??1,sales:[]})
}
function importFile(ctx){
  const {place,lines}=ctx.input
  ctx.get('place',place)
  if(!lines.length||lines.length>500)bad('Include between one and 500 lines.')
  const items=ctx.rows('item')
  for(const l of lines){
    const item=items.find(t=>t.code===l.item||t.id===l.item)??missing()
    const qty=integer(l.cases)
    if(qty<0)bad('Use a positive number of cases.')
    if(ctx.action.name==='plan.set_stock'){
      if(stock(ctx,item.id,place))bad(item.name+' has stock. Start a count to update it.')
      move(ctx,item.id,place,qty,'opening')
    }else{
      if(!/^\d{4}-\d\d-\d\d$/.test(l.week)||!(l.days_out>=0&&l.days_out<=7))bad('Give a week and 0 to 7 days out of stock.')
      const old=ctx.get('item',item.id)
      const sales=[...old.sales.filter(r=>r.week!==l.week),{week:l.week,cases:qty,days_out:l.days_out}].sort((a,b)=>a.week.localeCompare(b.week))
      ctx.put('item',{id:item.id,sales,preferred:true})
    }
  }
  return {added:lines.length}
}
function changeRule(ctx){
  const {rule,...patch}=ctx.input
  if(rule)ctx.get('buy_rule',rule)
  if(patch.supplier)ctx.get('supplier',patch.supplier)
  const name=Object.values(patch.match).join(' · ')||'Everything'
  return ctx.put('buy_rule',{id:rule,...patch,name})
}
export const buyActions={
  'plan.runs_out':{run:ctx=>rows(ctx).filter(r=>r.days==null||r.days<=ctx.input.days).slice((ctx.input.page-1)*100,ctx.input.page*100)},
  'plan.explain':{run:ctx=>advice(ctx,ctx.get('item',ctx.input.item),ctx.input.place??'cebu')},
  'plan.list_orders':{run:ctx=>ctx.rows('buy_order').filter(r=>(!ctx.input.state||r.state===ctx.input.state)&&(!ctx.input.supplier||r.supplier===ctx.input.supplier)).map(r=>view(ctx,r))},
  'plan.draft_orders':{run:draft},'plan.change_line':{run:edit},
  'plan.send_orders':{lookup:selected,amount:ctx=>ctx.record.total,run:send},
  'plan.receive':{run:receive},'plan.take_in':{run:take},
  'plan.list_suppliers':{run:ctx=>ctx.rows('supplier').filter(s=>(!ctx.input.text||s.name.toLowerCase().includes(ctx.input.text.toLowerCase()))&&(!ctx.input.late||s.late))},
  'plan.change_supplier':{run:ctx=>{
    const {supplier,...s}=ctx.input
    if(supplier)ctx.get('supplier',supplier)
    return ctx.put('supplier',{days:7,smallest_order:0,...s,id:supplier})
  }},
  'plan.save_item':{run:changeItem},'plan.set_stock':{run:importFile},'plan.set_sales':{run:importFile},
  'plan.demand':{run:ctx=>sales(ctx,ctx.get('item',ctx.input.item),ctx.input.weeks)},
  'plan.set_demand':{run:ctx=>{
    const {item,weeks,why}=ctx.input,r=ctx.get('item',item)
    if(!why.trim()||Object.values(weeks).some(n=>!Number.isSafeInteger(n)||n<0))bad('Enter a whole number of cases and explain why.')
    return ctx.put('item',{id:r.id,weeks:{...r.weeks,...weeks},demand_why:why})
  }},
  'plan.add_event':{run:ctx=>{
    if(ctx.input.to<ctx.input.from||ctx.input.effect_percent< -100)bad('Check the dates and percentage.')
    return ctx.put('event',ctx.input)
  }},
  'plan.rules':{run:ctx=>ctx.rows('buy_rule')},'plan.change_rule':{run:changeRule}
}

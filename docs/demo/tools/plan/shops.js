import {suggest,shareStock} from '../../rules/suggest.js'
import {sum,integer} from '../../core/money.js'
import {day,after} from '../../core/clock.js'
import {missing} from '../../core/schema.js'
import {unique,bad,stock,move} from './buy.js'

const totals=(lines,discount=0)=>Math.max(0,sum(lines,l=>integer(l.qty*l.price))-discount)
const shop=(ctx,id)=>ctx.state.tables.shop.find(r=>r.id===id&&r.company===ctx.who.company&&!r.closed)??missing()
function preview(ctx){
  const {area,day,dry_run}=ctx.input
  const prices=Object.fromEntries(ctx.rows('item').map(t=>[t.id,t.price]))
  const orders=ctx.rows('shop_order')
  const proposed=[]
  for(const h of ctx.rows('order_history')){
    const s=ctx.get('shop',h.shop)
    if(area&&s.area!==area||orders.some(o=>o.shop===s.id&&o.day===day&&o.state!=='said_no'))continue
    const credit=Math.max(0,(s.credit_limit??2500000)-s.owes)
    const history=orders.filter(o=>o.shop===s.id&&['accepted','changed','confirmed','delivered','said_no'].includes(o.state)).map(o=>({items:o.lines.map(l=>({...l,refused:!l.qty||o.state==='said_no'}))}))
    const lines=suggest([...h.orders,...history],prices,credit).map(l=>({...l,price:prices[l.item],name:ctx.get('item',l.item).name}))
    if(lines.length)proposed.push({shop:s.id,name:s.name,area:s.area,lines,day,state:'draft'})
  }
  const request=proposed.flatMap(o=>o.lines.map(l=>({...l,shop:o.shop})))
  for(const item of ctx.rows('item')){
    const available=stock(ctx,item.id,'cebu')
    const left=(available?.cases??0)*item.per_case+(available?.loose??0)
    const shares=shareStock(request.filter(l=>l.item===item.id),left)
    for(const l of shares)proposed.find(o=>o.shop===l.shop).lines.find(r=>r.item===item.id).qty=l.allocated
  }
  return proposed.filter(o=>totals(o.lines)).map(o=>{
    const total=totals(o.lines)
    const data={...o,lines:o.lines.filter(l=>l.qty),suggested:total,total}
    return dry_run?data:ctx.put('shop_order',data)
  })
}
function send(ctx){
  return unique(ctx.input.suggestions).map(id=>{
    const order=ctx.get('shop_order',id)
    if(!['draft','no_answer'].includes(order.state))bad('Send only new suggestions.')
    const link=crypto.randomUUID()
    for(const old of ctx.rows('links').filter(r=>r.kind==='shop'&&r.record===id))ctx.put('links',{id:old.id,revoked:true})
    ctx.put('links',{id:link,kind:'shop',record:id,person_id:'shop-guest',until:after(ctx.at,7*day)})
    ctx.put('shop_order',{id,state:'sent',channel:'Link'})
    return {name:order.name,link}
  })
}
function order(ctx){
  if(ctx.who.link?.kind!=='shop')missing()
  const r=ctx.get('shop_order',ctx.who.link.record)
  const {name,owes}=shop(ctx,r.shop)
  return {id:r.id,name,owes,lines:r.lines,discount:r.discount??0,total:r.total,state:r.state,day:r.day,parcel:r.parcel}
}
function answer(ctx){
  const r=order(ctx),{yes,lines}=ctx.input
  if(!['sent','no_answer'].includes(r.state))bad('This order already has an answer.')
  let total=0,state='said_no',items=r.lines
  if(yes){
    unique(lines.map(l=>l.item))
    items=lines.map(l=>{
      const original=r.lines.find(row=>row.item===l.item)??missing()
      if(!Number.isSafeInteger(l.qty)||l.qty<0||l.qty>10000)bad('Choose a whole amount.')
      return {...original,qty:l.qty}
    })
    const discount=items.some(l=>l.item==='CF-010'&&l.qty>=10)?r.discount:0
    total=totals(items,discount)
    const s=shop(ctx,ctx.get('shop_order',r.id).shop)
    if(total+s.owes>(s.credit_limit??2500000))bad('This goes over your credit. Reduce the quantities.')
    if(!total)bad('Add an item or decline the order.')
    state=items.length===r.lines.length&&items.every(l=>r.lines.find(x=>x.item===l.item).qty===l.qty)?'accepted':'changed'
  }
  if(yes&&items.length!==r.lines.length)bad('Enter a quantity for every item.')
  ctx.put('shop_order',{id:r.id,state,lines:items,total,discount:items.some(l=>l.item==='CF-010'&&l.qty>=10)?r.discount:0,answered:ctx.at})
  return {state,total}
}
function accept(ctx){
  const orders=unique(ctx.input.orders).map(id=>ctx.get('shop_order',id))
  if(orders.some(o=>!['accepted','changed'].includes(o.state)))bad('Only accept orders the shops agreed to.')
  const created=[]
  for(const o of orders){
    const shop=ctx.get('shop',o.shop)
    if(shop.owes+o.total>(shop.credit_limit??2500000))bad(shop.name+' would go over its credit limit.')
    for(const l of o.lines)if(l.qty)move(ctx,l.item,'cebu',0,'sold',o.id,-l.qty)
    const id='SR-'+String(10000+ctx.rows('parcel').length)
    ctx.put('parcel',{id,merchant:'santa-rosa',merchant_name:'Santa Rosa Distribution',their_number:o.id,shop:shop.id,recipient:shop.owner||shop.name,
      address:shop.address,phone:shop.phone,area:shop.area,lat:shop.lat,lng:shop.lng,hub:'cebu',hubs:['Mandaue warehouse'],weight_g:1000,zone:'same_area',tries:0,
      cash:o.total,price:0,day:o.day,created_at:ctx.at,items:o.lines.map(l=>[l.name,l.qty]),contents:o.lines.map(l=>l.qty+' × '+l.name).join(', '),status:'new'})
    ctx.put('shop_order',{id:o.id,state:'confirmed',parcel:id})
    ctx.put('shop',{id:o.shop,owes:shop.owes+o.total})
    ctx.put('journal',{date:ctx.at.slice(0,10),time:ctx.at.slice(11,16),amount:o.total,from:'Shop sales',to:shop.name,entries:[-o.total,o.total],author:ctx.who.name,why:'Order '+o.id})
    created.push(id)
  }
  return {parcels:created}
}
export const shopActions={
  'plan.import_shop_orders':{amount:ctx=>ctx.input.limit,run:ctx=>{
    const {shop,lines,limit}=ctx.input
    const s=ctx.rows('shop').find(s=>s.id===shop||s.code===shop)??missing()
    if(limit<0||!lines.length||lines.length>500)bad('Enter a credit limit and up to 500 lines.')
    const history=ctx.rows('order_history').find(h=>h.shop===s.id)
    const orders=new Map()
    for(const {day,item,qty} of lines){
      ctx.get('item',item)
      if(!/^\d{4}-\d\d-\d\d$/.test(day)||!Number.isFinite(Date.parse(day))||day>ctx.at.slice(0,10)||!Number.isInteger(qty)||qty<0||qty>10000)bad('Check the dates and quantities.')
      if(history?.orders.some(o=>o.day===day)||ctx.rows('shop_order').some(o=>o.shop===s.id&&o.day===day))bad('There is already an order on '+day+'.')
      const items=orders.get(day)??[]
      if(items.some(i=>i.item===item))bad('Use one line per item per day.')
      items.push({item,qty,refused:!qty})
      orders.set(day,items)
    }
    ctx.put('shop',{id:s.id,credit_limit:limit})
    ctx.put('order_history',{id:history?.id,shop:s.id,orders:[...(history?.orders??[]),...[...orders].sort().map(([day,items])=>({day,items}))]})
    return {count:orders.size}
  }},
  'plan.suggest_shops':{run:preview},'plan.send_suggestions':{run:send},
  'plan.list_shop_orders':{run:ctx=>ctx.rows('shop_order').filter(r=>['state','area','day'].every(k=>!ctx.input[k]||r[k]===ctx.input[k]))},
  'plan.open_shop_order':{run:order},'plan.answer_order':{run:answer},'plan.accept_orders':{run:accept}
}

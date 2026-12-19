import {pct,sum} from '../core/money.js'

export function statementLine({cash,fee_used,they_paid,returned=false,return_fee=125,marked_returned,delivered,charged_kg,weight_kg,city,other_city}){
  const cash_fee=pct(cash,1)
  const should_pay=cash-fee_used-cash_fee-(returned?return_fee:0)
  const gap=should_pay-they_paid
  let says='Look at this one'
  if(Math.abs(gap)<10)says='Matches'
  else if(!they_paid)says=marked_returned&&delivered?'Marked returned, customer has it':'Delivered, never in a payout'
  else if(gap===fee_used)says='Delivery fee taken twice'
  else if(charged_kg>weight_kg)says=`Charged for ${charged_kg} kg, yours says ${weight_kg} kg`
  else if(other_city&&city)says='Other-city fee, address is in '+city
  else if(!returned&&gap===return_fee)says='Return fee on a delivered order'
  return {cash_fee,should_pay,gap,says}
}
export const matchKey=s=>String(s??'').toUpperCase().replace(/[\s-]/g,'').replace(/^([A-Z]*)0+(?=\d)/,'$1')
export function matchStatements(orders,lines){
  const byNumber=new Map(),byPhone=new Map(),matches=new Map(),unmatched=[]
  const composite=row=>row.phone&&Number.isSafeInteger(row.cash)?String(row.phone).replace(/\D/g,'')+'|'+row.cash:null
  const index=(map,key,o)=>{if(key)map.set(key,map.has(key)?null:o)}
  for(const o of orders){
    index(byNumber,matchKey(o.order),o)
    index(byPhone,composite(o),o)
    matches.set(o,[])
  }
  for(const item of lines){
    const id=matchKey(item.order)
    const order=byNumber.has(id)?byNumber.get(id):byPhone.get(composite(item))
    if(order)matches.get(order).push(item)
    else unmatched.push(item)
  }
  const rows=orders.map(order=>{
    const paid=matches.get(order)
    const info={...order,they_paid:sum(paid,'they_paid')}
    if(paid.length){
      info.charged_kg=order.weight_kg?Math.max(...paid.map(p=>p.charged_kg||0)):0
      info.marked_returned=paid.some(p=>p.marked_returned)
      info.other_city=paid.some(p=>p.other_city)
    }
    return {...info,...statementLine(info),lines:paid}
  })
  return {rows,unmatched,gaps:rows.filter(r=>Math.abs(r.gap)>=10)}
}
export function merchantStatement({collected,delivery_and_weight,cash_fee,returns,return_fee,third_tries,third_try_fee,hand_carried,hand_carried_fee,held=0}){
  const returns_and_extras=returns*return_fee+third_tries*third_try_fee+hand_carried*hand_carried_fee
  const taken_off=delivery_and_weight+cash_fee+returns_and_extras+held
  return {returns_and_extras,taken_off,you_get:collected-taken_off}
}

// One source per delivery or return receipt. Count the third visit once, after it happened.
export function merchantCharge(p){
  const back=p.status==='returned',third=p.tries>=3?10000:0
  const collected=!back&&(!(p.paid_first??p.paid)||p.paid_reference)?p.cash:0
  const fee=(back?14000:p.charge??p.price??p.service_fee??0)+third
  let cashFee=pct(collected,1)
  if(p.plan==='small_shop')cashFee-=pct(cashFee,10)
  if(p.plan==='large_shop')cashFee-=pct(cashFee,20)
  return {collected,fee,net:collected-fee,cashFee,back,third}
}

import {divide,pct,sum,integer} from '../core/money.js'

export function priceOfParcel({zone,weight_g,cash=0,plan='standard',extras=0},card){
  const rates = Object.hasOwn(card.rates,zone) && card.rates[zone]
  const tier = card.weight_g.findIndex(limit=>weight_g<=limit)
  if(!rates || tier<0 || integer(weight_g)<=0) throw new RangeError('Choose a delivery area and a weight on the rate card.')
  if(integer(cash)<0) throw new RangeError('Enter zero or the cash to collect.')
  const first_kilo = rates[0]
  const more_weight = weight_g>1000&&weight_g<=1500 ? divide(rates[1]-first_kilo,2) : rates[tier]-first_kilo
  const cash_fee = pct(cash,1)
  const discount = plan==='large_shop' ? pct(first_kilo,18)+pct(more_weight+cash_fee,20) :
    plan==='small_shop' ? pct(more_weight+cash_fee,10) : 0
  const off=discount ? -discount : 0
  return {first_kilo,more_weight,cash_fee,off,...extras?{extras}:{},total:integer(first_kilo+more_weight+cash_fee+off+extras)}
}

export function orderProblem(order,areas,maxWeight=20000){
  if(!String(order.their_number??'').trim())return 'their_number'
  const phone=String(order.phone??'').replace(/[\s()-]/g,'')
  if(!/^(?:0[17]\d{8}|\+?254[17]\d{8}|\+(?!254)[1-9]\d{8,14})$/.test(phone))return 'phone'
  if(!Object.hasOwn(areas,order.area))return 'area'
  if(!Number.isSafeInteger(order.weight_g)||order.weight_g<=0||order.weight_g>maxWeight)return 'weight_g'
  if(!Number.isSafeInteger(order.cash)||order.cash<0)return 'cash'
}
export const orderKey=s=>String(s??'').trim().toUpperCase()
export function placeManyOrders({plan,already_here=[],areas,orders},card){
  if(orders.length>500)throw new RangeError('Send up to 500 rows at a time.')
  const seen=new Set(already_here.map(orderKey)), fix=[], duplicates=[], accepted=[]
  let cash_shown=0
  for(const row of orders){
    const {their_number,weight_g,cash,area}=row, key=orderKey(their_number)
    if(seen.has(key)){duplicates.push(their_number);continue}
    const field=orderProblem(row,areas)
    if(field){fix.push({their_number,field});continue}
    const {total:price}=priceOfParcel({plan,weight_g,cash,zone:areas[area]},card)
    seen.add(key)
    accepted.push({their_number,price,price_shown:divide(price,100)})
    cash_shown+=divide(cash,100)
  }
  const charge_shown=sum(accepted,'price_shown')
  return {ready:accepted.length,fix,already_here:duplicates,orders:accepted,cash_shown,charge_shown,you_get_shown:cash_shown-charge_shown}
}
export function answerCost({tries_used,answer,return_fee=14000,third_try_fee=10000}){
  const retry=['try_again','customer_picks'].includes(answer)
  if(retry&&tries_used>=3)return {refused:'three tries are used'}
  return {cost:answer==='bring_back'?return_fee:retry&&tries_used===2?third_try_fee:0}
}
export function arrival(pickup,days,closed=[0]){
  const date=new Date(pickup)
  if(new Set(closed).size>=7)throw new RangeError('Pick at least one working day.')
  while(days>0){date.setUTCDate(date.getUTCDate()+1);if(!closed.includes(date.getUTCDay()))days--}
  return date.toISOString().slice(0,10)
}

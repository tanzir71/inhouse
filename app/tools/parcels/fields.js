import {cents} from '../../core/money.js'
export const areas={
  Kilimani:'next_day_city',Westlands:'next_day_city',Donholm:'next_day_city','Kiambu town':'nearby_towns',
  Nakuru:'nakuru',Langata:'next_day_city',Roysambu:'next_day_city','South B':'next_day_city',Kisumu:'kisumu',
  Parklands:'next_day_city',Mombasa:'mombasa',Ngong:'nearby_towns',Embakasi:'next_day_city',Thika:'nearby_towns',
  Madaraka:'next_day_city',Karen:'next_day_city',Kasarani:'next_day_city',Lavington:'next_day_city',
  'Upper Hill':'next_day_city',Kileleshwa:'next_day_city',Ruaka:'nearby_towns',Runda:'nearby_towns',
  Eastleigh:'next_day_city',Nyali:'mombasa',Woodley:'next_day_city',Hurlingham:'next_day_city',Yaya:'next_day_city'
}
export const columnNames={
  their_number:['Their order number','Order no','Order','Number','Order ID','Reference'],
  recipient:['Recipient','Customer','Name','To'],phone:['Phone','Mobile','Telephone'],
  address:['Address','Street','Delivery address'],area:['Area','Town','City'],landmark:['Landmark'],
  contents:['What’s inside','Item','Inside','Description'],pieces:['Pieces','Qty','Quantity'],
  kg:['Weight, kg','Weight','Kg','Weight (kg)'],cash:['Cash to collect','Collect','Amount','Cash','COD'],
  paid:['Already paid','Paid?','Prepaid'],note:['Note for the rider','Note','Instructions']
}
export const stages={
  new:'To pick up',picked_up:'Picked up',at_hub:'At last hub',between_hubs:'On the road',on_run:'Out for delivery',
  delivered:'Delivered',failed:'Couldn’t deliver',returning:'Returning',returned:'Returned',cancelled:'Cancelled',missing:'Missing'
}
const key=text=>text.trim().toLowerCase().replace(/[^a-z0-9]/g,'')
export function guessColumns(headers){
  return headers.map(h=>Object.keys(columnNames).find(field=>columnNames[field].some(name=>key(name)===key(h)))??'')
}
export function parseOrder(row,columns){
  const result={}
  columns.forEach((name,i)=>{if(columnNames[name])result[name]=String(row[i]??'').trim()})
  result.phone=result.phone?.replace(/\s+/g,'')
  result.paid=/^(y|yes|true|1)$/i.test(result.paid)
  result.weight_g=Math.round(Number(result.kg||1)*1000)
  result.pieces=Number(result.pieces||1)
  try{result.cash=result.paid?0:cents(result.cash??0)}catch{result.cash=-1}
  if(result.area)result.area=Object.keys(areas).find(area=>key(area)===key(result.area))??result.area
  return result
}
export function statusOf(p){
  if(p.status==='on_run'&&p.tries===1)return 'Second try'
  if(p.status==='on_run'&&p.tries===2)return 'Third try'
  if(p.status==='failed'&&p.tries>=3)return 'Third try failed'
  if(p.status==='at_hub'&&p.sorting)return 'Sorted'
  return stages[p.status]
}
export function reference(rows){
  return rows.reduce((max,p)=>Math.max(Number(p.id.slice(3))||0,max),60599)+1
}

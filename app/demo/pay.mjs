import fs from 'node:fs'
import {riderPay} from '../rules/rider-pay.js'
import {compare} from '../tools/pay/matching.js'
import {pct,sum,cents} from '../core/money.js'

const cases=JSON.parse(fs.readFileSync('contracts/examples.json','utf8')).cases
const record=(id,row)=>({id,company:'tandem',version:1,...row})
const slug=name=>name.toLowerCase().replace(/[^a-z0-9]/g,'')
const amount=s=>cents(String(s).replace(/[^\d,.−-]/g,'').replace('−','-')||'0')
const date=i=>1+i%30+' Nov'
function noorFiles(data,card){
  const orders=[['Order','Customer','City','Placed','Amount','Kilos','State']]
  const statement=[['CN','Ref','Dest','Dlv date','COD','Wt','Chrg','Net','Inv','Zone','Status']]
  const provided=data.files[0].slice(1)
  const gaps=cases.statement_line.map(({given},i)=>{
    const row=data.match[0][i]
    return {city:row[2],date:row[3],payout:row[9],...given,...card.statement_example_details[given.order]}
  })
  const refs=new Set(gaps.map(r=>r.order))
  const extra=[...Array(15).fill(250),125,125,125,120,120,120,542]
  for(let i=0;orders.length<=1204;i++){
    const order='NH-'+(20838+i),sample=provided.find(r=>r[1]===order)
    if(refs.has(order))continue
    const cash=sample?Number(sample[5].replaceAll(',','')):900+(i*107)%4700
    const delta=i>=660&&i<682?extra[i-660]:0
    if(delta){
      gaps.push({order,cash,they_paid:cash-250-pct(cash,1)-delta,city:'Lahore',other_city:delta===120,date:date(i)})
      continue
    }
    if(orders.length>1204-gaps.length)break
    add({order,cash,city:sample?.[3]??['Lahore','Karachi','Faisalabad'][i%3],date:i===0?'03-Nov':date(i),they_paid:cash-250-pct(cash,1)},sample?.[2])
  }
  function add(row,customer){
    const {order,city,cash,they_paid,charged_kg,weight_kg,marked_returned,other_city}=row
    const i=orders.length
    orders.push([order,customer||'Customer '+i,city,row.date,cash,weight_kg||1,'Delivered'])
    if(they_paid||marked_returned)statement.push([77120430+i,order.replace('-',''),city==='Karachi'?'KHI':city==='Lahore'?'LHE':city,row.date,cash,charged_kg||weight_kg||1,cash-they_paid,they_paid,
      row.payout==='None'?'':row.payout||['P-441','P-451','P-461'][Math.floor((i-1)/410)],other_city?'Other city':'Main city',marked_returned?'Returned':'Delivered'])
  }
  for(const r of gaps)add(r)
  orders.splice(1,orders.length-1,...orders.slice(1).sort((a,b)=>a[0].localeCompare(b[0])))
  return {orders,statement}
}
export function payData({tables,read,card}){
  const data=read('pay'),sample=noorFiles(data,card)
  const {gaps,...stats}=compare(new Map(Object.entries(sample)),{orders:'orders',statement:'statement'})
  const noor=(id,row)=>record(id,{company:'noor',...row})
  tables.statement=[noor('november',{...stats,title:'November, Swiftline Courier',at:'2026-12-02',state:'gaps'}),
    noor('claim-november',{...stats,title:'Swiftline Courier · Claim 2026-11',at:'2026-12-02',state:'claimed',claim:'C-11',message:'Please review these differences on the November statement.'})]
  tables.claim=[noor('C-11',{statement:'claim-november',state:'claimed',at:'2026-12-02'})]
  tables.gap=tables.statement.flatMap(s=>gaps.map((row,i)=>{
    const a=data.claim[0].find(r=>r[1]===row.order)
    return noor(s.id+'-'+i,{...row,statement:s.id,...s.claim?{claim:s.claim,answer:({'Will pay':'will_pay','Says no':'says_no','Let go':'let_go'})[a?.[4]]??'looking',note:a?.[6]}:{}})
  }))
  const riders=cases.rider_pay.map(r=>r.given)
  for(let i=0;i<9;i++){
    const names=['Winnie Kendi','Mark Omondi','Joy Chege','Anthony Mugo','Edith Mutua','Noah Kimani','Anita Njeri','Ben Waweru','Irene Hassan']
    riders.push({rider:names[i],parcels:[94,98,108,89,97,99,103,105,100][i],km:[305,286,312,351,281,365,292,332,341][i],
      per_parcel:11000,per_km:800,bonus:i===8?50000:100000,cash_held:[2400,0,1000,3450,3904,0,4200,2200,0][i]*100})
  }
  const lines=tables.pay_line=riders.map((given,i)=>{
    const person=tables.rider.find(r=>r.name===given.rider)?.id??slug(given.rider)
    const {to_pay,fuel}=riderPay(given)
    const hold=['Grace Muthoni','Mercy Achieng'].includes(given.rider)
    const ref=data.run[0][i]
    return record('w50-'+i,{run:'week-50',name:given.rider,kind:'rider',person,hub_name:ref?.[1]??'Kilimani',first:ref?.[3]??'87%',...given,fuel,
      gross:to_pay,held:hold?to_pay:0,net:hold?0:to_pay,state:hold?'held':'ready'})
  })
  const total=sum(lines,'net')
  tables.pay_run=[record('week-50',{title:'Rider pay, 11 to 17 December',kind:'riders',from:'2026-12-11',to:'2026-12-17',made_by:'farah',maker:'Farah Alam',
    review_until:'2026-12-18T14:20:00Z',state:'review',total,count:lines.length}),
    ...data.runs[0].map(([title,count,value,maker,approved,speed,sent,arrived],i)=>record('paid-'+i,{title,kind:title.split(',')[0].toLowerCase(),count:Number(count),total:amount(value),maker,approved,speed,sent,arrived,state:'arrived',archive:true}))]
  tables.payable=data['merchant-payables'][0].map(([,name,owner,frequency,day,count,cash,,fee,value,account,status],i)=>{
    const id=tables.merchant.find(r=>r.name===name)?.id??slug(name)
    return record('due-'+id,{merchant:id,person:id,kind:'merchant',name,owner,frequency,due:'2026-12-'+(parseInt(day)||20),parcels:Number(count),cash:amount(cash),fee:amount(fee),account,
      status,gross:amount(value),held:0,net:amount(value)})
  })
  tables.pay_hold=data['on-hold'][0].map(([[name,kind],value,,[why,note]],i)=>{
    let item=[...lines,...tables.payable].find(l=>l.name===name)
    if(!item){
      item=record('due-'+slug(name),{name,kind:'merchant',person:slug(name),merchant:slug(name),due:'2026-12-20',parcels:0,fee:0,cash:amount(value),gross:amount(value)})
      tables.payable.push(item)
    }
    const held=i===0?540000:Math.min(amount(value),item.gross)
    item.held=held;item.net=item.gross-held
    return record('hold-'+i,{name,kind:kind.toLowerCase(),line:item.id,person:item.person,amount:held,remaining:held,held_by:'farah',holder:'Farah Alam',why,note,since:'2026-12-15',until:'2026-12-22',state:'waiting'})
  })
  const persons=new Map()
  for(const r of [...lines,...tables.payable])persons.set(r.person,record(r.person,{kind:r.kind,name:r.name,due:r.due??'2026-12-18',amount:r.net}))
  for(const [name,kind,value,due] of data.people[0]){
    if(![...persons.values()].find(p=>p.name===name))persons.set(slug(name),record(slug(name),{name,kind:kind.toLowerCase(),amount:amount(value),due}))
  }
  tables.pay_person=[...persons.values()]
  tables.pay_account=tables.pay_person.map((p,i)=>record('acct-'+i,{person:p.id,name:p.name,method:i%3?'mobile_money':'bank',last:String(3000+i),state:'checked',demo_number:'000000'+String(3000+i)}))
  const kanga=tables.pay_person.find(p=>p.name==='Kanga House')
  if(kanga)tables.pay_account.push(record('kanga-2',{person:kanga.id,name:kanga.name,method:'bank',last:'8011',state:'waiting',entered_by:'farah',demo_number:'0000008011'}))
  tables.journal=data.ledger[0].map(([id,time,why,from,to,value,author])=>record(id,{time,why,from,to,amount:amount(value),author,date:'2026-12-18',entries:[-amount(value),amount(value)]}))
  tables.rate_version=[record('rates-7',{number:7,from:'2026-11-01',state:'active',rates:card.rates,weight_g:card.weight_g,plans:data.rates[1]})]
  return sample
}

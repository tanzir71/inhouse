import {cents} from '../core/money.js'
import {after,hour} from '../core/clock.js'

export function merchantData({tables,read,now,find,parcel,record,parcels}){
  const m=read('merchant'),{statement}=read('mwezi')
  const shop=data=>({merchant:'mwezi',...data})
  const rows=page=>m[page].tables[0].rows
  const byOrder=key=>parcels.find(p=>p.merchant==='mwezi'&&p.their_number===key)
  for(const p of parcels)if(p.merchant==='pwani'){p.merchant='mwezi';p.merchant_name='Mwezi Cosmetics'}
  const main=find('TC-60481')
  const last=find('TC-60488')
  Object.assign(main,shop({their_number:'MW-2214',merchant_name:'Mwezi Cosmetics',recipient:'Wanjiru Kamau',phone:'0712 555 014',address:'Apt 4C, Argwings Kodhek Rd'}))
  if(last)Object.assign(last,shop({their_number:'MW-2218',merchant_name:'Mwezi Cosmetics',recipient:'Ruth Nafula',cash:142000,status:'delivered',paid_by:'cash',
    attempted_at:after(now,-hour),signature:'R. Nafula',street:'Kasarani Road'}))
  tables.problem=rows('today').map(([[recipient,info],reason,due,suggestion],i)=>{
    const [their_number,area]=info.split(', ')
    const p=byOrder(their_number)??parcel('TC-'+(57021+i),shop({their_number,recipient,area}))
    const why=['cant_reach','nobody_home','nobody_home','asked','cant_reach','asked','asked','nobody_home'][i]
    Object.assign(p,{status:'failed',tries:i===1||i===2?2:1,cash:[2640,4200,1975,6400,3300,2900,1450,2450][i]*100})
    return record('issue-'+i,shop({parcel:p.id,reason,why,due,suggestion,at:after(now,-hour*(i+1)),state:'open'}))
  })
  let pickup=tables.pickup.find(p=>p.merchant==='mwezi')
  if(!pickup){
    pickup=record('P-58',shop({name:'Mwezi Cosmetics',hub:'kilimani',state:'planned',day:now.slice(0,10)}))
    tables.pickup.push(pickup)
  }
  const items=rows('pickups').map(([,their_number,recipient,area,kg,cash,label,packed],i)=>{
    const p=byOrder(their_number)??parcel('TC-'+(57101+i),shop({their_number,recipient,area}))
    Object.assign(p,{status:'new',weight_g:Math.round(Number(kg)*1000),cash:cash==='Paid'?0:cents(cash),label,packed,pickup:pickup.id})
    return p.id
  })
  Object.assign(pickup,{rider:'Peter Ochieng',address:'Moi Avenue, 2nd floor',slot:'pm',parcels:items.length,items,scans:items.slice(0,-1)})
  tables.shop_page=['mwezi','pwani'].map(id=>record(id,{merchant:id,name:id==='mwezi'?'Mwezi Cosmetics':'Pwani Spices',address:id,
    line:'Thank you for shopping with us',colour:id==='mwezi'?'#705084':'#346e53',languages:['English','Swahili'],
    show:{amount:true,phone:true,contents:false,rating:true,returns:true},messages:{made:true,pickup:true,today:false,missed:true,delivered:false}}))
  tables.shop_key=rows('connect').map(([[name,note],last,orders],i)=>record('connection-'+i,shop({name,note,last,orders,kind:['website','sheet','assistant','website'][i],
    person_id:'joyce',can:['parcels.orders.add','parcels.orders.see'],last_at:after(now,-(i===3?61*24:2)*hour),a_day:2000})))
  tables.shop_statement=[record('mwezi-week',shop({...statement,week:'14 to 20 Dec',account:'M-Pesa ending in 018',next:'Monday 21 December'}))]
  rows('people').forEach(([[,name],phone,,last],i)=>{
    const id=['joyce','achieng','faith','joseph'][i]
    const row=tables.person.find(p=>p.id===id)
    if(row)Object.assign(row,{phone,last})
    else tables.person.push(record(id,shop({name,phone,last,active:true,grants:[{role:['merchant','merchant_packing','merchant_customers','merchant_accounts'][i]}]})))
  })
}

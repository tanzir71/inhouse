import {priceOfParcel} from '../rules/price.js'
import {merchantData} from './merchant.mjs'
import {areas} from '../tools/parcels/fields.js'
import {after,hour} from '../core/clock.js'
import {cents,sum} from '../core/money.js'
const num=v=>Number(String(v).replace(/[^\d.-]/g,''))
const record=(id,data)=>({id,company:'tandem',version:1,...data})
const first=['Zawadi','Mary','Amina','Mutua','Faith','Hassan','John','Peter','Lilian','Eric','Joyce','Ruth','Paul','Gloria','Sarah','Grace','Esther','Kevin','Nancy','John','Wanjiru']
const last=['Kiptoo','Kamau','Kuria','Nduku','Chebet','Njoroge','Omondi','Ali','Wambui','Maina','Wekesa','Mwangi','Njoki','Achieng','Hassan','Akinyi','Otieno','Wairimu','Wafula']
const person=i=>first[i%first.length]+' '+last[(i*3+Math.floor(i/first.length))%last.length]
const phone=i=>'0712 555 '+String(i%1000).padStart(3,'0')
const slug=s=>s.toLowerCase().replace(/[^a-z0-9]/g,'')
const split=(total,count)=>Array.from({length:count},(_,i)=>Math.floor(total/count)+(i<total%count?1:0))
export function parcelData({tables,read,random,now,card}){
  const p=read('parcels'), m=read('merchant')
  tables.person.push(record('visitor-tandem',{name:'Customer',grants:[],guest:true}))
  tables.links.push(record('sample-tracking-link-for-demo',{kind:'customer',person_id:'visitor-tandem',record:'TC-60481',until:after(now,7*24*hour)}),
    record('sample-delivered-link-for-demo',{kind:'customer',person_id:'visitor-tandem',record:'TC-60488',until:after(now,7*24*hour)}))
  const rows=(name,table=0)=>p[name].tables[table].rows
  const merchants=rows('merchants').map(([name,owner,weekly,,back,first,paid,source,status],i)=>
    record(['Mwezi Cosmetics','Pwani Spices'].includes(name)?name.split(' ')[0].toLowerCase():slug(name),
      {name,owner,weekly:num(weekly),back,first,paid,source,status,plan:'small_shop',phone:phone(100+i)}))
  const shop=name=>merchants.find(r=>r.name===name)
  const sourceShops=['Kijani','Ngara','Maua','Kilele','Pili','Wema','Amani','Karimu','Nuru']
  for(let i=merchants.length;i<87;i++){
    const name=sourceShops[i%9]+' '+['Print','Supply','Home','Craft','Market','Shoes','Textiles','Phones','Optics','Tools'][Math.floor(i/9)]
    merchants.push(record(slug(name),{name,owner:person(i),weekly:120-i,first:'89%',paid:'Weekly',source:'File',plan:'standard',phone:phone(i+100),status:i<84?'Active':'Waiting'}))
  }
  tables.merchant=merchants
  if(!shop('Pwani Spices'))merchants[86]=record('pwani',{name:'Pwani Spices',owner:'Halima Omar',phone:phone(186),plan:'small_shop',status:'Waiting',weekly:0})
  const riders=rows('riders').map(([name,hub,vehicle,work,holding,first,,state],i)=>record(i===0?'brian':slug(name),
    {name,hub:slug(hub),vehicle,work,cash_held:cents(num(holding)),cash_limit:6000000,first,state,phone:phone(810+i)}))
  for(let i=riders.length;i<31;i++)riders.push(record('rider-'+i,{name:person(i+25),hub:'kilimani',vehicle:'Motorbike',work:'Free',state:i<27?'Ready':'Off',cash_limit:6000000,cash_held:0,first:'83%',phone:phone(810+i)}))
  tables.rider=riders
  for(const rider of riders.slice(1))tables.person.push(record(rider.id,{name:rider.name,active:true,grants:[{role:'rider',places:[rider.hub]}],rider:true}))
  tables.hub=rows('hubs').map(([name,here,late,first,riders,held,,manager],i)=>record(slug(name),
    {name,here:num(here),late:num(late),first,riders,held:num(held)*100,manager,kind:i<5?'Hub':'Counter'}))
  tables.pickup=rows('pickups').map(([[name,address],count,,rider,state],i)=>record('P-'+(60+i),{
    name,address,merchant:shop(name)?.id??slug(name),parcels:num(count),hub:'kilimani',rider,state:'planned',note:state,
    from_time:'16:00',to_time:'18:30',day:now.slice(0,10)}))
  const parcels=[]
  const find=id=>parcels.find(p=>p.id===id)
  function parcel(id,values={}){
    const i=Number(id.slice(3)),name=person(i)
    const merchant=merchants[i%84].id
    const row=record(id,{merchant,merchant_name:merchants[i%84].name,their_number:'EX-'+i,recipient:name,phone:phone(i),
      address:'House '+(i%70+1)+', '+['Muringa Rd','Elgeyo Marakwet Rd','Lenana Rd','Argwings Kodhek Rd'][i%4],
      cash:(i%19+1)*12000,weight_g:400+i%14*100,area:'Kilimani',hub:'kilimani',zone:'next_day_city',status:'at_hub',
      shelf:'KIL '+(1+i%4),tries:0,hubs:['Westlands','Embakasi','Kilimani'],created_at:after(now,-(1+i%48)*hour),
      lat:-1.289+(random()-.5)*.046,lng:36.785+(random()-.5)*.058,
      contents:['Face cream','Shoes','Shirt','Notebook','Headphones'][i%5],...values})
    row.merchant_name=merchants.find(m=>m.id===row.merchant)?.name??row.merchant_name
    parcels.push(row)
    return row
  }
  const states=['on_run','at_hub','at_hub','at_hub','at_hub','on_run','on_run','delivered','failed','between_hubs','between_hubs','at_hub','returning','failed']
  for(const [i,[checked,[id,their_number],age,[from,store],[recipient,mobile],[address,detail],hubs,[amount],fee,[label,info],run]] of rows('orders').entries()){
    parcel(id,{their_number,merchant:shop(from)?.id??slug(from),merchant_name:from,store,age,recipient,phone:mobile,address,detail,
      hubs,cash:cents(amount),area:detail.split(',')[0],status:states[i],info,service_fee:cents(fee),
      preferred:checked,weight_g:[1400,600,1600,1800,2200][i]??1000,
      tries:i===0||i===8?1:i===13?3:0,sorting:i===11,run:Array.isArray(run)?run[0]:null,rider_name:Array.isArray(run)?run[1]:null})
  }
  Object.assign(find('TC-60481'),{note:'Call first',contents:'Shea butter, lip balm and hair oil',items:rows('order'),shelf:'KIL 3',time:'17:00',street:'Argwings Kodhek Rd'})
  for(const [,[their_number,id],[recipient,mobile],[area,address],,[status,info],expected,tries,cash] of m.orders.tables[0].rows){
    if(!find(id))parcel(id,{their_number,recipient,merchant:'mwezi',phone:mobile,area,address,info,expected,tries:parseInt(tries)||0,
      cash:cash==='Paid'?0:cents(cash),paid:cash==='Paid',status:({'Out now':'on_run','Delivered':'delivered','Coming back':'returning','Needs you':'failed','On the road':'between_hubs'})[status]??'at_hub'})
  }
  const firstRun=['TC-60481','TC-60477','TC-60482','TC-60486','TC-60485','TC-60490','TC-60541','TC-60542','TC-60543']
  if(!find('TC-60488'))parcel('TC-60488',{recipient:'Ruth Nafula',merchant:'mwezi',cash:142000,status:'delivered',paid_by:'cash',area:'Kasarani'})
  const payments=rows('cash-count')
  firstRun.forEach((id,i)=>{
    const [,street,recipient,amount]=payments[i]
    const stop=find(id)??parcel(id,{recipient,address:street,cash:cents(amount)})
    Object.assign(stop,{run:'R-118',rider:'brian',rider_name:'Brian Otieno',street,stop:i+1})
  })
  tables.run=rows('runs').map(([id,name,n,total,,back],i)=>{
    // The example sheet double-books Faith, who is out on R-117 in Kasarani.
    const rider=id==='R-119'?riders.find(r=>r.hub==='kilimani'&&r.state==='Ready'&&r.work==='Free'):riders.find(r=>r.name===name)
    if(id==='R-119')rider.work=id+', ready'
    const chosen=i===0?firstRun.map(find):parcels.filter(p=>p.run===id)
    const extra=split((cents(total)-sum(chosen,'cash'))/100,Number(n)-chosen.length)
    for(const amount of extra){
      const stop=parcel('TC-'+(59000+parcels.length),{status:i<3?'at_hub':i===8?'delivered':'on_run',cash:amount*100,run:id})
      chosen.push(stop)
    }
    chosen.forEach((stop,i)=>Object.assign(stop,{stop:i+1,rider:rider.id,rider_name:rider.name}))
    return record(id,{rider:rider.id,rider_name:rider.name,hub:'kilimani',state:i<3?'planned':i===8?'back':'out',
      stops:chosen.map(s=>s.id),day:now.slice(0,10),back_by:back,km:11.2+i*.9,minutes:155+i*3})
  })
  for(const [id,area,reason,cash] of rows('runs',1)){
    const row=find(id)??parcel(id,{area,cash:cents(cash)})
    row.no_run=reason
  }
  const scans=rows('bag').map(([time,id,from,area,said,weight,shelf,detail])=>{
    const p=find(id)??parcel(id,{merchant:shop(from)?.id??slug(from),area,weight_g:Number(weight)*1000||1000,shelf})
    return {time,parcel:id,from,area,said,weight,shelf,detail}
  })
  tables.bag=[record('B-216',{hub:'kilimani',from:'Embakasi',state:'open',scans,expected:scans.map(s=>s.parcel).concat('TC-60521')})]
  if(!find('TC-60521'))parcel('TC-60521',{status:'between_hubs',bag:'B-216'})
  merchantData({tables,read,now,find,parcel,record,parcels})
  const fill=(status,n,more={})=>{
    const count=parcels.filter(p=>p.status===status&&Object.entries(more).every(([k,v])=>p[k]===v)).length
    for(let i=count;i<n;i++)parcel('TC-'+(58000+parcels.length),{status,...more})
  }
  fill('new',42);fill('picked_up',31);fill('between_hubs',27);fill('failed',16);fill('returning',11)
  while(parcels.length<267)parcel('TC-'+(58000+parcels.length),{sorting:parcels.length%3===0})
  const rest=parcels.filter(p=>!p.run&&p.id.startsWith('TC-58'))
  const fixed=sum(parcels.filter(p=>!rest.includes(p)),'cash')
  const amounts=split(684300-fixed/100,rest.length)
  rest.forEach((p,i)=>{p.cash=amounts[i]*100})
  for(const row of parcels){
    if(row.merchant==='pwani')Object.assign(row,{merchant:'mwezi',merchant_name:'Mwezi Cosmetics'})
    row.zone=areas[row.area]??'next_day_city'
    row.plan=merchants.find(m=>m.id===row.merchant)?.plan??'standard'
    row.price=priceOfParcel(row,card).total
    row.held_by=row.status==='delivered'?'Customer':row.status==='on_run'?row.rider_name??'Rider':row.status==='new'?row.merchant_name:'Kilimani'
  }
  tables.parcel=parcels
  tables.custody=parcels.map(p=>record('scan-'+p.id,{at:p.created_at,holder:p.held_by,parcel:p.id,merchant:p.merchant,hub:p.hub,status:p.status}))
  tables.cash_bag=rows('cash').map(([run,rider,hub,time,due,counted,gap,by,status])=>record('cash-'+run,{run,rider,hub:slug(hub),time,
    cash_due:num(due)*100,counted:num(counted)*100,gap:num(gap)*100,by,note:status,state:'counted'}))
  tables.message_rule=['made','picked_up','at_hub','on_the_way','failed','delivered','returning'].map((step,i)=>record(step,{step,on:i!==2,
    text:['We have your order.','Your parcel has been picked up.','Your parcel has reached the hub.','Your parcel is on its way.','We couldn’t deliver today. Pick another time.','Your parcel was delivered.','Your parcel is going back to the shop.'][i],
    channels:['WhatsApp','SMS'],quiet_from:'21:00',quiet_to:'07:00'}))
}

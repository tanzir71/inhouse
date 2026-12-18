import {templates,compile} from '../tools/checks/rules.js'
import {cents,sum} from '../core/money.js'
const rec=(id,data)=>({company:'tandem',version:1,id,...data})
const amounts=s=>cents(String(s).replaceAll(',',''))
export function checksData({tables:t,read,now}){
  const d=read('checks'),rules=t.check_rule=d.scheduled[0].map(([name,source,cadence,last,found,,rate,owner,team,state],i)=>{
    const basis=templates[[0,1,2,20,7,6,10,1,5,5,10][i]]
    const id=i?'example-'+i:'far'
    const stats=d.results[0].find(r=>r[0]===name)
    return rec(id,{name,source,cadence,last,found:+found,rate,owner,team,state:state===true?'on':state===false?'off':'stopped',opens_for:'nadia',tell_person:false,
      ...(i?{historical:true,look_at:basis.look_at,steps:basis.steps,last_days:basis.last_days}:{...compile(basis),when:{kind:'daily',time:'07:00'}}),
      error:i===10?'The old first_order field is unavailable. Choose the current fields and try the check again.':'',
      prior:stats?{cases:+stats[1],confirmed:Math.round(+stats[1]*parseInt(stats[2])/100),kept:amounts(stats[4])*[5,7,9,12,4,8,31,11,18,9,10][d.results[0].indexOf(stats)],hours:[5,7,9,12,4,8,31,11,18,9,10][d.results[0].indexOf(stats)]}:null})
  })
  const cases=t.check_case=[],data=t.check_history=[]
  function person(name){
    const rider=t.person.find(p=>p.company==='tandem'&&p.name===name)
    if(rider)return rider.id
    const id=name.toLowerCase().replaceAll(' ','')
    t.person.push(rec(id,{name,active:true,rider:true,grants:[{role:'rider',places:['kilimani']}]}))
    return id
  }
  for(const [i,[name,place,n,far,cash,first]] of d.new[0].entries()){
    const id=person(name)
    const evidence=Array.from({length:+n},(_,j)=>{
      const [ref,time,distance,amount,customer]=i===0?d.case[0][j]:
        ['TC-'+(59500+i*10+j),'Thu, '+(2+j)+':00 pm',far,0,'Not asked']
      const day='2026-12-'+(time.startsWith('Tue')?'15':time.startsWith('Wed')?'16':'17')
      const row=rec('fact-'+ref,{ref,day,time,amount:i?Math.floor(amounts(cash)/+n)+(j<amounts(cash)%+n?1:0):amounts(amount),
        name,person:id,subject:id,place,accuracy:10+j*2,distance:Math.round(parseFloat(distance)*1000)-Math.min(j*20,i?90:0),customer,status:'delivered',moved:0})
      data.push(row);return row
    })
    cases.push(rec(String(1184-i),{name,subject:id,flagged_person:id,rule:'far',title:rules[0].name,opened_at:'2026-12-18T04:00:00Z',state:'open',
      amount:sum(evidence,'amount'),place,first,evidence,owner:'Nadia Karim',alternatives:['A weak location reading','The customer met the rider somewhere else','The phone was off and several deliveries were saved later.'],
      ...(i===0?{told_at:'2026-12-18T04:00:00Z',deadline:'2026-12-20T04:00:00Z',question:'Eight parcels were marked delivered between 0.6 and 3.1 km from the address. What happened?',suggested:1138000}:{} )}))
  }
  for(let j=0;j<104;j++)data.push(rec('near-'+j,{ref:'TC-'+(57400+j),day:'2026-12-'+(11+j%7),amount:34000,subject:'brian',person:'brian',name:'Brian Otieno',status:'delivered',moved:0,distance:20+(37*j)%461,accuracy:16,place:'Kilimani'}))
  const more=[
    ['Delta Pack, Delta Supplies',2,284000,'Same bank details'],['Order 8821',6,6900,'Third refund this month'],['Amina Hassan',1,6120,'Two days'],
    ['Invoice 5521',3,42500,'Kanga House'],['Fuel card 22',8,7300,'Westlands van'],['Omar Said',4,5180,'Three parcels'],
    ['Lulu Traders',7,118400,'41 of 66 returns'],['John Maina',9,24950,'Five claims'],['Westlands van',8,0,'Two fuel receipts'],['Order 8832',6,0,'Repeated refund']]
  for(const [j,[name,k,units,reason]] of more.entries()){
    const amount=units*100
    cases.push(rec(String(1139-j),{name,subject:name,amount,rule:rules[k].id,title:rules[k].name,opened_at:'2026-12-17T11:30:00Z',state:'open',owner:rules[k].owner,
      evidence:[{ref:name,day:'2026-12-17',amount,status:reason}],alternatives:['Check for a duplicate entry or a shared account.']}))
  }
  for(const [i,[id,name,title,date,why,units,owner,hours,result]] of d.closed[0].entries()){
    const rule=rules[[2,9,4,8,0,3,6,5,1,7,8,4,3][i]]
    const at='2026-12-'+String(parseInt(date)).padStart(2,'0')+'T12:00:00Z'
    cases.push(rec(id,{name,title,subject:name,amount:amounts(units),rule:rule.id,opened_at:at,decided_at:at,why,owner,decided_by:owner,hours:+hours,prior:true,state:'decided',
      result:result==='Confirmed'?'confirmed':result==='Cleared'?'cleared':'partly',evidence:[{ref:id,day:at.slice(0,10),amount:amounts(units),status:title}]}))
  }
  t.links.push(rec('example-question',{kind:'answer',person_id:'brian',record:'1184',until:'2026-12-20T04:00:00Z'}))
  t.check_source=d.files[0].slice(2).map(([[name,file],count,refresh,last,,state,columns,used],i)=>rec('history-'+i,{name,file,count:parseInt(count.replace(',','')),refresh,last,state,used,historical:true,columns:i===2?d.files[1].filter(r=>r.at(-1)).map(r=>r[0]):[],hidden:i===2?3:+columns}))
}

import {exampleMarks} from '../tools/visits/rules.js'
import {cents} from '../core/money.js'
const rec=(id,obj)=>({id,version:1,company:'rosa',place:'cebu',...obj})
const key=name=>name.toLowerCase().split(' ')[0]
const short=name=>name.replace(' City','')
const numeric=s=>Number(String(s).replace(/[^\d]/g,''))||0
const steps=[
  ['open','Is the shop open?','choice',true],['stock','Check the stock','number',true],['display','Photo of our display','photo',true],
  ['strips','Count our strips','number',true],['rack','Shelves filled','number',true],['rival','Count rival strips','number',true],
  ['problem','What needs fixing?','text',false],['note','Leave a note for the next visit','text',false]
].map(([id,label,type,must])=>({id,label,type,must}))
const days=['mon','tue','wed','thu','fri']
export function visitsData({tables,random,read}){
  const t=read('visits'),areas=t.coverage[0].map(r=>r[0])
  const people=t.team[0].map(([name,route,counts,,last],i)=>{
    const id=key(name)
    if(id!=='liza')tables.person.push(rec(id,{name,active:true,grants:[{role:'field_person',places:['cebu']}],guest:true}))
    return rec(id,{name,route,last,person_id:id,team:1+i%6,done:+counts[0],target:numeric(counts[1]),minutes:i===9?0:125,lat:10.25+random()*.02,lng:123.82+random()*.02})
  })
  tables.field_person=people
  const routes=tables.route=[]
  for(const person of [...people.slice(2,3),...people.filter(p=>p.id!=='jomar')]){
    const area=areas.find(a=>person.route.startsWith(short(a)))??areas[0]
    const ref=t.routes[0].find(r=>r[0]===person.route)
    routes.push(rec('route-'+(routes.length+1),{area,name:person.route,person_id:person.id,person:person.name,stops:[],km:Number(ref?.[2]??7),hours:Number(ref?.[3]??6),
      counts:ref?.[4]?.map(Number)??[21,22,24,23,person.target],state:'sent',day:'2026-12-18'}))
  }
  for(let i=0;i<20;i++){
    const area=areas[i%7],person=people[(i+1)%18],num=routes.filter(r=>r.area===area).length+1
    routes.push(rec('route-'+(routes.length+1),{area,name:short(area)+' 0'+num,person_id:person.id,person:person.name,stops:[],km:5+i%6,hours:4+i%4,counts:[8,11,7,13,0],state:'draft',day:'2026-12-16'}))
  }
  const shopList=tables.shop=[],visits=tables.visit=[],photos=tables.visit_photo=[]
  const fixed=t.shops[0].map(([[name,address],kind,frequency,last,order,,owes,state],i)=>({id:i?'shop-'+i:'jr',name,address,kind,frequency,last,order:numeric(order)*100,owes:numeric(owes)*100,status:state}))
  const known=['JR Mini Mart','Tabunok Corner Store','Golden Star Grocery','Santos Sari-sari','Mabini Variety','Lourdes Store','San Jose Variety','Aling Nena Store']
  const variants=['Mart','Grocery','Store','Sari-sari','Variety','Trading','Market','Mini Mart','Corner Store']
  const assign=(route,state,day,forced,misses=0)=>{
    const n=shopList.length,area=route.area,j=areas.indexOf(area)
    const info=fixed.find(r=>r.name===forced)
    const name=forced??['Diaz','Reyes','Garcia','Lim','Uy','Torres','Santos','Cruz','Reyes','Flores','Lopez'][n%11]+' '+variants[Math.floor(n/11)%9]+' '+(1+Math.floor(n/99))
    const id=info?.id??'s-'+n
    const shop=rec(id,{name,area,address:area+', Block '+(1+n%42),owner:n===0?'Rosa Lim':people[(n+7)%18].name,phone:'0917555'+String(1000+n),kind:'Sari-sari',
      lat:10.34-j*.014+random()*.015,lng:123.94-j*.019+random()*.016,best_time:n%2?'Before noon':'After 2 pm',owes:0,order:n%17*6500,...info})
    if(id==='jr'){shop.owner='Rosa Lim';shop.phone='09175550032'}
    shopList.push(shop)
    const detail=t.coverage[1].find(r=>r[1]===name)
    const visit=rec('v-'+n,{shop:id,route:route.id,person_id:route.person_id,day,kind:'regular',step_version:4,state,misses,why:detail?.[3]??(misses>1?'Closed both times':misses?'Route too long':''),
      advice:detail?.[5],minutes:parseInt(t.coverage[0][j][6]),on_time:n%100<parseInt(t.coverage[0][j][5])})
    visits.push(visit)
    const k=days[new Date(day+'T12:00:00Z').getUTCDay()-1]??'mon'
    const schedule=route.week??={}
    ;(schedule[k]??=[]).push(id)
    if(day===route.day)route.stops.push(id)
    return visit
  }
  for(const [area,p,v,,,,,order,odd] of t.coverage[0]){
    const local=routes.filter(r=>r.area===area)
    const records=[]
    let done=+v,miss=+p-done
    for(const r of local.filter(r=>r.state==='sent')){
      const person=people.find(p=>p.id===r.person_id)
      const start=Math.min(person.done,done)
      const pending=Math.min(miss,person.target-start)
      for(let i=0;i<start+pending;i++){
        const name=r.id==='route-1'?(i>=9?known[i-9]:[0,1,2,4,7].includes(i)?t.routes[1][i]?.[1]:null):null
        const state=i<start?'done':'planned'
        const record=assign(r,state,'2026-12-18',name??undefined,i<start?0:r.id==='route-1'?2:1)
        records.push(record)
      }
      done-=start;miss-=pending
    }
    for(let i=0;i<done+miss;i++){
      const state=i<done?'done':'missed'
      const twice=area==='Minglanilla'&&i-done<14
      const r=local[i%local.length]
      const day='2026-12-'+(14+Math.floor(i/local.length)%4)
      records.push(assign(r,state,day,undefined,state==='done'?0:twice?2:1))
    }
    const complete=records.filter(r=>r.state==='done')
    complete.forEach((r,i)=>{
      r.order=Math.floor(cents(order)/complete.length)+Number(i<cents(order)%complete.length)
      if(i<Number(odd)){
        const idx=photos.length
        photos.push(rec('photo-'+idx,{visit:r.id,shop:r.shop,route:r.route,area,person_id:r.person_id,day:r.day,state:'new',
          file:'data/photos/photo-'+String(idx%18+1).padStart(2,'0')+'.jpg',reason:['Our strips down by half','Looks used before','Rival rack is new','Closed, gate photo','Poster gone'][idx%5],
          print:(idx+32768).toString(16).repeat(4),counted:11+i,suggested:12+i,previous:24,marks:idx===0?exampleMarks(11+i):Array.from({length:11+i},(_,j)=>({x:.15+(j%6)*.118,y:.34+Math.floor(j/6)*.21,tag:'Our strips'}))}))
      }
    })
  }
  const categories=['regular','new','big','catch-up','collect','moved']
  tables.visit_steps=t['steps-list'][0].map(([[name,description],,used,count,finished,state],i)=>rec(categories[i]+'-live',{kind:categories[i],name,description,used,count:numeric(count),finished,
    minutes:[7,12,15,6,4,3][i],number:i===0?4:numeric(state),state:'live',from:'2026-10-01',steps:i===0?steps:steps.filter((s,j)=>j===0||j===7||j<=5-i)}))
  tables.visit_steps.push({...tables.visit_steps[0],id:'regular-5',state:'draft',from:'2026-12-21',number:5})
  tables.leave=t.team[1].map(([name,dates,days,note,,cover],i)=>rec('leave-'+i,{person_id:key(name),name,from:'2026-12-'+[19,22,29][i],to:'2026-12-'+[21,22,31][i],note,kind:['family','sick','holiday'][i],cover:key(cover),state:'asked'}))
  tables.ticket=t.tickets[0].map(([id,[text,place],found,,who,state],i)=>rec(id,{shop:shopList.find(r=>r.name===place.split(',')[0])?.id??shopList[i].id,label:place,kind:i%2?'Stock':'Equipment',text,found,who,state:/wait/i.test(state)?'waiting':'open',timing:state,replies:[]}))
}

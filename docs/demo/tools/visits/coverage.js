import {firstDay} from '../shared/empty.js'
import {html,button,jump,notify,line,badge,metrics,download,csv,nothing} from '../../ui/view.js'
import {shell,denied} from '../../ui/shell.js'
import {grid} from '../../ui/table.js'
import {dialog} from '../../ui/dialog.js'
import {input,note,select,check,empty,col,num,tools,tabs,ask,datePlus} from '../../ui/forms.js'
import {filters,go} from '../../router.js'
import {number,sum,money} from '../../core/money.js'
import {coverage as ratio} from '../../rules/coverage.js'
import {stopMap} from '../../ui/map.js'
import {cachedPage,savePage} from '../../core/outbox.js'
const root='/visits/coverage'
const catchup=root+'/catch-up'
const pct=n=>n+'%'
export const gauge=n=>html`<span class="v-gauge"><span style=${'width:'+Math.max(0,Math.min(100,n))+'%;'+(n<75?'background:#b86139':'')}></span></span>${pct(n)}`
const id=(s,k)=>encodeURIComponent(s[k])
const pick=q=>q.get('by')||'area'
async function areaMap(rows,selectArea,chosen){
  const svg=await (await fetch('data/photos/areas.svg')).text()
  const node=new DOMParser().parseFromString(svg,'image/svg+xml').documentElement
  node.removeAttribute('width');node.removeAttribute('height')
  const paths=[...node.querySelectorAll('path')].slice(-8)
  const stroke=paths.pop()
  const labels=[...node.querySelectorAll('text')].slice(-14)
  stroke.style.display='none'
  paths.forEach((path,i)=>{
    const label=labels[2*i],value=labels[2*i+1],area=label.textContent
    value.textContent=pct(rows.find(r=>r.id===area)?.percent??0)
    if(chosen===area){stroke.setAttribute('d',path.getAttribute('d'));stroke.style.display='';stroke.style.pointerEvents='none'}
    for(const el of [path,label,value]){
      el.classList.add('vis-label');el.style.pointerEvents='all'
      el.addEventListener('click',()=>selectArea(area))
    }
    label.setAttribute('tabindex','0')
    label.setAttribute('role','button')
    label.addEventListener('keydown',e=>{if(['Enter',' '].includes(e.key))selectArea(area)})
  })
  return html`<div class="coverage-map">${document.importNode?document.adoptNode(node):node}</div>`
}
export async function coverage(ctx){
  const q=ctx.route.query,by=pick(q)
  const input={by,from:q.get('from')||datePlus(ctx,-6),to:q.get('to')||datePlus(ctx)}
  const key='coverage-'+ctx.user.id+JSON.stringify(input)
  let data,offline=ctx.route.key.endsWith('offline')
  try{
    const req=await ctx.act('visits.coverage',input)
    if(!req.ok)return denied(ctx,'visits.coverage',req.say)
    const list=await ctx.act('visits.list_missed')
    data={rows:req.result,missed:list.result??[]}
    if(ctx.demo)await savePage(key,data)
  }catch{data=await cachedPage(key);offline=true}
  if(!data)return shell(ctx,{title:'No connection',body:empty('Coverage is unavailable','Reconnect to open these figures.',button('Try again',ctx.refresh))})
  const {rows,missed}=data
  if((!rows.length&&!q.size)||ctx.route.key.endsWith('first-day'))return shell(ctx,{title:'Coverage',selected:root,body:firstDay(ctx,{title:"Plan the first visits",description:"Add shops, describe a visit and invite your team.",
    options:[
      ["Bring in your shops","Start with a list of names, addresses and areas.","Choose a file","/visits/shops"],
      ["Set the steps of a visit","Decide which checks, counts and photos to ask for.","Describe a visit","/visits/steps/new"],
      ["Invite your team","Give each person the right places and role.","Invite people","/access/people/invite"]
    ],fill:()=>ctx.tryData(root)})})
  const planned=sum(rows,'planned'),visited=sum(rows,'visited'),{percent}=ratio({planned,visited})
  const selected=rows.find(r=>r.id===q.get('pick'))??[...rows].sort((a,b)=>a.percent-b.percent)[0]
  const waiting=missed.filter(r=>!selected||r[by]===selected.id)
  const open=r=>filters({pick:r.id,page:null})
  const save=()=>download('coverage.csv',csv([[by,'Planned','Visited','Missed','Covered','On time','In shop','Orders','Photos flagged'],...rows.map(r=>[r.name,r.planned,r.visited,r.missed,pct(r.percent),pct(r.on_time),r.minutes,r.order/100,r.flagged])]))
  const columns=[col('name',by[0].toUpperCase()+by.slice(1)),num('planned','Planned',number),num('visited','Visited',number),num('missed','Missed',number),num('percent','Covered',gauge),num('on_time','On time',pct,2),num('minutes','In shop',n=>n+' min',2),num('order','Orders, '+ctx.firm.currency,n=>money(n),2),num('flagged','Photos flagged',number)]
  const url=catchup+(by==='area'&&selected?'?area='+id(selected,'id'):'')
  return shell(ctx,{title:'Coverage',selected:root,hint:input.from+' to '+input.to,actions:[button('Download',save),jump(url,'Send missed shops again','bt p')],body:html`
    ${offline?tools('No connection. Showing the last saved week.',button('Try again',()=>ctx.route.seeing?go(root):ctx.refresh(),'s')):nothing}
    ${metrics([['Planned',number(planned)],['Visited',number(visited)],['Missed',number(planned-visited)],['Covered',pct(percent)],['Orders',ctx.firm.currency+' '+money(sum(rows,'order'))],['Photos flagged',sum(rows,'flagged')]])}
    <div class="workspace">${ctx.demo&&by==='area'?await areaMap(rows,id=>open({id}),selected?.id):nothing}<div class="column">
    ${tools(...tabs(q,'by',[[null,'Area'],['route','Route'],['person','Person']]),html`<span class="sp"></span>${['from','to'].map(k=>html`<input aria-label=${k} type="date" .value=${input[k]} @change=${e=>filters({[k]:e.target.value})}>`)}`)}
    <div class="scroll">${grid({columns,rows,selected:selected?.id,open,query:q,page:false,caption:'Coverage by '+by})}
    <div class="bh"><h2 class="h">${selected?.name} · ${number(waiting.length)} missed</h2><span class="sp"></span>${jump(url,'Plan a catch-up route','bt s')}</div>
    ${grid({columns:[col('shop_name','Shop'),col('day','Planned'),col('why','Why it was missed'),col('person_name','Usual person'),col('advice','Do this',r=>r.advice||r.best_time)],rows:waiting.slice(0,12),caption:'Missed shops',page:false,sort:false,open:r=>go('/visits/shops?q='+id(r,'shop_name'))})}
    </div></div></div>`})
}
export async function sendRoutes(ctx,routes){
  const result=await dialog({title:'Send the route?',yes:'Send to '+routes.length+(routes.length===1?' person':' people'),body:html`
    ${routes.map(r=>line(r.person||r.name,r.stops.length+' shops'))}<p>${ctx.demo?'These links open the made-up routes here.':'Each person will receive a link to their own stops.'}</p>`,
    submit:async()=>{
      const sent=[]
      for(const r of routes){
        const reply=await ctx.act('visits.send_route',{route:r.id},{once:'send-'+r.id+'-'+r.version,confirm:true})
        if(!reply.ok)return reply
        sent.push(reply.result)
      }
      return sent
    }})
  if(result){
    if(ctx.demo)await dialog({title:'Routes sent',yes:'See the team',body:result.map(r=>html`<p>${jump('/v/'+encodeURIComponent(r.link),'Open '+r.person+'’s stops','bt')}</p>`)})
    go('/visits/team')
  }
}
export async function catchUp(ctx){
  const q=ctx.route.query,area=q.get('area')||(ctx.demo?'Minglanilla':'')
  const result=await ctx.act('visits.list_missed',{...area?{area}:{},times_in_a_row:q.get('all')?1:2})
  if(!result.ok)return denied(ctx,'visits.list_missed',result.say)
  const shops=[...new Set(result.result.map(v=>v.shop))]
  const back=jump(root,'Coverage','bt')
  if(!shops.length)return shell(ctx,{title:'Catch-up route',selected:root,actions:[back],body:empty('No shops to send','Choose another area or include shops missed just once.',button('Include all missed shops',()=>filters({all:1})))})
  const args={shops:shops.slice(0,500),day:q.get('day')||datePlus(ctx,1)}
  const req=await ctx.act('visits.plan_route',{...args,dry_run:true})
  if(!req.ok)return denied(ctx,'visits.plan_route',req.say)
  const {routes,left}=req.result
  const rows=routes.flatMap(r=>r.stops.map((s,i)=>({...s,person:r.person,n:i+1})))
  const send=async()=>{
    const saved=await ctx.act('visits.plan_route',{...args,dry_run:false},{once:crypto.randomUUID()})
    if(!saved.ok)return notify(saved.say)
    await sendRoutes(ctx,saved.result.routes)
  }
  return shell(ctx,{title:'Catch-up route',hint:area+' · '+shops.length+' shops',selected:root,
    actions:[back,button('Print it',()=>window.print()),button('Send to '+routes.length+' people',send,'p','',!routes.length)],body:html`
    ${tools(...tabs(q,'all',[[null,'Missed twice'],['yes','All missed']]),html`<input type="date" aria-label="Route day" .value=${args.day} @change=${e=>filters({day:e.target.value})}>`,badge((left.length+shops.length-args.shops.length)+' left without room'))}
    <div class="workspace"><div class="column">${grid({columns:[col('n','Stop'),col('name','Shop'),col('why','Reason',null,2),col('best_time','Best time'),col('person','Who')],rows,caption:'Planned catch-up route',query:q,selected:q.get('shop'),open:r=>filters({shop:r.id})})}</div>
    ${stopMap(ctx,rows,s=>filters({shop:s.id}),true)}</div>`})
}
function editRoute(ctx,route,people){
  const day='fri'
  return ask(ctx,route?'Change route':'New route',html`
    ${!route?html`${input('name','Route name')}${input('area','Area')}`:nothing}${select('person','Who',people.map(p=>[p.id,p.name]),route?.person_id)}
    ${select('day','Day',['mon','tue','wed','thu','fri','sat','sun'],day)}
    ${note('Shop IDs in order, one per line','shops',route?.stops.map(s=>s.id).join('\n')??'')}<p>Copy IDs from Shops. Changes make a new draft. Send it to update the phone.</p>`,
    'Save route','visits.change_route',d=>({route:route?.id??'new',...Object.fromEntries(d),shops:d.get('shops').split(/[\s,]+/).filter(Boolean)}),r=>{filters({pick:r.id});ctx.refresh()})
}
async function even(ctx,area){
  const reply=await ctx.act('visits.even_out',{area,dry_run:true})
  if(!reply.ok)return notify(reply.say)
  if(!reply.result.moves.length)return notify('No moves would shorten the longer routes here.')
  await ask(ctx,'Even out '+area,reply.result.moves.map(m=>line(m.shop,m.from+' → '+m.to)),'Move shops','visits.even_out',{area,dry_run:false})
}
export async function routes(ctx){
  const q=ctx.route.query,res=await ctx.act('visits.list_routes',{too_long:q.has('long')})
  if(!res.ok)return denied(ctx,'visits.list_routes',res.say)
  const {routes,people}=res.result,r=routes.find(r=>r.id===q.get('pick'))??routes[0]
  return shell(ctx,{title:'Routes',hint:routes.length+' routes · '+people.length+' people',actions:[jump('/visits/leave','Who covers whom','bt'),button('Even them out',()=>even(ctx,r.area),'','',!r),button('New route',()=>editRoute(ctx,null,people),'p')],body:html`
    ${tools(...tabs(q,'long',[[null,'All routes'],['1','Over 8 hours']]),ctx.demo?jump('/v/example-visit','Open the phone route','bt s'):nothing)}
    <div class="workspace"><div class="column">${grid({columns:[col('name','Route'),col('person','Person'),num('km','Km',number),num('hours','Hours a day',n=>html`${n>8?badge(n+' · Too long','ho'):n}`),col('counts','Shops by day',r=>r.counts?.join(' · '),2)],rows:routes,caption:'Field routes',query:q,selected:r?.id,open:r=>filters({pick:r.id})})}</div>
    ${r?html`<section class="column">${tools(r.name,button('Change route',()=>editRoute(ctx,r,people),'s'),r.state==='draft'?button('Send route',()=>sendRoutes(ctx,[r]),'p s'):badge('Sent','ok'))}
      ${stopMap(ctx,r.stops,null,true)}${grid({columns:[col('name','Shop'),col('address','Address'),col('state','Visit')],rows:r.stops,page:false,sort:false,caption:'Route stops'})}</section>`:nothing}</div>`})
}

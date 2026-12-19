import {html,button,notify,badge,metrics,jump,line,panel,nothing} from '../../ui/view.js'
import {shell,denied} from '../../ui/shell.js'
import {movement} from '../../ui/charts.js'
import {grid} from '../../ui/table.js'
import {dialog} from '../../ui/dialog.js'
import {tools,ask,col,num,flag,select,input,note,check,search,tabs,datePlus,includes} from '../../ui/forms.js'
import {filters} from '../../router.js'
import {number,money,sum} from '../../core/money.js'
import {readSheet} from '../../core/files.js'
import {stopMap} from '../../ui/map.js'
const view=(ctx,rows,columns,caption,detail,options={})=>{
  const q=ctx.route.query
  const picked=q.has('pick')?rows.find(r=>r.id===q.get('pick')):rows[0]
  return html`<div class="workspace"><div class="column">${grid({rows,columns,caption,query:q,selected:picked?.id,open:r=>filters({pick:r.id}),...options})}</div>
    ${picked?panel(picked.name||picked.id,detail(picked),()=>filters({pick:'none'})):nothing}</div>`
}
async function addShop(ctx,r={}){
  const result=await dialog({title:r.id?'Edit shop':'Add a shop',yes:r.id?'Save details':'Add shop',body:html`${input('name','Name',r.name)}${input('owner','Owner',r.owner,'text',false)}${input('phone','Phone with country code',r.phone,'tel',false)}${input('area','Area',r.area)}${input('address','Street address',r.address)}
    ${select('kind','Shop kind',['corner_shop','mini_mart','wholesale','pharmacy','other',...r.kind&&!['corner_shop','mini_mart','wholesale','pharmacy','other'].includes(r.kind)?[r.kind]:[]],r.kind)}${input('lat','Latitude',r.lat,'number',false)}${input('lng','Longitude',r.lng,'number',false)}${check('confirm','This is a different shop from a similar one.') }`,
    submit:d=>{
      const {lat,lng,confirm,...data}=Object.fromEntries(d)
      for(const key of ['phone','owner'])if(!data[key])delete data[key]
      if(!!lat!==!!lng)throw Error('Enter both coordinates or leave both blank.')
      if(lat&&lng)data.place={lat:Number(lat),lng:Number(lng),accuracy_m:0}
      if(r.id)data.shop=r.id
      return ctx.act('visits.add_shop',data,{seen_version:r.version,confirm:!!confirm,once:crypto.randomUUID()})
    }})
  if(result?.ok)ctx.refresh()
}
async function importShops(ctx){
  const ok=await dialog({title:'Bring in shops',yes:'Add shops',body:html`<p>Use a CSV or XLSX with the column names Name, Address, Area, Kind, Owner and Phone. The last two are optional.</p>
    <label class="field">Shop list<input name="file" type="file" accept=".csv,.xlsx" required></label>`,
    submit:async data=>{
      const [names,...rows]=await readSheet(data.get('file'))
      const keys=names.map(s=>s.trim().toLowerCase()),skipped=[]
      if(!['name','address','area','kind'].every(k=>keys.includes(k)))throw Error('Check the column names in the first row.')
      for(const [n,row] of rows.entries()){
        const input=Object.fromEntries(keys.flatMap((k,i)=>row[i]&&['name','address','area','kind','owner','phone'].includes(k)?[[k,row[i]]]:[]))
        const result=await ctx.act('visits.add_shop',input,{once:crypto.randomUUID()})
        if(!result.ok)skipped.push([n+2,result.say])
      }
      return {count:rows.length-skipped.length,skipped}
    }})
  if(ok){
    await ctx.refresh()
    dialog({title:ok.count+' shops added',body:html`<p>${ok.skipped.length} rows need another look.</p>${ok.skipped.map(([n,s])=>line('Row '+n,s))}`})
  }
}
export async function shops(ctx){
  const q=ctx.route.query,batch=Number(q.get('batch'))||1,res=await ctx.act('visits.list_shops',{text:q.get('shop')||q.get('q')||'',page:batch,doubles:q.has('similar')})
  if(!res.ok)return denied(ctx,'visits.list_shops',res.say)
  const {rows,total}=res.result
  const join=r=>ask(ctx,'Keep '+r.name,html`<p>Visits and outstanding amounts will move here. The other entry will close.</p>${input('join','ID of the other shop',rows.find(s=>s.name===r.name&&r.id!==s.id)?.id)}`,'Join shops','visits.join_shops',d=>({keep:r.id,join:d.get('join')}))
  const detail=r=>html`${line('Shop ID',r.id)}${line('Address',r.address)}${line('Owner',r.owner)}${line('Phone',r.phone)}${line('Best time',r.best_time)}${line('Owes',money(r.owes))}
    ${button('Edit details',()=>addShop(ctx,r))} ${jump('/plan/shops?shop='+encodeURIComponent(r.id),'Record purchases','bt')} ${button('Copy shop ID',()=>navigator.clipboard.writeText(r.id).then(()=>notify('Copied shop ID.')))} ${button('Join a duplicate',()=>join(r))}
    <div class="column">${stopMap(ctx,[r])}</div>`
  const columns=[col('name','Shop'),col('area','Area'),col('kind','Kind'),col('frequency','We go',null,2),col('last','Last visit'),num('order','Last order',n=>money(n),2),num('owes','Owes',n=>money(n)),col('status','State',r=>r.similar?badge('Similar name','ho'):r.status)]
  return shell(ctx,{title:'Shops',hint:number(total)+' shops',actions:[button('Bring in a list',()=>importShops(ctx)),button('Add a shop',()=>addShop(ctx),'p')],body:html`
    ${tools(search(q,'Shop, address or phone'),...tabs(q,'similar',[[null,'All shops'],['1','Look like doubles']]),html`<span class="sp"></span>`,button('Previous 100',()=>filters({batch:batch-1,page:null}),'s','',batch<=1),button('Next 100',()=>filters({batch:batch+1,page:null}),'s','',batch*100>=total))}
    ${view(ctx,rows,columns,'Shops',detail)}`})
}
export const reject=(ctx,id)=>ask(ctx,'Reject this visit?',html`<p>This visit will leave the coverage total. The person who visited can reply.</p>${note()}`,'Reject visit','visits.reject',d=>({visit:id,why:d.get('why')}))
export async function team(ctx){
  const q=ctx.route.query,day=q.get('day')||datePlus(ctx)
  const res=await ctx.act('visits.team_today',{day,...q.has('team')?{team:q.get('team')}:{}})
  if(!res.ok)return denied(ctx,'visits.team_today',res.say)
  const rows=res.result.map(p=>({...p,done:p.visits.filter(v=>v.state==='done').length,planned:p.visits.length}))
  const columns=[col('name','Person'),col('route','Route'),col('done','Visits',r=>r.done+' of '+r.planned),col('visits','Visits in order',r=>html`<div class="vis-day">${r.visits.map(v=>html`<i title=${v.shop_name+' · '+v.state} class=${v.state}></i>`)}</div>`),col('last','Last check-in',null,2)]
  const detail=p=>html`${line('Done',p.done+' of '+p.planned)}${p.visits.map(v=>html`<details><summary class="kv">${v.shop_name} ${badge(v.state,v.state==='done'?'ok':'id')}</summary>
    ${line('Time in shop',v.minutes+' min')}${v.why?line('Note',v.why):nothing}${v.state==='done'?button('Reject visit',()=>reject(ctx,v.id),'s'):nothing}</details>`)}`
  return shell(ctx,{title:'Team today',hint:sum(rows,'done')+' of '+sum(rows,'planned')+' visits done',actions:[jump('/visits/leave','Leave','bt'),jump('/visits/routes','Change routes','bt'),jump('/access/people/invite','Add a person','bt p')],body:html`
    ${tools(html`<input aria-label="Day" type="date" .value=${day} @change=${e=>filters({day:e.target.value})}>`,...tabs(q,'team',[[null,'All teams'],...[1,2,3,4,5,6].map(n=>[String(n),'Team '+n])]))}
    ${view(ctx,rows,columns,'Team progress',detail,{roomy:true})}`})
}
export async function leave(ctx){
  const reply=await ctx.act('visits.list_leave')
  if(!reply.ok)return denied(ctx,'visits.list_leave',reply.say)
  const {people,rows}=reply.result,staff=new Map(people.map(p=>[p.id,p.name]))
  const add=()=>ask(ctx,'Ask for leave',html`${select('kind','Reason',['holiday','family','sick','other'])}${input('from','From',datePlus(ctx,1),'date')}${input('to','Through',datePlus(ctx,1),'date')}${note('Note','note','',false)}`,'Send request','visits.ask_leave',d=>Object.fromEntries(d))
  const decide=(r,yes)=>ask(ctx,(yes?'Approve leave for ':'Say no to ')+r.name,html`${line(r.from,r.to)}${yes?select('cover','Who covers',[['','No cover'],...people.filter(p=>p.id!==r.person_id).map(p=>[p.id,p.name])],r.cover):nothing}${note('Your note','note','',false)}`,yes?'Approve':'Say no','visits.approve_leave',d=>({request:r.id,yes,note:d.get('note'),...d.get('cover')?{cover:d.get('cover')}:{}}))
  const columns=[col('name','Person'),col('from','From'),{key:'days',label:'Days',numeric:true,value:r=>1+(Date.parse(r.to)-Date.parse(r.from))/86400000},col('to','Through'),col('kind','Why'),col('note','Note'),col('cover','Who covers',r=>staff.get(r.cover)||'Unassigned'),col('state','Decision',r=>r.state==='asked'?html`${button('Say no',()=>decide(r,false),'s')} ${button('Approve',()=>decide(r,true),'s p')}`:badge(r.state==='yes'?'Approved':'Declined'))]
  return shell(ctx,{title:'Leave',hint:rows.filter(r=>r.state==='asked').length+' waiting for you',actions:[jump('/visits/routes','Move shops','bt'),button('Ask for leave',add,'p')],body:html`
    ${movement('Leave requests',[
      ['Waiting',rows.filter(r=>r.state==='asked').length],
      ['Approved',rows.filter(r=>r.state==='yes').length],
      ['Declined',rows.filter(r=>r.state==='no').length]
    ],number)}
    ${grid({rows,columns,query:ctx.route.query,caption:'Leave requests',roomy:true})}`})
}
export async function tickets(ctx){
  const q=ctx.route.query,res=await ctx.act('visits.list_tickets',q.has('state')?{state:q.get('state')}:{})
  if(!res.ok)return denied(ctx,'visits.list_tickets',res.say)
  const open=()=>ask(ctx,'Open a ticket',html`${input('shop','Shop ID')}${input('kind','Kind')}${note('What needs fixing?','text')}${input('who','Assign to','','text',false)}`,'Open ticket','visits.change_ticket',d=>Object.fromEntries([...d].filter(([,v])=>v)))
  const update=r=>ask(ctx,'Update '+r.id,html`${select('state','State',['open','waiting','done'],r.state)}${input('who','With',r.who,'text',false)}${note('Reply','text')}`,'Save reply','visits.change_ticket',d=>({ticket:r.id,...Object.fromEntries([...d].filter(([,v])=>v))}))
  const rows=filterRows(res.result,q)
  const columns=[col('id','Number'),col('text','What’s wrong'),col('label','Shop'),col('found','Found by'),col('who','With'),col('state','State',r=>badge(r.state))]
  const detail=r=>html`<p>${r.text}</p>${line('Found by',r.found)}${line('With',r.who)}${line('Shop',r.label)}${r.replies.map(v=>line(v.by,v.text))}${button('Reply or close',()=>update(r),'p')}`
  return shell(ctx,{title:'Tickets',hint:rows.length+' tickets',actions:[button('Open a ticket',open,'p')],body:html`${tools(search(q),...tabs(q,'state',[[null,'All'],['open','Open'],['waiting','Waiting'],['done','Done']]))}${view(ctx,rows,columns,'Tickets',detail)}`})
}
const filterRows=(rows,q)=>rows.filter(r=>includes(r,q.get('q')))

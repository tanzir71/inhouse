import {html,button,nothing,line,panel,notify,jump,download,badge,metrics} from '../../ui/view.js'
import {fields as actionFields,values as actionValues} from '../../core/form.js'
import {readSheet} from '../../core/files.js'
import {dialog} from '../../ui/dialog.js'
import {shell,denied} from '../../ui/shell.js'
import {grid} from '../../ui/table.js'
import {select,check,note,input,ask,perform,datePlus,includes,col,num,flag,search,tools} from '../../ui/forms.js'
import {go,filters} from '../../router.js'
import {options} from './people.js'
import {number} from '../../core/money.js'
const url=path=>new URL(path,location.href.split('#')[0]).href
const actionsRoot='/access/actions/'
const copy=async text=>{try{await navigator.clipboard.writeText(text);notify('Copied.')}catch{notify('Select the text to copy it.')}}
export async function showSecret(ctx,secret,endpoint){
  await dialog({title:'Save this key now',body:html`<p>${ctx.demo?'This example key works only with made-up data in this browser.':'Keep this key in a server secret store. It will not be shown again.'}</p>
    <pre class="rule-sql">${secret}</pre>${button('Copy key',()=>copy(secret))}
    ${!ctx.demo?html`<h3>Server address</h3><pre class="rule-sql">${url(endpoint)}</pre>${button('Copy address',()=>copy(url(endpoint)))}`:nothing}`,yes:'Done'})
}
async function connect(ctx){
  const people=(await ctx.act('access.list_people')).result?.filter(p=>p.active)??[ctx.user]
  const catalog=ctx.contracts.actions.filter(a=>!ctx.contracts.roles.assistants.never.includes(a.name)&&!['link','anyone'].includes(a.places)&&a.name!=='access.answer')
  return ask(ctx,'Connect an assistant',html`${input('name','Assistant name')}${select('person','Acts for',options(people),ctx.user.id)}
    ${input('limit','Calls a day',200,'number',true,{step:1,min:1})}${input('end','Last day',datePlus(ctx,30),'date',true,{min:datePlus(ctx),max:datePlus(ctx,89)})}
    ${check('names','May see names and phone numbers')}
    <h3>Allowed actions</h3><p>Choose only what it needs. Money and permission changes still need a person.</p>
    ${Object.entries(Object.groupBy(catalog,a=>a.name.split('.')[0])).map(([tool,items])=>html`<details><summary>${tool}</summary>
      ${items.map(a=>check(a.name,a.title+(a.asks_a_person?' · asks first':''),a.name==='parcels.list_orders'))}</details>`)}`,
    'Make key','access.connect_assistant',d=>({name:d.get('name'),acts_for:d.get('person'),can:catalog.filter(a=>d.has(a.name)).map(a=>a.name),names_and_phones:d.has('names'),a_day:+d.get('limit'),until:d.get('end')}),
    async r=>{await showSecret(ctx,r.secret,'mcp');ctx.refresh()})
}
export async function assistants(ctx){
  const res=await ctx.act('access.list_assistants')
  if(!res.ok)return denied(ctx,'access.list_assistants',res.say)
  const people=(await ctx.act('access.list_people')).result??[]
  const rows=res.result.map(r=>({...r,person:people.find(p=>p.id===r.acts_for)?.name||r.acts_for,state:r.revoked?'Stopped':r.until<=ctx.now?'Expired':'Connected'}))
  const q=ctx.route.query,r=rows.find(r=>r.id===q.get('pick'))??rows[0]
  const stop=all=>ask(ctx,all?'Stop all assistants?':'Stop '+r.name+'?',html`<p>The keys stop working immediately. Pending requests from them are withdrawn. Make a new key to connect again.</p>`,'Stop now','access.stop_assistant',all?{all:true}:{assistant:r.id})
  const approvals=(await ctx.act('access.list_approvals',{state:'waiting'})).result?.filter(a=>a.assistant)??[]
  return shell(ctx,{title:'Assistants and apps',hint:rows.filter(r=>r.state==='Connected').length+' connected',actions:[button('Stop all',()=>stop(true),'','',!rows.length),button('Connect one',()=>connect(ctx),'p')],body:html`
    <div class="workspace"><div class="column">${grid({rows,query:q,caption:'Connected assistants',open:r=>filters({pick:r.id}),selected:r?.id,columns:[
      col('name','Name'),col('person','Acts for'),col('can','Actions',r=>r.can.length),num('used','Today',number),num('daily_limit','Daily limit',number),
      col('until','Until',r=>r.until.slice(0,10)),col('state','State',r=>badge(r.state))]})}
      ${approvals.length?tools(...approvals.map(a=>jump('/access/approvals?request='+a.id,'Waiting · '+ctx.action(a.action)?.title,'bt s'))):nothing}</div>
      ${panel(r?.name||'How it works',html`${r?html`${line('Acts for',r.person)}${line('Key ends',r.key_ends)}${line('Names and phones',r.names_and_phones?'Visible':'Hidden')}
        <h3>Allowed actions</h3>${r.can.map(name=>line(jump(actionsRoot+name,ctx.action(name)?.title||name),ctx.action(name)?.asks_a_person?'Ask':'Allowed'))}
        ${button('Stop this assistant',()=>stop(false),'','',r.state!=='Connected')}`:nothing}
        <h3>For every assistant</h3><p>The person’s current access is the limit. Requests expire in 15 minutes. Keys last up to 90 days.</p>
        ${jump('/access/add','Add Access to an app','bt s')}`)}
    </div>`})
}
function sample(a){
  if(a.name==='parcels.track')return {parcel:'TC-60481',show:'history'}
  if(a.name==='parcels.plan_run')return {hub:'kilimani',leaves_at:'09:00',max_parcels:12,dry_run:true}
  const fields=a.input.properties
  return Object.fromEntries(a.input.required.map(k=>{
    const f=fields[k]
    return [k,f.enum?.[0]??f.default??({integer:1,number:1,boolean:false,object:{},array:[]}[f.type]??'')]
  }))
}
function sandbox(ctx,a){
  const out=document.createElement('pre');out.className='rule-sql'
  const body=actionFields(a,sample(a),{person:ctx.directory,acts_for:ctx.directory,role:ctx.contracts.roles.roles})
  return dialog({title:'Preview '+a.name,yes:'Preview',body:html`<p>Uses this browser’s made-up data. Changes are discarded.</p>
    ${body}${out}`,submit:async d=>{
      const args=await actionValues(a,d,async file=>{
        const id=crypto.randomUUID()
        ctx.files.set(id,await readSheet(file))
        return id
      })
      const result=await ctx.act(a.name,args,{dry_run:true})
      out.textContent=JSON.stringify(result.ok?result.result.preview:result,null,2).slice(0,12000)
      return false
    }})
}
export async function actions(ctx){
  const res=await ctx.act('access.list_actions')
  if(!res.ok)return denied(ctx,'access.list_actions',res.say)
  const q=ctx.route.query,rows=res.result.filter(a=>includes(a,q.get('q'))&&(!q.get('kind')||q.get('kind')===a.kind)&&(!q.get('tool')||a.name.startsWith(q.get('tool')+'.'))).map(a=>({...a,id:a.name}))
  const a=rows.find(a=>a.name===ctx.route.params.name)??rows[0]
  const text=JSON.stringify(a,null,2)
  return shell(ctx,{title:'Actions',hint:rows.length+' actions',selected:actionsRoot+'parcels.track',actions:[
    button('Download schema',()=>download('actions.json',JSON.stringify({actions:res.result},null,2),'application/json')),
    ctx.demo&&a?button('Try on made-up data',()=>sandbox(ctx,a),'p'):nothing],body:html`
    ${tools(search(q,'What do you want to do?'),...Object.entries({tool:ctx.tools,kind:['read','change','needs_yes']}).map(([key,values])=>html`<select aria-label=${key} @change=${e=>filters({[key]:e.target.value,page:null})}>
      <option value="">All ${key}s</option>${values.map(v=>html`<option value=${v} ?selected=${q.get(key)===v}>${flag(v)}</option>`)}</select>`))}
    <div class="workspace">${grid({rows,query:q,caption:'Action directory',selected:a?.id,open:r=>go(actionsRoot+r.name+'?'+q),
      columns:[col('title','In plain words'),col('name','Action'),col('kind','Kind',r=>badge(flag(r.kind)))]})}
      ${a?panel(a.name,html`<p>${a.description}</p>${line('Permission',a.needs)}${line('Where',flag(a.places))}${line('Undo',a.undo||'No')}
        ${button('Copy schema',()=>copy(text),'s')}<pre class="rule-sql action-schema">${text}</pre>`):nothing}</div>`})
}
async function register(ctx){
  const acts=ctx.contracts.actions.filter(a=>!['anyone','link'].includes(a.places))
  return ask(ctx,'Connect an app',html`${input('name','Application name')}<p>Use a separate key for each server. The key can ask for a decision on these actions.</p>
    <details open><summary>Actions</summary>${acts.map(a=>check(a.name,a.name,a.name==='parcels.list_orders'))}</details>`,'Create app key','access.connect_app',
    d=>({name:d.get('name'),actions:acts.filter(a=>d.has(a.name)).map(a=>a.name)}),async r=>{await showSecret(ctx,r.secret,'api/can');ctx.refresh()})
}
export async function addApp(ctx){
  const res=await ctx.act('access.list_apps')
  if(!res.ok)return denied(ctx,'access.list_apps',res.say)
  const q=ctx.route.query,lang=q.get('lang')||'Node'
  const examples={Node:"import {can} from './inhouse.mjs'\nif (!await can(user.id, 'parcels.list_orders', {place: hub})) {\n  return response.sendStatus(403)\n}",
    Python:"from inhouse import can\nif not can(user.id, 'parcels.list_orders', place=hub):\n    return 'Access denied', 403",
    PHP:"require_once 'inhouse.php';\nif (!\\InhouseClient\\can($userId, 'parcels.list_orders', ['place'=>$hub])) {\n    http_response_code(403);\n    exit;\n}"}
  const example=examples[lang]||examples.Node
  return shell(ctx,{title:'Add Access to your own app',actions:[button('Connect an app',()=>register(ctx),'p')],body:html`<div class="access-form">
    <section><h2>Protect an action</h2><p>Keep your sign-in. Map a signed-in account to its Inhouse person ID on your server. Pick the action and workplace for each endpoint.</p>
    ${tools(...Object.keys(examples).map(k=>button(k,()=>filters({lang:k}),lang===k?'s p':'s')))}
    <pre class="rule-sql">${example}</pre>${button('Copy example',()=>copy(example))}
    <h3>Use the client on your server</h3><p>Set INHOUSE_URL to the installation base and INHOUSE_APP_KEY to the private key. The client asks for a decision on every call. A failed connection denies access.</p>
    <p>Set INHOUSE_LOG_ONLY=1 to observe decisions alongside your current controls. Remove it to enforce the answers.</p>
    ${jump('/access/actions/parcels.list_orders','Find an action','bt')} <a class="bt" href="https://github.com/tanzir71/inhouse/tree/main/clients" target="_blank" rel="noopener">Client guide</a></section>
    <aside><h2>Connected apps</h2>${res.result.length?res.result.map(r=>html`${line(r.name,r.stopped_at?'Stopped':r.actions.length+' actions')}${r.stopped_at?nothing:button('Stop key',()=>ask(ctx,'Stop '+r.name+'?','Requests with this key will be denied.','Stop','access.stop_app',{app:r.id}),'s')}`):html`<p>No apps connected yet.</p>`}
    <h3>Check what people can do</h3>${jump('/access/people/farah','Open People','bt s')}</aside></div>`})
}

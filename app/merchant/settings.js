import {html,nothing,button,badge,jump,notify,avatar,line,metrics} from '../ui/view.js'
import {dialog,confirmAction} from '../ui/dialog.js'
import {grid} from '../ui/table.js'
import {shell,denied} from '../ui/shell.js'
import {filters,go} from '../router.js'
import {identityEditor,courierIdentity,deliveries} from './identity.js'
import {copy} from './orders.js'
import {day,timeAt} from '../core/clock.js'

const labels={
  'parcels.orders.add':'Add orders','parcels.orders.see':'Follow orders','parcels.names.see':'Read names, phones and addresses',
  'parcels.orders.change':'Change orders','parcels.cash.change':'Change what to collect','parcels.labels.add':'Print labels',
  'parcels.pickups.add':'Arrange pickups','parcels.pickups.see':'See pickups','parcels.messages.add':'Message customers',
  'parcels.messages.see':'See messages','parcels.problems.change':'Answer the rider','parcels.page.change':'Change the tracking page',
  'parcels.page.see':'See shop settings','pay.runs.see':'See statements','pay.questions.add':'Ask about a charge',
  'pay.account.add':'Request a change of account','parcels.shop_people.change':'Invite or change people','parcels.shop_people.remove':'Remove people',
  'parcels.keys.approve':'Make a key','parcels.keys.change':'Manage connections','access.approvals.add':'Request access'
}
const toggle=(name,text,checked)=>html`<label class="shop-toggle"><input type="checkbox" name=${name} ?checked=${!!checked}>${text}</label>`
const types=ctx=>ctx.contracts.roles.roles.filter(r=>r.id.startsWith('merchant_'))
const showError=reply=>{if(!reply.ok)notify(reply.say);return reply.ok}
const secret=key=>dialog({title:'Copy the key now',body:html`<p>It is shown once. Store it with your passwords. Keep it out of chats and pages.</p><pre class="shop-code">${key}</pre>${button('Copy key',()=>copy(key))}`,yes:'Done'})
const settingNames={amount:'What to pay',phone:'Your shop phone',contents:'What’s inside',rating:'Ask how it went',returns:'Send it back'}
const messageNames={made:'We have your order',pickup:'When it’s picked up',today:'It comes today',missed:'We missed you',delivered:'It’s delivered'}
const address=page=>new URL('#/t?shop='+encodeURIComponent(page.address),location.href).href
const sample=page=>'<script src="'+new URL('track.js',location.href).href+'" data-shop="'+page.address+'"></script>'
export async function courierSettings(ctx){
  const reply=await ctx.act('parcels.list_merchants')
  if(!reply.ok)return denied(ctx,'parcels.list_merchants',reply.say)
  const all=reply.result,query=ctx.route.query
  const shop=all.find(m=>m.id===query.get('shop'))
  const defaults=all[0]?.defaults??{}
  const can={...defaults,...shop?.can}
  const rights=ctx.contracts.roles.roles.find(r=>r.id==='merchant').can
  const pending=all.filter(m=>m.status==='Waiting')
  async function invite(){
    const result=await dialog({title:'Invite shops',body:html`<p>One link for each shop. ${ctx.demo?'These invitations stay in the demo.':''}</p>
      ${pending.map(m=>toggle(m.id,m.name,true))}`,yes:'Send invitations',submit:d=>ctx.act('parcels.invite_merchant',{merchants:[...d.keys()]})})
    if(result?.ok){notify(result.result.invited+' shops invited.');ctx.refresh()}
  }
  async function save(e){
    e.preventDefault()
    const d=new FormData(e.currentTarget)
    const input={can:Object.fromEntries(rights.map(k=>[k,d.has(k)])),...shop?{merchant:shop.id}:{}}
    if(!shop&&!await confirmAction('Save the rules for all shops?','Individual shop settings will keep their own values.','Save rules'))return
    const r=await ctx.act('parcels.set_merchant_can',input)
    if(showError(r)){notify('Shop permissions saved.');ctx.refresh()}
  }
  const columns=[{key:'name',label:'Merchant',render:m=>html`<b>${m.name}</b><small>${m.owner}</small>`},
    {key:'weekly',label:'This week',numeric:true},{key:'first',label:'First try',priority:2},{key:'source',label:'Orders from',priority:3},
    {key:'status',label:'State',render:m=>badge(m.status,m.status==='Active'?'ok':'ho')},
    {key:'open',label:'',sort:false,render:m=>button('Settings',()=>filters({shop:m.id}),'s')}]
  return shell(ctx,{title:'Merchant pages',selected:'/parcels/merchants',hint:'What your shops can do',actions:[
    button('Courier identity',()=>courierIdentity(ctx)),ctx.demo?jump('/see/merchant/today','See Mwezi’s page','bt'):nothing,button('Invite '+pending.length+' shops',invite,'p','',!pending.length)],
    body:html`${metrics([['Merchants',all.length],['Waiting',pending.length],['With their own rules',all.filter(m=>m.can).length]])}
    <div class="merchant-scroll"><div class="shop-columns"><div class="shop-stack">
      <div class="shop-actions">${button('All shops',()=>filters({shop:null}),!shop?'p':'')}<span class="mu">Choose a shop to change its rules.</span></div>
      ${grid({columns,rows:all,roomy:true,caption:'Shop settings',selected:shop?.id,query,open:r=>filters({shop:r.id})})}</div>
      <aside class="shop-stack shop-side"><form class="shop-card" @submit=${save}><h2>${shop?.name??'All shops'}</h2>
      <p>People at a shop can have fewer permissions. They can only see their own shop.</p>
      ${rights.map(k=>toggle(k,labels[k]??k,can[k]!==false))}
      <div class="shop-actions"><button class="bt p" type="submit">Save rules</button>
      ${shop?.can?button('Use all-shop rules',async()=>{
        if(showError(await ctx.act('parcels.set_merchant_can',{merchant:shop.id,can:{}})))ctx.refresh()
      }):nothing}</div></form></aside></div></div>`})
}
async function editPerson(ctx,p){
  const roles=types(ctx)
  const result=await dialog({title:p?'Change access for '+p.name:'Add a person',yes:p?'Save access':'Invite person',
    body:html`<label class="field">Name<input name="name" .value=${p?.name??''} required></label>
    <label class="field">Phone<input type="tel" name="phone" .value=${p?.phone??''} required></label>
    <label class="field">Work<select name="role">${roles.map(r=>html`<option value=${r.id} ?selected=${p?.grants[0]?.role===r.id}>${r.name}</option>`)}</select></label>`,
    submit:d=>ctx.act('parcels.set_shop_person',{...p?{person:p.id}:{},name:d.get('name'),phone:d.get('phone'),can:roles.find(r=>r.id===d.get('role')).can})})
  if(result?.ok){notify('Access saved.');ctx.refresh()}
}
async function removePerson(ctx,p){
  if(!await confirmAction('Remove '+p.name+'?','They lose access to this shop and their keys stop working.','Remove person'))return
  if(showError(await ctx.act('parcels.remove_shop_person',{person:p.id},{confirm:true})))ctx.refresh()
}
function people(ctx,page){
  const roles=types(ctx)
  return shell(ctx,{title:'People',hint:page.name,actions:button('Add a person',()=>editPerson(ctx),'p','plus'),
    body:html`<div class="merchant-scroll"><div class="shop-columns"><div class="shop-stack">
      <section class="shop-card"><h2>Who can open your shop</h2>${page.people.map(p=>html`<div class="shop-lane">
        <div class="shop-person">${avatar(p.name)}<span><b>${p.name}</b><small>${ctx.roleName(p.grants[0]?.role)}</small></span></div>
        <p>${p.phone}</p><span>${p.last}</span>${p.id!==ctx.user.id?html`${button('Edit',()=>editPerson(ctx,p),'s')}${button('Remove',()=>removePerson(ctx,p),'s n')}`:badge('You')}</div>`)}</section>
      <section class="shop-card"><h2>What each person can do</h2><div style="overflow:auto" tabindex="0" role="region" aria-label="Shop permissions"><table><thead><tr><th>Permission</th>${roles.map(r=>html`<th>${r.name.split(', ').at(-1)}</th>`)}</tr></thead>
        <tbody>${Object.keys(labels).filter(k=>roles.some(r=>r.can.includes(k))).map(k=>html`<tr><td>${labels[k]}</td>${roles.map(r=>html`<td>${r.can.includes(k)&&page.can?.[k]!==false?'Yes':'No'}</td>`)}</tr>`)}</tbody></table></div></section>
    </div><aside class="shop-card shop-side"><h2>Recent changes</h2>${page.activity.length?page.activity.map(e=>html`<div class="shop-lane"><p>${e.says}<small>${timeAt(e.at)}</small></p></div>`):html`<p>Your next changes will appear here.</p>`}</aside></div></div>`})
}
function tracking(ctx,page){
  const editor=identityEditor(page)
  async function save(e){
    e.preventDefault()
    const form=e.currentTarget,d=new FormData(form)
    const switches=names=>Object.fromEntries(Object.keys(names).map(k=>[k,d.has(k)]))
    const input={name:d.get('name'),colour:d.get('colour'),address:d.get('address'),line:d.get('line'),
      phone:d.get('phone'),hours:d.get('hours'),return_days:Number(d.get('return_days')),
      show:switches(settingNames),messages:switches(messageNames),languages:d.has('sw')?['English','Swahili']:['English']}
    const submit=document.querySelector('button[form="page-settings"]')
    submit.disabled=true
    try{
      const result=await editor.save(ctx,'parcels.set_shop_page',input,form)
      if(showError(result)){notify('Tracking page saved.');ctx.refresh()}
    }catch(err){notify(err.message)}finally{submit.disabled=false}
  }
  return shell(ctx,{title:'Tracking page',hint:'What your customers see',actions:html`<a class="bt" href=${address(page)} target="_blank" rel="noopener noreferrer">Open it</a>
    <button form="page-settings" type="submit" class="bt p">Save</button>`,body:html`<div class="merchant-scroll">
    <form id="page-settings" @submit=${save}><div class="shop-columns"><div class="shop-stack">
      <section class="shop-card"><h2>Your shop</h2>
        ${editor.fields}
        <label class="field">Hours for calls<input name="hours" maxlength="100" .value=${page.hours??''}></label>
        <label class="field">Your address<input name="address" .value=${page.address??''} pattern="[a-z][a-z0-9\\-]{2,29}" required></label>
        <label class="field">A line under your name<input name="line" @input=${editor.change} maxlength="100" .value=${page.line??''}></label>
      </section><section class="shop-card"><h2>On the page</h2>${Object.entries(settingNames).map(([k,v])=>toggle(k,v,page.show[k]))}
      <label class="field">Days to request a return after delivery<input type="number" name="return_days" min="1" max="365" required .value=${page.return_days??7}></label>
      <p>Anyone who has the link can read the contents if this is on.</p></section>
    </div><div class="shop-stack"><section class="shop-card"><h2>Messages in your name</h2>
      ${Object.entries(messageNames).map(([k,v])=>toggle(k,v,page.messages[k]))}<p>The courier always sends the time when the parcel is on its way.</p></section>
      <section class="shop-card"><h2>Languages</h2><p>English</p>${toggle('sw','Swahili',page.languages.includes('Swahili'))}</section>
      <section class="shop-card"><h2>A tracking box for your own site</h2>
      <p>Paste this where you want the box. The answer opens on the courier’s own page.</p>
      <pre class="shop-code">${sample(page)}</pre>${button('Copy code',()=>copy(sample(page)))}</section>
    </div><aside class="shop-card shop-side"><h2>Preview</h2>${editor.preview}
      <p data-caption><span>${page.line}</span><output></output></p><div class="shop-hero"><b>Where is your parcel?</b></div>
      <a class="bt p" data-swatch href=${address(page)} style=${'background:'+page.colour}>Open your page</a></aside></div></form></div>`})
}
async function issueKey(ctx){
  const permissions=ctx.contracts.roles.shop_keys
  const answer=await dialog({title:'New shop key',body:html`<label class="field">Name<input name="name" required placeholder="My website"></label>
    <label class="field">Daily limit<input type="number" min="1" name="limit" value="2000" required></label>
    ${toggle('assistant','Assistant key · expires after 90 days',false)}
    <p>Assistant keys use POST /mcp. You review each proposed batch here before any orders are placed.</p>
    ${permissions.may_have.map(k=>toggle(k,labels[k],['parcels.orders.add','parcels.orders.see'].includes(k)))}
    <p>A shop key cannot change accounts, people or other keys. ${ctx.demo?'This key only exists in the demo.':''}</p>`,yes:'Make key',
    submit:data=>ctx.act('parcels.make_shop_key',{name:data.get('name'),assistant:data.has('assistant'),can:permissions.may_have.filter(k=>data.has(k)),a_day:Number(data.get('limit'))},{confirm:true})})
  if(answer?.ok){await secret(answer.result.secret);ctx.refresh()}
}
async function callbacks(ctx,page){
  const news=page.news.find(n=>n.on)??page.news[0],items=['made','picked_up','at_hub','between_hubs','on_run','failed','delivered','returning','returned','cancelled']
  const result=await dialog({title:'Hear about changes',yes:'Save changes',body:html`<p>Only the parcel number, state and time are sent. ${ctx.demo?'No requests leave this demo.':''}</p>
    <label class="field">Public HTTPS address<input type="url" name="url" .value=${news?.url??''} required></label>
    ${toggle('on','Send changes',news?.on??true)}${items.map(k=>toggle(k,k.replaceAll('_',' '),news?.events?.includes(k)??true))}`,
    submit:d=>ctx.act('parcels.set_shop_news',{url:d.get('url'),on:d.has('on'),events:items.filter(k=>d.has(k))})})
  if(result?.ok){if(result.result.secret)await secret(result.result.secret);ctx.refresh()}
}
async function connectSheet(ctx){
  const result=await dialog({title:'Connect an order sheet',yes:'Connect sheet',body:html`<p>Anyone with this CSV address can read the sheet. Use a separate sheet and avoid sharing private records publicly.</p>
    <p>Use the column headings from the order template. The courier checks each row every hour and skips order numbers it already has.</p>
    ${ctx.demo?html`<p>Use a made-up address. The demo does not fetch files from another site.</p>`:nothing}
    <label class="field">Public CSV address<input name="url" type="url" required placeholder="https://shop.example/orders.csv"></label>`,
    submit:d=>ctx.act('parcels.set_shop_sheet',{url:d.get('url')},{confirm:true})})
  if(result?.ok){notify('Sheet saved.');ctx.refresh()}
}
function connections(ctx,page){
  const samples={
    'Add orders':['parcels.add_order',{orders:[{their_number:'MW-2310',recipient:'Njeri Kamande',phone:'0712555803',address:'Ring Rd, apt 12',area:'Kilimani',weight_g:500,cash:290000}]}],
    'Track many':['parcels.find_many',{numbers:['MW-2214','TC-60488']}],
    'Price one':['parcels.price_order',{area:'Kilimani',cash:290000,weight_g:500}]
  }
  const tab=ctx.route.query.get('example')
  const selected=Object.hasOwn(samples,tab)?tab:'Add orders'
  const [action,input]=samples[selected]
  const code=JSON.stringify({action,dry_run:true,once:'mwezi-19-dec-1',input},null,2)
  async function key(k){
    const yes=await dialog({title:k.name,body:html`<p>${k.note}</p>${line('Daily limit',k.a_day)}${k.can.map(name=>line(labels[name],'Yes'))}
      <p>Turning it off stops further calls with this key.</p>`,yes:'Turn off key'})
    if(yes&&showError(await ctx.act('parcels.stop_shop_key',{key:k.id})))ctx.refresh()
  }
  async function preview(){
    const reply=await ctx.act(action,input,{dry_run:true})
    const summary=reply.ok?reply.result.preview:reply.say
    await dialog({title:'Example response',body:html`<p>No orders were placed. This preview uses your current permissions.</p><pre class="shop-code">${JSON.stringify(summary,null,2)}</pre>`})
  }
  async function review(req,yes){
    const result=await dialog({title:yes?'Place the ready orders?':'Decline these orders?',yes:yes?'Place orders':'Decline',
      body:html`<p>${req.name??'Browser assistant'} · ${req.quote.ready} ready · delivery charges ${req.quote.charge_shown} · collect ${req.quote.cash_shown}</p>
        <p>Check each order and the delivery charges. Rows with errors and duplicate orders will be skipped.</p>
        <details open><summary>Review order details</summary><pre class="shop-code">${JSON.stringify(req.input,null,2)}</pre></details>
        <details><summary>Prices and skipped rows</summary><pre class="shop-code">${JSON.stringify(req.quote,null,2)}</pre></details>`,
      submit:()=>ctx.act('parcels.answer_shop_request',{request:req.id,yes},{confirm:true,once:req.id+'-'+yes})})
    if(result?.ok){notify(yes?'Orders placed.':'Request declined.');ctx.refresh()}
  }
  return shell(ctx,{title:'Connect your shop',hint:'Send orders and follow them from your own site',actions:[button('Connect a sheet',()=>connectSheet(ctx)),button('Hear about changes',()=>callbacks(ctx,page)),button('New key',()=>issueKey(ctx),'p','plus')],
    body:html`<div class="merchant-scroll"><div class="shop-columns"><div class="shop-stack">
      ${(page.requests??[]).map(req=>html`<section class="shop-card"><h2>${req.name??'Browser assistant'} needs your approval</h2>
        <p>${req.quote.ready} ready to place · expires ${new Date(req.ends_at).toLocaleTimeString()}</p>
        <div class="shop-actions">${button('Review orders',()=>review(req,true),'p')}${button('Decline',()=>review(req,false))}</div></section>`)}
      <section class="shop-card"><h2>Connections</h2>${page.keys.map(k=>html`<div class="shop-lane">
        <div><b>${k.name}</b><small>${k.until?'Assistant · ends '+k.until.slice(0,10):k.note}</small></div><p>${k.last??'Not used yet'}</p>${k.orders??0} today
        ${Date.parse(ctx.now)-Date.parse(k.last_at??k.made_at??k.at)>=60*day?badge('Unused for 60 days · review','ho'):badge('On','ok')}${button('Open',()=>key(k),'s')}</div>`)}</section>
      <section class="shop-card"><div class="shop-actions">${Object.keys(samples).map(k=>button(k,()=>filters({example:k}),selected===k?'p':'n'))}</div>
        <pre class="shop-code">POST /api/act
Authorization: Bearer YOUR_SHOP_KEY

${code}</pre><div class="shop-actions">${button('Copy request',()=>copy(code))}${button('Preview request',preview)}</div></section>
    </div><aside class="shop-card shop-side"><h2>How requests work</h2>
      <p>Send the key from your server. Keep it out of customer pages. Start with a preview, then set <code>dry_run</code> to false to place orders.</p>
      <p>Keep the same <code>once</code> value when retrying the same request. Give each order a unique number.</p>
      ${page.news.map(n=>deliveries(ctx,n))}
      ${page.sheet?html`<p>Last sheet read · ${page.sheet.last_at??'Waiting'}</p><p>${page.sheet.last_result}</p>`:nothing}
      ${ctx.demo?html`<p>This example uses made-up data. It does not contact another site.</p>`:nothing}</aside></div></div>`})
}
export async function shopSettings(ctx){
  const reply=await ctx.act('parcels.shop_page')
  if(!reply.ok)return denied(ctx,'parcels.shop_page',reply.say)
  return ({'merchant/tracking-page':tracking,'merchant/people':people,'merchant/connect':connections})[ctx.route.key](ctx,reply.result)
}

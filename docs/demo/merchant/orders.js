import {html,nothing,button,jump,notify,badge,download,csv,line,metrics} from '../ui/view.js'
import {dialog,confirmAction} from '../ui/dialog.js'
import {shell,denied} from '../ui/shell.js'
import {grid} from '../ui/table.js'
import {filters,go} from '../router.js'
import {statusOf,stages} from '../tools/parcels/fields.js'
import {printLabels} from '../tools/parcels/labels.js'
import {cents,money,sum} from '../core/money.js'
import {answerCost,arrival} from '../rules/price.js'
import {timeAt} from '../core/clock.js'

const view=(main,sub)=>html`${main}<small>${sub}</small>`
const state=p=>badge(statusOf(p),({on_run:'mv',delivered:'ok',returning:'ho',failed:'no'})[p.status])
const details=p=>'/m/orders/'+p.id
const add=()=>jump(matchMedia('(max-width:600px)').matches?'/m/add/one':'/m/add','Add orders','bt p')
const trackURL=code=>new URL('#/t/'+encodeURIComponent(code),location.href).href
export async function copy(text){
  try{await navigator.clipboard.writeText(text);notify('Copied.')}
  catch{await dialog({title:'Select and copy',body:html`<textarea rows="6" readonly .value=${text} @focus=${e=>e.target.select()} autofocus></textarea>`})}
}
async function links(ctx,ids,open=false){
  const reply=await ctx.act('parcels.make_links',{parcels:ids})
  if(!reply.ok){notify(reply.say);return}
  if(open){go('/t/'+reply.result[0].link);return}
  await copy(reply.result.map(r=>(ids.length===1?'':r.parcel+'\t')+trackURL(r.link)).join('\n'))
}
async function tell(ctx,ids){
  const answer=await dialog({title:'Message '+ids.length+' customers',body:html`<p>${ctx.demo?'Messages stay on this computer.':'The courier will send these messages.'}</p>
    <label class="field">Message<textarea name="text" maxlength="480" required></textarea></label>`,yes:'Queue messages',
    submit:d=>ctx.act('parcels.message_customers',{parcels:ids,text:d.get('text')},{confirm:true,once:crypto.randomUUID()})})
  if(answer?.ok)notify(answer.result.queued+' messages queued.')
}
async function find(ctx){
  const answer=await dialog({title:'Find many orders',body:html`<label class="field">Paste up to 500 order numbers, parcel numbers or phones
    <textarea name="list" rows="8" required placeholder="MW-2214&#10;TC-60488&#10;0712 555 014"></textarea></label>`,yes:'Find orders',submit:data=>{
    const numbers=data.get('list').split(/[\r\n,;\t]+/).map(s=>s.trim()).filter(Boolean)
    if(!numbers.length||numbers.length>500)throw Error('Enter one to 500 numbers.')
    return numbers
  }})
  if(answer){
    const ref=crypto.randomUUID()
    sessionStorage.setItem('inhouse-find-'+ctx.user.id+ref,JSON.stringify(answer))
    filters({batch:ref,page:null,sort:null,picked:null,status:null,text:null})
  }
}
export async function merchantOrders(ctx){
  const q=ctx.route.query,ids=JSON.parse(sessionStorage.getItem('inhouse-find-'+ctx.user.id+q.get('batch'))??'null')
  const result=ids?await ctx.act('parcels.find_many',{numbers:ids}):await ctx.act('parcels.list_orders',q.has('text')?{text:q.get('text')}:{})
  if(!result.ok)return denied(ctx,'parcels.list_orders',result.say)
  const missing=ids?result.result.filter(r=>!r.matches.length).map(r=>r.number):[]
  const matches=ids?result.result.flatMap(r=>r.matches):result.result.rows
  const rows=matches.filter(r=>!q.get('status')||q.get('status')===r.status)
  const checked=new Set(q.get('picked')?.split(',').filter(id=>matches.some(p=>p.id===id))??[])
  const select=(ids,value)=>{
    for(const id of ids)value?checked.add(id):checked.delete(id)
    filters({picked:[...checked].join(',')})
  }
  const picked=[...checked],selected=matches.filter(p=>checked.has(p.id))
  function exportRows(){
    const take=picked.length?selected:rows
    download('shop-orders.csv',csv([['Order','Parcel','Customer','Phone','Area','Address','State','Cash','Charge'],...take.map(p=>[p.their_number,p.id,p.recipient,p.phone,p.area,p.address,statusOf(p),p.cash/100,p.price/100])]))
  }
  const columns=[
    {key:'their_number',label:'Your no.',render:p=>view(jump(details(p),html`<b>${p.their_number}</b>`),p.id)},
    {key:'recipient',label:'Customer',render:p=>view(p.recipient,p.phone)},
    {key:'area',label:'Area',priority:2,render:p=>view(p.area,p.address)},
    {key:'status',label:'Where it is',render:p=>view(state(p),p.info)},
    {key:'expected',label:'When',priority:3,render:p=>p.expected??p.time??p.day??'Awaiting pickup'},
    {key:'tries',label:'Tries',priority:3,render:p=>p.tries+' of 3'},
    {key:'cash',label:'To collect',numeric:true,render:p=>p.paid?'Paid':money(p.cash)},
    {key:'net',label:'You get',numeric:true,priority:2,value:p=>p.cash-p.price,render:p=>money(p.cash-p.price)},
    {key:'link',label:'',priority:3,sort:false,render:p=>button('Copy link',()=>links(ctx,[p.id]),'s n')}]
  return shell(ctx,{title:'Orders',hint:ctx.shopName,actions:[button('Export',exportRows),add()],
    body:html`<form class="fl" @submit=${e=>{e.preventDefault();filters({text:e.target.elements.search.value,batch:null,page:null,picked:null})}}>
      <input type="search" name="search" aria-label="Search orders" placeholder="Order, name or phone" .value=${q.get('text')??''}>
      ${button('Paste numbers',()=>find(ctx))}<label class="f">Status<select @change=${e=>filters({status:e.target.value,page:null})}>
      <option value="">All</option>${Object.entries(stages).map(([key,label])=>html`<option value=${key} ?selected=${q.get('status')===key}>${label}</option>`)}</select></label>
      ${q.size?jump('/m/orders','Clear','bt n'):nothing}<span class="sp"></span>
      <b>${ids?ids.length-missing.length:matches.length} found</b>${button(missing.length+' not found',()=>dialog({title:'Not found',body:html`<p>${missing.join(', ')}</p>${button('Copy list',()=>copy(missing.join('\n')))}`}),'s','',!missing.length)}
      <b>${picked.length} picked</b></form>
      ${picked.length?html`<div class="sb">${picked.length} orders<span>KES ${money(sum(selected,'cash'))} to collect</span><span class="sp"></span>
      ${button('Print labels',()=>printLabels(ctx,picked))}${button('Copy links',()=>links(ctx,picked))}${button('Message customers',()=>tell(ctx,picked))}
      ${button('Clear selection',()=>filters({picked:null}),'n')}</div>`:nothing}
      ${grid({columns,rows,select,caption:'Your orders',checked:picked,roomy:true,query:q,open:p=>go(details(p)),sort:!ids})}`})
}
const choices={decline_return:'Decline return',replied:'Replied to customer',try_again:'Try again',customer_picks:'Let the customer choose a time',counter:'Leave at the counter',fix_phone:'Correct the phone number',fix_address:'Correct the address',let_open:'Allow opening before payment',bring_back:'Bring it back'}
async function respond(ctx,orders,initial='try_again'){
  const cost=answer=>sum(orders,p=>answerCost({answer,tries_used:p.tries}).cost??0)
  const one=orders.length===1
  const returning=orders.some(p=>p.is_return)
  if(returning&&!orders.every(p=>p.is_return)){notify('Choose returns separately from delivery problems.');return}
  if(returning)initial='bring_back'
  const options=Object.entries(choices).filter(([key])=>returning?['bring_back','decline_return'].includes(key):
    !['decline_return','replied'].includes(key)&&(one||!key.startsWith('fix_')))
  const issues=Object.fromEntries(orders.filter(p=>p.issue_id).map(p=>[p.id,p.issue_id]))
  if(one&&orders[0].issue_kind==='asked'&&!returning)options.push(['replied','Write a reply'])
  if(one&&orders[0].status==='delivered'&&!returning){
    options.splice(0,options.length,['replied','Write a reply'])
    initial='replied'
  }
  const changed=e=>{
    const form=e.target.form
    for(const input of form.querySelectorAll('[data-answer]')){
      input.hidden=input.dataset.answer!==e.target.value
      for(const field of input.querySelectorAll('input,select,textarea'))field.disabled=input.hidden
    }
  }
  const reply=await dialog({title:one?orders[0].recipient+' · '+orders[0].their_number:'Answer for '+orders.length+' orders',yes:'Save answer',
    body:html`<p>${one?orders[0].address+', '+orders[0].area:'This choice applies to all picked orders.'}</p>
      <label class="field">What should the courier do?<select name="answer" @change=${changed}>
        ${options.map(([key,v])=>html`<option value=${key} ?selected=${key===initial}>${v} · ${cost(key)?'KES '+money(cost(key)):'Free'}</option>`)}
      </select></label>
      <label class="field" data-answer="replied" ?hidden=${initial!=='replied'}>Your reply<textarea name="text" required ?disabled=${initial!=='replied'}></textarea></label>
      <label class="field" data-answer="fix_phone" ?hidden=${initial!=='fix_phone'}>New phone<input name="phone" type="tel" ?disabled=${initial!=='fix_phone'} required></label>
      <label class="field" data-answer="fix_address" ?hidden=${initial!=='fix_address'}>New address<input name="address" ?disabled=${initial!=='fix_address'} required></label>
      <div data-answer="try_again" ?hidden=${initial!=='try_again'}><label class="field">Day<input name="day" type="date" .value=${arrival(ctx.now,1)} ?disabled=${initial!=='try_again'} required></label>
      <label class="field">Time<select name="slot" ?disabled=${initial!=='try_again'}><option value="am">9 am to noon</option><option value="noon">Noon to 3 pm</option><option value="pm">3 to 6 pm</option></select></label></div>`,
    submit:data=>data.get('answer')==='replied'?
      ctx.act('parcels.answer_customer',{parcel:orders[0].id,problem:orders[0].issue_id,text:data.get('text')},{once:crypto.randomUUID()}):
      ctx.act('parcels.answer_problem',{parcels:orders.map(p=>p.id),issues,...Object.fromEntries(data)},{once:crypto.randomUUID()})})
  if(reply?.ok){notify('Answer saved.');ctx.refresh()}
}
async function edit(ctx,p,amount=false){
  const fields=p.status==='on_run'?['phone','note']:['recipient','phone','address','note']
  const reply=await dialog({title:amount?'Change cash to collect':'Edit '+p.their_number,yes:amount&&p.status!=='new'?'Ask the courier':'Save',
    body:amount?html`<label class="field">Cash to collect in KES<input name="amount" inputmode="decimal" .value=${String(p.cash/100)} required></label>
      <label class="field">Why?<textarea name="why" required></textarea></label>`:html`${fields.map(k=>html`<label class="field">${k[0].toUpperCase()+k.slice(1)}<input name=${k} .value=${p[k]??''} ?required=${k!=='note'}></label>`)}`,
    submit:async data=>{
      const reply=amount?await ctx.act('parcels.change_cash',{parcel:p.id,amount:cents(data.get('amount')),why:data.get('why')},{confirm:true,seen_version:p.version}):
        await ctx.act('parcels.change_order',{parcel:p.id,changes:Object.fromEntries(data),seen_version:p.version})
      return reply.code==='waiting'?{waiting:true}:reply
    }})
  if(reply){notify(reply.waiting?'Waiting for the courier to approve this change.':'Saved.');ctx.refresh()}
}
export async function merchantOrder(ctx){
  const parcel=ctx.route.params.id
  const reply=await ctx.act('parcels.track',{parcel})
  if(!reply.ok)return denied(ctx,'parcels.track',reply.say)
  const {parcel:p,history}=reply.result
  const canEdit=!['delivered','cancelled','returning','returned'].includes(p.status)
  const cancel=async()=>{
    if(!await confirmAction('Take this order back out?',p.their_number+' will be cancelled before pickup.','Take it out'))return
    const reply=await ctx.act('parcels.change_order',{parcel,changes:{status:'cancelled'},seen_version:p.version})
    if(reply.ok)ctx.refresh()
    else notify(reply.say)
  }
  return shell(ctx,{title:p.their_number,hint:p.id,selected:'/m/orders',actions:[button('Print label',()=>printLabels(ctx,[p.id])),
    canEdit?button(p.status==='new'?'Take it out':'Bring it back',p.status==='new'?cancel:()=>respond(ctx,[p],'bring_back')):nothing,
    button('Copy tracking link',()=>links(ctx,[p.id]),'p')],body:html`<div class="merchant-scroll"><div class="shop-columns">
    <div class="shop-stack"><section class="shop-card">
      <h2>${state(p)} ${p.expected??p.time??p.day}</h2>${line('With',p.held_by)}${line('Tries',p.tries+' of 3')}
      ${p.issue?line(choices[p.issue.answer]??'Last decision',money(p.issue.cost??0)):nothing}
      ${p.receipt?line('Customer return',p.receipt.received_at?'Received by shop':p.receipt.answer==='yes'?'Approved, waiting for receipt':p.receipt.answer==='no'?'Declined':'Waiting for a decision'):nothing}
      <div class="shop-actions">${button('See her page',()=>links(ctx,[p.id],true))}${button('Message customer',()=>tell(ctx,[p.id]))}
      ${p.status==='failed'?button('Answer the rider',()=>respond(ctx,[p]),'p'):nothing}</div>
    </section><section class="shop-card"><h2>Everything that happened</h2>
      ${history.slice().reverse().map(r=>html`<div class="shop-lane"><div><b>${stages[r.status]}</b><small>${r.at.slice(0,10)}, ${timeAt(r.at)}</small></div>
        <p>${r.event??''}</p><span>${r.holder}</span></div>`)}
    </section></div>
    <div class="shop-stack shop-side"><section class="shop-card"><h2>${p.recipient}</h2><p>${p.phone}</p><p>${p.address}, ${p.area}</p><p>${p.note}</p>
      ${canEdit?button('Edit',()=>edit(ctx,p)):nothing}</section>
      <section class="shop-card"><h2>What’s inside</h2><p>${p.contents}</p>${line('Weight',p.weight_g/1000+' kg')}</section>
      <section class="shop-card"><h2>What you get</h2>${line('Cash to collect',money(p.cash))}${line('Delivery and fees','−'+money(p.price))}
      ${line('You get','KES '+money(p.cash-p.price))}
      <div class="shop-actions">${canEdit?button('Change cash',()=>edit(ctx,p,true)):nothing}${jump('/m/money','Statement','bt')}</div></section>
    </div></div></div>`})
}
function dueAt(ctx,value){
  if(!value)return 'Awaiting an answer'
  if(!/^\d{4}-\d\d-\d\dT/.test(value))return value
  return new Date(value).toLocaleString('en-GB',{timeZone:ctx.firm.zone??'Africa/Nairobi',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})
}
function issueRow(ctx,r){
  const order=r.order
  const initial=r.reason?.includes('phone')?'fix_phone':r.reason?.includes('Address')?'fix_address':r.suggestion==='Bring it back'?'bring_back':r.suggestion==='Yes, let her'?'let_open':'try_again'
  return html`<div class="shop-lane"><div>${view(jump(details(order),html`<b>${order.recipient}</b>`),order.their_number+', '+order.area)}</div>
    <p>${r.reason}<small>${dueAt(ctx,r.due)}</small></p><span>${money(order.cash)}</span>
    ${button(r.suggestion??'Answer',()=>respond(ctx,[order],initial),'s')}</div>`
}
export async function today(ctx){
  if(ctx.route.key==='merchant/first-day')return shell(ctx,{title:'Welcome, '+ctx.user.name.split(' ')[0],selected:'/m/today',hint:'3 things before your first pickup',
    actions:jump('/m/today','Skip to the pages','bt'),body:html`<div class="merchant-scroll"><div class="shop-columns"><section class="shop-stack shop-card">
      ${[['1. Where to send your money','/m/money','Set up payments'],['2. Type an order or paste a sheet','/m/add','Add orders'],['3. When should the rider come?','/m/pickups','Book a pickup']].map(([title,path,text])=>html`<div class="shop-lane"><p>${title}</p>${jump(path,text,'bt')}</div>`)}
    </section><aside class="shop-card shop-side"><h2>What it costs</h2>${line('First kilo in Nairobi','KES 280')}${line('Third try','100')}${line('Return','140')}${line('Cash fee','1%')}</aside></div></div>`})
  const [orders,issues,pickups,pay]=await Promise.all(['parcels.list_orders','parcels.list_problems','parcels.list_pickups','pay.explain'].map(name=>ctx.act(name)))
  if(!orders.ok)return denied(ctx,'parcels.list_orders',orders.say)
  const rows=orders.result.rows,waiting=issues.result??[],next=pickups.result?.find(p=>p.state==='planned')
  const count=state=>rows.filter(p=>p.status===state).length
  const ids=next?.items??[]
  return shell(ctx,{title:'Today',hint:ctx.shopName,selected:'/m/today',counts:{'/m/needs-you':waiting.length},actions:[jump('/m/orders','All orders','bt'),add()],
    body:html`<div class="merchant-scroll">${metrics([['To pick up',count('new')],['On the way',count('between_hubs')+count('on_run')],['Delivered',count('delivered')],['Needs you',waiting.length],['Coming back',count('returning')]])}
    <div class="shop-columns"><div class="shop-stack"><section class="shop-card"><h2>Open parcels</h2>
      ${['new','picked_up','at_hub','between_hubs','on_run','failed','returning'].filter(count).map(key=>html`<div class="shop-lane"><div>${jump('/m/orders?status='+key,stages[key])} · ${count(key)}</div>
        <div class="parcel-dots" aria-hidden="true">${rows.filter(r=>r.status===key).map(r=>html`<i data-state=${key} title=${r.their_number}></i>`)}</div></div>`)}
      </section><section class="shop-card"><h2>Needs you · ${waiting.length} orders</h2>
      ${waiting.length?waiting.map(r=>issueRow(ctx,r)):html`<p>You’ve answered everything.</p>`}<div class="shop-actions">${jump('/m/needs-you','See all answers','bt')}</div></section>
      <section class="shop-card"><h2>Most recent orders</h2>${[...rows].reverse().slice(0,5).map(p=>html`<div class="shop-lane">${jump(details(p),p.their_number)}<p>${p.recipient}</p>${state(p)}</div>`)}</section>
    </div><div class="shop-stack shop-side">${pickups.ok?html`<section class="shop-card"><h2>Next pickup</h2>
      ${next?html`<p>${next.day} · ${next.address}</p><div class="shop-hero"><b>${next.parcels} parcels</b>${next.rider??'Waiting for a rider'}</div>
      ${button('Print labels',()=>printLabels(ctx,ids),'','',!ids.length)} ${jump('/m/pickups/'+next.id,'Hand over','bt p')}`:jump('/m/pickups','Book a pickup','bt')}</section>`:nothing}
      ${pay.ok?html`<section class="shop-card"><h2>What you get this week</h2><div class="shop-hero"><b>KES ${money(pay.result.you_get)}</b>${pay.result.next}</div>${jump('/m/money','See the sum','bt')}</section>`:nothing}
      <section class="shop-card"><h2>What a customer sees</h2>${rows.length?button('See her page',()=>links(ctx,[rows.find(r=>r.id==='TC-60481')?.id??rows[0].id],true)):jump('/t','Open tracking','bt')}</section>
      ${ctx.demo?button('Back to the courier',()=>ctx.as(ctx.directory.find(p=>p.id==='farah'))):nothing}
    </div></div></div>`})
}
export async function needsYou(ctx){
  const q=ctx.route.query,tab=q.get('state')??'waiting'
  const result=await ctx.act('parcels.list_problems',{state:tab})
  if(!result.ok)return denied(ctx,'parcels.list_problems',result.say)
  const rows=result.result,selected=q.get('picked')?.split(',')??[]
  const picked=rows.filter(r=>selected.includes(r.id))
  const change=(ids,on)=>filters({picked:(on?[...new Set(selected.concat(ids))]:selected.filter(id=>!ids.includes(id))).join(',')})
  const phone=ctx.route.key==='merchant/phone-answer'
  const current=ctx.route.seeing?rows[0]:rows.find(r=>r.parcel===ctx.route.params.id||r.id===ctx.route.params.id)
  const columns=[{key:'recipient',label:'Customer',render:r=>view(r.order.recipient,r.order.their_number),value:r=>r.order.recipient},
    {key:'area',label:'Area',priority:3,value:r=>r.order.area},{key:'reason',label:'What the rider found'},
    {key:'tries',label:'Tries',priority:2,value:r=>r.order.tries},{key:'cash',label:'To collect',numeric:true,value:r=>r.order.cash,render:r=>money(r.order.cash)},
    {key:'due',label:'Answer by',priority:2,render:r=>dueAt(ctx,r.due)},{key:'answer',label:'Answer',render:r=>r.answer?html`${choices[r.answer]??r.answer}<small>${r.cost?money(r.cost):'Free'}</small>`:button('Answer',()=>respond(ctx,[r.order]),'s')}]
  return shell(ctx,{title:'Needs you',selected:'/m/needs-you',hint:rows.length+' parcels, KES '+money(sum(rows,r=>r.order.cash))+' to collect',
    actions:[button('Export',()=>download('answers.csv',csv([['Order','Reason','Answer'],...rows.map(r=>[r.order.their_number,r.reason,r.answer])]))),
      picked.length?button('Answer for '+picked.length,()=>respond(ctx,picked.map(r=>r.order)),'p'):nothing],
    body:phone?html`<div class="merchant-scroll"><section class="shop-card">${current?html`${issueRow(ctx,current)}${line('Tries',current.order.tries)}
      ${line('Address',current.order.address)}${button('Choose an answer',()=>respond(ctx,[current.order]),'p')}`:'No answer needed.'} ${jump('/m/needs-you','All orders','bt')}</section></div>`:
    html`<div class="fl">${Object.entries({waiting:'Waiting',answered:'You answered, still out',coming_back:'Coming back'}).map(([id,v])=>button(v,()=>filters({state:id,picked:null,page:null}),tab===id?'p':'n'))}</div>
      ${grid({rows,columns,caption:'Orders needing an answer',query:q,checked:selected,select:tab==='waiting'?change:null,roomy:true,open:r=>tab==='waiting'?respond(ctx,[r.order]):go(details(r.order))})}`})
}

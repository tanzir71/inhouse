import {html,nothing,button,jump,notify,badge,download,csv,line,metrics} from '../ui/view.js'
import {dialog} from '../ui/dialog.js'
import {shell,denied} from '../ui/shell.js'
import {grid} from '../ui/table.js'
import {filters,go} from '../router.js'
import {printLabels} from '../tools/parcels/labels.js'
import {money,sum} from '../core/money.js'
import {arrival} from '../rules/price.js'

const slots={am:'9 am to noon',noon:'Noon to 3 pm',pm:'3 to 6:30 pm'}
const dayName=day=>new Date(day).toLocaleDateString('en-GB',{weekday:'short',day:'numeric',timeZone:'UTC'})
async function book(ctx,day,slot='am',current){
  const reply=await dialog({title:current?'Change pickup':'Book a pickup',yes:'Save pickup',
    body:html`<label class="field">Day<input type="date" name="day" min=${ctx.now.slice(0,10)} .value=${day} ?readonly=${!!current} required></label>
    <label class="field">Time<select name="slot">${Object.entries(slots).map(([k,v])=>html`<option value=${k} ?selected=${k===slot} ?disabled=${!!current&&k!==slot}>${v}</option>`)}</select></label>
    <label class="field">Pickup address<input name="address" required .value=${current?.address??'Moi Avenue, 2nd floor'}></label>
    <label class="field">How many parcels?<input name="parcels" type="number" min="0" max="500" .value=${String(current?.parcels??1)} required></label>
    ${current?html`<label><input type="checkbox" name="cancel"> Cancel this pickup</label>`:nothing}`,
    submit:d=>ctx.act('parcels.ask_pickup',{...Object.fromEntries(d),parcels:Number(d.get('parcels')),cancel:d.has('cancel')},{once:crypto.randomUUID()})})
  if(reply?.ok){notify('Pickup saved.');ctx.refresh()}
}
export async function pickups(ctx){
  const [req,orders]=await Promise.all([ctx.act('parcels.list_pickups'),ctx.act('parcels.list_orders')])
  if(!req.ok||!orders.ok)return denied(ctx,'parcels.list_pickups',req.say??orders.say)
  const all=req.result,q=ctx.route.query,phone=ctx.route.key.endsWith('hand-over')
  const currentId=phone&&!ctx.route.seeing?ctx.route.params.id:q.get('pickup')
  const selected=currentId?all.find(p=>p.id===currentId):all.find(p=>p.state==='planned')
  const rows=(selected?.items??[]).map(id=>orders.result.rows.find(p=>p.id===id)).filter(Boolean)
  const days=Array.from({length:7},(_,i)=>arrival(ctx.now,i))
  const scanned=selected?.scans??[],unseen=rows.filter(p=>!scanned.includes(p.id))
  const selectDay=(day,slot,match)=>{
    if(!match)book(ctx,day,slot)
    else if(selected?.id===match.id&&match.state==='planned')book(ctx,day,slot,match)
    else filters({pickup:match.id})
  }
  function list(){
    download('hand-over.csv',csv([['Parcel','Order','Customer','Area','Weight in grams','Collect','Scanned'],...rows.map(p=>[p.id,p.their_number,p.recipient,p.area,p.weight_g,p.cash/100,scanned.includes(p.id)?'Yes':'No'])]))
  }
  async function send(e){
    e.preventDefault()
    const data=new FormData(e.currentTarget)
    const reply=await ctx.act('parcels.hand_over',{pickup:selected.id,count:Number(data.get('count')),left_behind:data.getAll('left')},{once:crypto.randomUUID(),seen_version:selected.version})
    if(!reply.ok){notify(reply.say);return}
    notify(reply.result.done?'Hand-over sealed.':'The count and the scans don’t agree yet. This hand-over is still open.')
    if(reply.result.done&&phone)go('/m/pickups')
    else ctx.refresh()
  }
  const columns=[
    {key:'their_number',label:'Order',render:p=>jump('/m/orders/'+p.id,p.their_number)},{key:'recipient',label:'Customer'},
    {key:'area',label:'Area',priority:2},{key:'kg',label:'Kg',priority:2,numeric:true,value:p=>p.weight_g/1000},
    {key:'cash',label:'To collect',numeric:true,render:p=>money(p.cash)},{key:'label',label:'Label',priority:3,render:p=>p.label??'Not printed'},
    {key:'scanned',label:'Rider',render:p=>scanned.includes(p.id)?badge('Scanned','ok'):badge(selected.left_behind?.includes(p.id)?'Left behind':'Waiting','ho')}]
  const handover=selected?html`<section class="shop-card"><h2>${selected.rider??'Pickup rider'} · ${scanned.length} scanned</h2>
    <p>${selected.address}, ${selected.day} · ${slots[selected.slot]}</p>
    ${selected.state==='planned'?html`<form @submit=${send}>
      <label class="field">How many did you hand over?<input name="count" type="number" min="0" required .value=${String(selected.count??rows.length)}></label>
      ${unseen.length?html`<h3>Waiting for a scan</h3><p>Ask the rider to scan these, or tick the ones left behind. There is no charge for those.</p>
        ${unseen.map(p=>html`<label class="shop-toggle"><input type="checkbox" name="left" value=${p.id} @change=${e=>{
          const form=e.target.form
          form.elements.count.value=String(rows.length-new FormData(form).getAll('left').length)
        }} ?checked=${selected.left_behind?.includes(p.id)}>${p.their_number} · ${p.recipient}</label>`)}`:nothing}
      <button class="bt p" type="submit">Confirm hand-over</button>
      ${button('Refresh scans',ctx.refresh)}${ctx.demo?jump('/parcels/pickups?row='+selected.id+'&as=courier','See rider scans as the courier','bt n'):nothing}
    </form>`:badge(selected.state,'ok')}</section>`:nothing
  return shell(ctx,{title:phone?'Hand over':'Pickups',selected:'/m/pickups',hint:selected?.address,actions:phone?jump('/m/pickups','Back to pickups','bt'):button('Book a pickup',()=>book(ctx,days[1]),'p'),
    body:html`<div class="merchant-scroll"><div class="shop-stack" style="padding:16px">
      ${phone?handover:html`<div style="overflow:auto"><div class="shop-schedule"><span>Pickup window</span>${days.map(day=>html`<span>${dayName(day)}</span>`)}
      ${Object.entries(slots).map(([slot,label])=>html`<span>${label}</span>${days.map(day=>{
        const match=all.find(p=>p.day===day&&p.slot===slot&&p.state!=='cancelled')
        return html`<button class=${match&&match.id===selected?.id?'on':''} @click=${()=>selectDay(day,slot,match)}>${match?match.parcels+' parcels':'Free'}<small>${match?.state}</small></button>`
      })}`)}</div></div>`}
      <div class="shop-actions"><b>${rows.length} parcels</b><span>KES ${money(sum(rows,'cash'))} to collect, ${sum(rows,'weight_g')/1000} kg</span><span class="sp"></span>
      ${button('Print labels',()=>printLabels(ctx,rows.map(p=>p.id)),'','',!rows.length)}${button('Hand-over list',list,'','',!rows.length)}</div>
      <div class="shop-columns" style="padding:0"><div class="shop-stack">${grid({columns,rows,caption:'Parcels to hand over',query:q,open:r=>go('/m/orders/'+r.id)})}</div>
        ${!phone&&selected?html`<aside class="shop-side">${handover}</aside>`:nothing}</div>
      <section class="shop-card"><h2>Pickup history</h2>${all.map(p=>html`<div class="shop-lane"><b>${p.day}</b><p>${p.rider} · ${p.parcels} parcels</p>${badge(p.state)}
      ${jump('/m/pickups?pickup='+p.id,'Open','bt s')}</div>`)}</section>
    </div></div>`})
}
async function request(ctx,kind,row){
  const line=kind==='about_line',account=kind==='new_account'
  const result=await dialog({title:line?'Ask about '+row.their_number:account?'Change where you get paid':'Ask about a different plan',
    body:line?html`<p>Only this line is in question. The rest of your statement continues.</p><label class="field">What looks wrong?<textarea name="text" required></textarea></label>`:
    account?html`<p>The courier will call the number already on file before changing where your money goes. ${ctx.demo?'Use made-up details.':''}</p>
      <label class="field">Bank or payment service<input name="service" required></label><label class="field">Account or mobile number<input name="number" required autocomplete="off"></label>`:
    html`<label class="field">Plan<select name="plan"><option value="small_shop">Small shop</option><option value="large_shop">Large shop</option></select></label>`,yes:line?'Send question':'Send request',
    submit:d=>ctx.act('pay.ask_'+kind,line?{line:row.id,text:d.get('text')}:account?{account:Object.fromEntries(d)}:{plan:d.get('plan')},{confirm:true,once:crypto.randomUUID()})})
  if(result?.ok){notify(account?'Waiting for the courier’s call.':'Sent to the accounts team.');ctx.refresh()}
}
export async function moneyPage(ctx){
  const response=await ctx.act('pay.explain')
  if(!response.ok)return denied(ctx,'pay.explain',response.say)
  const s=response.result
  const columns=[
    {key:'their_number',label:'Order',render:r=>html`<b>${r.their_number}</b><small>${r.id}</small>`},
    {key:'recipient',label:'Customer',priority:2},{key:'status',label:'Status',priority:2,render:r=>html`${r.status}${r.third?html`<small>Third attempt · ${money(r.third)}</small>`:nothing}`},
    ...[['collected','Collected'],['fee','Fees'],['net','You get']].map(([key,label])=>({key,label,numeric:true,render:r=>money(r[key],true)})),
    {key:'ask',label:'',sort:false,render:r=>s.questions.some(q=>q.line===r.id&&q.state==='open')?badge('With accounts','ho'):button('Ask',()=>request(ctx,'about_line',r),'s')}]
  function statement(){
    download('statement.csv',csv([['Period',s.week],['Collected',s.collected/100],['Delivery and weight',s.delivery_and_weight/100],['Cash fee',s.cash_fee/100],
      ['Returns and extras',s.returns_and_extras/100],['You get',s.you_get/100],[],['Recent order','Parcel','Collected','Fees','You get','Third attempt included','Question open'],...s.lines.map(r=>[r.their_number,r.id,r.collected/100,r.fee/100,r.net/100,(r.third??0)/100,r.questioned?'Yes':'No'])]))
  }
  return shell(ctx,{title:'Money',hint:s.week,actions:[button('Ask about a plan',()=>request(ctx,'plan')),button('Download statement',statement,'p')],
    body:html`<div class="merchant-scroll">${metrics([['Collected',money(s.collected)],['Taken off',money(s.taken_off)],['You get','KES '+money(s.you_get)]])}
    <div class="shop-columns"><div class="shop-stack"><h2 class="shop-title">Recent parcels</h2>${grid({columns,rows:s.lines,query:ctx.route.query,caption:'Recent statement lines',roomy:true})}</div>
    <aside class="shop-stack shop-side">
    ${s.questions.some(r=>r.text||r.plan)?html`<section class="shop-card"><h2>Questions for accounts</h2>
      ${s.questions.filter(r=>r.text||r.plan).map(r=>html`<div class="shop-lane"><div><b>${r.line??'Plan'}</b><p>${r.text??r.plan}</p>
        ${r.answer?html`<strong>Accounts</strong><p>${r.answer}</p>`:badge('Waiting for an answer','ho')}</div></div>`)}
    </section>`:nothing}
    <section class="shop-card"><h2>How it adds up</h2>
    <div class="shop-bars" aria-hidden="true">${[s.you_get,s.delivery_and_weight,s.cash_fee,s.returns_and_extras].map(n=>html`<span style=${'flex:'+Math.max(n,0)}></span>`)}</div>
    ${line('Collected',money(s.collected))}${line('Delivery and weight','−'+money(s.delivery_and_weight))}
    ${line('Cash fee','−'+money(s.cash_fee))}${line('Returns and extras','−'+money(s.returns_and_extras))}
    <details><summary>Show the extras</summary>${line(s.returns+' returns',money(s.returns*s.return_fee))}
      ${line(s.third_tries+' third tries',money(s.third_tries*s.third_try_fee))}${line(s.hand_carried+' hand carried',money(s.hand_carried*s.hand_carried_fee))}</details>
    ${s.held?line('On hold',money(s.held)):nothing}
    ${line('You get',html`<b>${ctx.firm.currency} ${money(s.you_get)}</b>`)}
    ${s.questioned?html`${line('Awaiting an answer',money(s.questioned))}${line('Available for payout',money(s.you_get-s.questioned))}`:nothing}</section>
    <section class="shop-card"><h2>Next payment</h2><p>${s.next}</p><p>${s.account??'Choose an account'}</p>
      ${s.questions.some(r=>r.state==='call_existing_number')?badge('Waiting for a call','ho'):button('Change account',()=>request(ctx,'new_account'))}</section></aside></div></div>`})
}

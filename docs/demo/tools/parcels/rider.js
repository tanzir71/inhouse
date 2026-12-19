import {html,button,nothing,iconButton,notify,line,jump,glyph} from '../../ui/view.js'
import {exampleLocation} from '../../ui/location.js'
import {dialog} from '../../ui/dialog.js'
import {go} from '../../router.js'
import {money} from '../../core/money.js'
import {totals} from './dispatch.js'
import {countInput,noteFields} from './cash.js'
import {savePage,cachedPage,forgetPage,enqueue,drain,waiting} from '../../core/outbox.js'
const choices={nobody_home:'Nobody home',asked_later:'Asked for another day',wrong_address:'Wrong address or phone',refused:'Won’t take it',no_money:'Doesn’t have the money',closed:'Gate or road closed'}

function position(ctx,p){
  if(ctx.demo)return {lat:p.lat+.0001,lng:p.lng,accuracy_m:12}
  return new Promise((resolve,reject)=>{
    if(!navigator.geolocation){reject(Error('This phone cannot read the stop location.'));return}
    navigator.geolocation.getCurrentPosition(({coords:c})=>resolve({lat:c.latitude,lng:c.longitude,accuracy_m:c.accuracy}),
      ()=>reject(Error('Allow this page to read your location at this stop.')),{enableHighAccuracy:true,timeout:12000,maximumAge:0})
  })
}
function phone(title,back,body,footer){
  return html`<div class="phone-stage"><main class="ph rider" data-tool="parcels"><div class="hd">
    ${back?iconButton('left','Back',()=>go(back)):nothing}<h1>${title}</h1></div>
    <div class="bd">${body}</div>${footer}</main></div>`
}
export async function riderPage(ctx){
  const token=ctx.route.params.token
  const key='run:'+token,base='/r/'+encodeURIComponent(token)
  let run=await cachedPage(key)
  const online=navigator.onLine
  if(online){
    const flush=await drain(ctx,key)
    if(flush.say)notify(flush.say)
  }
  if(online||!run){
    let reply
    try{reply=await ctx.act('parcels.list_runs')}catch{}
    if(reply?.ok){
      run=reply.result.runs[0]
      await savePage(key,run)
    }else if(reply?.code==='not_found'||reply?.code==='not_allowed'){
      await forgetPage(key)
      return phone('This link has ended',null,html`<p>Ask your hub for another link.</p>`)
    }
  }
  if(!run)return phone('No connection',null,html`<p>Open your run once with a connection to save it on this phone.</p>`)
  const jobs=await waiting(key)
  for(const job of jobs){
    if(job.name!=='parcels.record_try')continue
    const parcel=run.stops.find(p=>p.id===job.input.parcel)
    if(parcel)Object.assign(parcel,{status:job.input.result,paid_by:job.input.paid_by,tried_run:run.id})
  }
  const count=jobs.length
  const status=html`<div class="sync"><span>${ctx.demo?'Made-up data · ':''}${count} waiting ${online?'':'· Offline'}</span>${button('Send now',async()=>{
    const reply=await drain(ctx,key)
    notify(reply.say??(reply.ok?'Sent.':'Still saved on this phone.'))
    ctx.refresh()
  },'n s','sync')}</div>`
  const next=run.stops.find(p=>p.tried_run!==run.id&&p.status==='on_run')
  const paths=ctx.route.key
  const p=paths.endsWith('could-not-deliver')?run.stops.find(p=>p.id===ctx.route.params.id)??next:next
  async function record(result,details){
    if(!p)return
    const place=await position(ctx,p)
    await enqueue(key,'parcels.record_try',{parcel:p.id,at:ctx.demo?ctx.now:new Date().toISOString(),place,result,...details},p.version)
    const reply=await drain(ctx,key)
    if(reply.say)notify(reply.say)
    else if(reply.offline)notify('Saved on this phone.')
    if(location.hash==='#'+base)await ctx.refresh()
    else go(base)
  }
  if(paths.endsWith('add-to-home'))return phone('Keep your run on this phone',null,html`${status}<h2>Open your run without a signal</h2>
    <p>Save this link on your own phone. Anyone who opens it can see your stops.</p>
    <h3>Android</h3><p>Open the browser menu. Choose Add to Home screen, then Install or Create shortcut.</p>
    <h3>iPhone</h3><p>In Safari, tap Share, then Add to Home Screen. Tap Add.</p>
    <p>Open the saved page once while connected at the hub. Check that your stops are there before you set out.</p>`,jump(base,'Continue in the browser','cta'))
  if(paths.endsWith('hand-in-cash')||(!next&&run.state!=='planned')){
    const {cash_due,mobile,came_back}=totals(run.stops)
    const delivered=run.stops.filter(s=>s.status==='delivered').length
    const submit=async e=>{
      e.preventDefault()
      await enqueue(key,'parcels.count_cash',countInput(run.id,e.currentTarget))
      const reply=await drain(ctx,key)
      if(reply.say)notify(reply.say)
      else {await savePage(key+':counted',true);await ctx.refresh()}
    }
    const hand=await cachedPage(key+':counted')
    return phone('Hand in cash',base,html`${status}<p>${run.id} · ${delivered} of ${run.stops.length} delivered.</p>
      <h2>Cash to hand in · ${ctx.firm.currency} ${money(cash_due)}</h2>
      ${line('Cash',money(cash_due))}${line('Mobile money and card',money(mobile))}${line('Coming back',money(came_back))}
      ${hand?html`<p>Your count is saved. The hub counts separately.</p>`:html`<form id="hand-in" @submit=${submit}>${noteFields(cash_due,ctx.route.seeing)}</form>`}`,
      hand?(ctx.demo?jump('/parcels/cash/runs/'+run.id,'Open hub count','cta'):nothing):html`<button class="cta" form="hand-in">Hand to the hub</button>`)
  }
  if(!p)return phone(run.id,null,html`${status}<p>The hub has not sent this run.</p>`)
  if(paths.endsWith('could-not-deliver')){
    async function save(event){
      event.preventDefault()
      const form=event.currentTarget,data=new FormData(form)
      const photo=data.get('photo')
      const details={reason:data.get('reason'),next:data.get('next')}
      try{
        if(photo?.size){
          if(photo.size>10*1024*1024)throw Error('Use a photo under 10 MB.')
          const id=crypto.randomUUID()
          await savePage('photo:'+id,photo)
          details.photo=id
        }
        await record('failed',details)
      }catch(e){notify(e.message)}
    }
    return phone('Couldn’t deliver',base,html`${status}<b>${p.id}, ${p.address}</b>
      <form id="failed" @submit=${save}>
        <fieldset><legend>Why?</legend>${Object.entries(choices).map(([key,desc])=>html`<label><input type="radio" name="reason" value=${key} required> ${desc}</label>`)}</fieldset>
        <label class="field">Photo of the gate<input type="file" accept="image/*" capture="environment" name="photo"></label>
        <label class="field">Try again<select name="next"><option value="tonight">Tonight</option><option value="tomorrow">Tomorrow</option><option value="customer_picks">They choose</option></select></label>
        <small>We read your place once when you save.</small>
      </form>`,html`<button class="cta" form="failed">Save, go to the next stop</button>`)
  }
  const deliver=async()=>{
    const paid=await dialog({title:'Delivered '+p.id+'?',body:html`<p>${p.recipient} · ${ctx.firm.currency} ${money(p.paid?0:p.cash)}</p>
      ${p.cash&&!p.paid?html`<label class="field">Paid by<select name="paid_by"><option value="cash">Cash</option><option value="mobile">Mobile money</option><option value="card">Card</option></select></label>`:'Already paid.'}
      <p>We read your place once when you save.</p>`,yes:'Record delivery',submit:data=>data.get('paid_by')??'prepaid'})
    if(paid)try{await record('delivered',{paid_by:paid,amount:p.paid?0:p.cash})}catch(e){notify(e.message)}
  }
  return phone('Stop '+(run.stops.indexOf(p)+1)+' of '+run.stops.length+' · '+run.id,null,html`${status}
    ${exampleLocation(ctx)}<h2>${p.address}</h2><p>${p.detail||p.area} ${p.landmark}</p>
    <div class="stop-tools">${ctx.demo?button('Call '+p.recipient.split(' ')[0],()=>notify('Made-up phone number. No call placed.'),'','phone'):
      html`<a class="bt" href=${'tel:'+p.phone}>Call ${p.recipient.split(' ')[0]}</a>`}
      ${button('Directions',()=>dialog({title:'Directions',body:html`<p>${p.address}, ${p.area}</p><p>${p.detail} ${p.landmark} ${p.note}</p>`,yes:'Close'}),'','route')}</div>
    <div class="collect"><span>${p.paid?'Paid in advance':'Collect'}</span><strong>${ctx.firm.currency} ${money(p.paid?0:p.cash)}</strong></div>
    ${line('Parcel',p.id)}${line('From',p.merchant_name)}${line('Inside',p.contents+', '+p.weight_g/1000+' kg')}
    ${p.instructions?line('If out',p.instructions.replaceAll('_',' ')):nothing}${p.answer?line('Shop answer',p.answer.replaceAll('_',' ')):nothing}${p.time?line('Asked for',p.time):nothing}${p.note?line('Note',p.note):nothing}
    ${jump(base+'/install','Add to Home Screen','bt n')}`,html`
    <a class="cta secondary-action" href=${'#'+base+'/stops/'+p.id+'/failed'}>Couldn’t deliver</a>
    <button class="cta" @click=${deliver}>Delivered and paid</button>`)
}

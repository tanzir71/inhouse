import {html,nothing,button,notify,jump,line} from '../ui/view.js'
import {dialog} from '../ui/dialog.js'
import {go} from '../router.js'
import {money} from '../core/money.js'
import {typedNumber} from '../rules/track.js'
import {day,after} from '../core/clock.js'

const demoNumbers=['TC-60481','TC-60488','TC-60461','TC-60473','TC-60499']
const slots={am:'9 am to noon',noon:'Noon to 3 pm',pm:'3 to 6 pm',evening:'6 to 9 pm'}
function contrast(hex){
  if(!/^#[a-f\d]{6}$/i.test(hex))return '#1d4f91'
  const rgb=hex.slice(1).match(/../g).map(x=>parseInt(x,16))
  const light=c=>c/255<=.04045?c/3294.6:((c/255+.055)/1.055)**2.4
  while(rgb.reduce((n,c,i)=>n+light(c)*[.2126,.7152,.0722][i],0)>.1833)rgb.forEach((v,i)=>rgb[i]=Math.floor(v*.94))
  return 'rgb('+rgb.join(',')+')'
}
const shopQuery=ctx=>ctx.shop?.address?'?shop='+encodeURIComponent(ctx.shop.address):''
function page(ctx,body){
  const home='/t'+shopQuery(ctx)
  const identity=ctx.shop??ctx.firm.courier??ctx.firm
  const name=identity.name
  return html`<div class="track-site" data-tool="parcels" style=${'--deep:'+contrast(identity.colour)}>
    <header><a href=${'#'+home}>${identity.logo?html`<img src=${identity.logo} alt="" width="32" height="32" style="object-fit:contain">`:html`<b class="track-logo">${name[0]}</b>`} ${name}</a><span class="desktop-track">${jump(home,'Track')}</span><span class="sp"></span>
    <span>${ctx.demo?'Made-up data':'English'}</span></header>
    <main>${ctx.shop?.line?html`<p>${ctx.shop.line}</p>`:nothing}${body}</main>
    ${identity.phone?html`<p>${name} · ${ctx.demo?identity.phone:html`<a href=${'tel:'+identity.phone}>${identity.phone}</a>`} ${identity.hours??''}</p>`:nothing}
    <footer>We never ask for a PIN or a card number in a message. ${jump(home,'Track another')}</footer></div>`
}
function search(ctx,initial=''){
  async function submit(e){
    e.preventDefault()
    const input=new FormData(e.currentTarget).get('numbers').trim()
    const numbers=input.split(/[\n,;]+/).map(v=>v.trim()).filter(Boolean)
    if(numbers.length>50||!numbers.length){notify('Enter between one and 50 numbers.');return}
    const shopOrder=e.submitter?.value==='reference'||numbers.some(v=>typedNumber({typed:v}).problem==='shop_number')
    if(shopOrder){
      const shop=await dialog({title:'Which shop?',body:html`<p>Use the name on your order confirmation. For several references, enter orders from one shop.</p>
        <label class="field">Shop name<input name="shop" .value=${ctx.shop?.name??''} required autofocus></label>`,yes:'Find orders',
        submit:data=>data.get('shop').trim()||false})
      if(shop)go('/t?n='+encodeURIComponent(numbers.join(','))+'&seller='+encodeURIComponent(shop)+shopQuery(ctx).replace('?','&'))
      return
    }
    if(numbers.some(v=>typedNumber({typed:v}).problem)){notify('Use the five digits on your parcel label.');return}
    if(numbers.length>1){go('/t?n='+encodeURIComponent(numbers.join(','))+shopQuery(ctx).replace('?','&'));return}
    const {number,problem}=typedNumber({typed:input})
    if(problem){notify(problem==='shop_number'?'That looks like a shop order number. Check the shop’s message for your parcel number.':'Use the five digits on your parcel label.');return}
    go('/t/'+encodeURIComponent(number)+shopQuery(ctx))
  }
  return html`<form class="track-search" @submit=${submit}><label class="field">Type the number from your message or your label.
    <textarea name="numbers" aria-label="Parcel numbers" placeholder="TC-60481" rows="2" .value=${initial} required></textarea></label>
    <button type="submit" class="bt p">Track</button><button type="submit" value="reference" class="bt n s">Use a shop order number</button><p>Paste up to 50 numbers, one per line.</p></form>`
}
async function codeFor(ctx,parcel,shop){
  const contact=shop?{shop,reference:parcel}:{parcel:typedNumber({typed:parcel}).number??parcel}
  const sent=await ctx.act('parcels.send_track_code',contact)
  if(!sent.ok){notify(sent.say);return}
  const result=await dialog({title:'Is it yours?',body:html`<p>${sent.result.say}</p>
    ${ctx.demo?html`<p>Demo code · ${sent.result.example}. No real message was sent.</p>`:nothing}
    <label class="field">Code<input required name="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autofocus></label>
    <small>Five wrong codes and this parcel waits an hour.</small>`,yes:'Show it all',submit:async data=>{
      const answer=await ctx.act('parcels.open_with_code',{...contact,code:data.get('code')})
      if(!answer.ok)return answer
      if(!answer.result.opened)throw Error(answer.result.say)
      return answer.result.link
    }})
  if(result)go('/t/'+result)
}
async function lookupNumbers(ctx,numbers){
  const shop=ctx.route.query.get('seller')
  if(!shop&&numbers.length===1&&ctx.route.key!=='track/error-not-found'){
    const typed=typedNumber({typed:numbers[0]})
    if(typed.problem)return page(ctx,html`<h1>Check the number</h1><p>${typed.problem==='shop_number'?'That looks like a shop order number. Look for a parcel number in the shop’s message.':'Use five digits, with or without TC.'}</p>${search(ctx,numbers[0])}`)
    numbers=[typed.number]
  }
  const response=await ctx.act('parcels.track_number',{numbers,...shop?{shop}:{}})
  if(!response.ok)return page(ctx,html`<h1>${response.say}</h1>${search(ctx)}`)
  const matches=response.result
  if(numbers.length===1){
    const number=numbers[0],row=matches[0]
    if(!row)return page(ctx,html`<h1>We can’t find ${number}</h1><p>Check the number on your message or label.</p>${search(ctx,number)}
      <h2>The shop hasn’t handed it over</h2><p>We only know a parcel once the shop adds it.</p>
      <h2>It was more than 90 days ago</h2><p>We keep old parcels out of this page. Contact the courier for help.</p>`)
    if(!shop)try{localStorage.setItem('inhouse-track-recent',JSON.stringify([...new Set([number,...recent()])].slice(0,5)))}catch{}
    return page(ctx,html`<p>${number}</p><h1>${row.place} in ${row.area}</h1><p>${row.day}</p>
      ${['To pick up','Picked up','At last hub','On the road','Out for delivery','Delivered'].includes(row.place)?html`<ol class="progress-steps public-status">
        ${['Picked up','On the way','Out for delivery','Delivered'].map((label,i)=>html`<li class=${i<({'Picked up':1,'At last hub':2,'On the road':2,'Out for delivery':3,'Delivered':4}[row.place]??0)?'reached':''}>${label}</li>`)}
      </ol>`:nothing}
      <div class="track-grid"><section><h2>Is it yours?</h2><p>Use a code sent to the phone on the parcel to see the time, street and amount.</p>
        ${button('Send me a code',()=>codeFor(ctx,number,shop),'p')}</section>
        <section><h2>Track another</h2>${search(ctx)}</section></div>`)
  }
  return page(ctx,html`<h1>${matches.filter(Boolean).length} of ${numbers.length} parcels found</h1>
    <div class="track-list">${numbers.map((n,i)=>html`<div><b>${n}</b><span>${matches[i]?.area}</span><span>${matches[i]?.place??'Not found'}</span>
    <span>${matches[i]?.day}</span>${matches[i]?button('It’s mine',()=>codeFor(ctx,n,shop)):nothing}</div>`)}</div>${search(ctx)}`)
}
function schedule(ctx,row,base){
  const dates=[]
  for(let n=0;dates.length<5;n++){
    const date=new Date(after(ctx.now,n*day))
    if(date.getUTCDay()!==0)dates.push(date)
  }
  async function submit(e){
    e.preventDefault()
    const form=new FormData(e.currentTarget)
    const [day,slot]=form.get('time').split('|')
    const reply=await ctx.act('parcels.pick_time',{day,slot,instructions:form.get('instructions'),note:form.get('note')},{once:crypto.randomUUID()})
    if(!reply.ok){notify(reply.say);return}
    notify('Your new time is saved.')
    go(base)
  }
  return page(ctx,html`<p>${row.number} from ${row.shop}</p><h1>When will you be home?</h1>
    <form @submit=${submit}><fieldset class="track-dates"><legend>Pick a new time</legend>
      ${dates.map((date,i)=>html`<div><b>${date.toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'short',timeZone:'UTC'})}</b>
        ${Object.entries(slots).map(([key,label],index)=>html`<label><input name="time" type="radio" value=${date.toISOString().slice(0,10)+'|'+key}
          ?disabled=${!i&&index<3} ?checked=${i===1&&index===2} required><span>${label}</span></label>`)}</div>`)}
    </fieldset><fieldset><legend>If you’re out</legend>
      ${Object.entries({call:'Call me, don’t leave it',guard:'Give it to the guard, pay first',neighbour:'Give it to a neighbour',collect:'I’ll collect it'}).map(([key,v])=>html`<label><input name="instructions" value=${key} type="radio" ?disabled=${key==='guard'&&row.to_pay>0} ?checked=${key==='call'}> ${v}</label>`)}
      <label class="field">Anything the rider should know<textarea name="note" maxlength="500"></textarea></label></fieldset>
    <div class="track-buttons">${jump(base,'Back','bt')}<button class="bt p" type="submit">Save the new time</button></div></form>`)
}
function one(ctx,row,base){
  const delivered=row.place==='Delivered'
  const step=delivered?4:row.place==='To pick up'?0:row.place==='Picked up'?1:row.place==='Out for delivery'?3:2
  const ask=async(back=false)=>{
    const result=await dialog({title:back?'Send it back':'Ask the shop',body:html`<label class="field">${back?'Why?':'What happened?'}<textarea required name="text"></textarea></label>`,yes:'Send to the shop',
      submit:data=>ctx.act(back?'parcels.ask_to_return':'parcels.ask_shop',{[back?'why':'text']:data.get('text')},{once:crypto.randomUUID()})})
    if(result?.ok){notify('Sent to the shop.');ctx.refresh()}
  }
  const rate=async how=>{
    const reply=await ctx.act('parcels.say_how',{how})
    notify(reply.ok?'Thank you. The shop and courier can see your answer.':reply.say)
  }
  return page(ctx,html`<div class=${delivered?'arrived':'travelling'}><p>${row.number} from ${row.shop}</p>
    <h1>${delivered?'Delivered '+row.day+' at '+row.hour:step===3?row.hour+' '+row.day:row.place+' · '+row.day}</h1>
    ${row.rider_first_name?html`<p>${row.rider_first_name} is bringing it. ${row.stops_left>1?row.stops_left+' stops before yours.':'You’re next.'}</p>`:nothing}
    <div class="track-buttons">
      ${delivered?html`${button('Ask the shop',()=>ask())}${button('Get the receipt',()=>window.print(),'p')}`:jump(base+'/time','Change the time','bt p')}
      ${row.rider_phone?ctx.demo?button('Call '+row.rider_first_name,()=>notify('Made-up number. No call was placed.')):html`<a class="bt" href=${'tel:'+row.rider_phone}>Call ${row.rider_first_name}</a>`:nothing}
    </div>
    <ol class="progress-steps">${['Picked up','At the hub','Out for delivery','Delivered'].map((label,i)=>html`<li class=${i<step?'reached':''}>${label}</li>`)}</ol>
    <div class="track-grid">
      <section class="track-receipt"><h2>${delivered?'Receipt':'Have ready'}</h2>${row.to_pay!=null?html`<strong>${ctx.firm.currency??'KES'} ${money(row.to_pay)}</strong>`:nothing}<p>${row.paid_before?'Payment confirmed before delivery. Nothing to collect.':delivered?'Recorded at the door.':row.to_pay===0?'Nothing to collect.':'Cash or mobile money, at the door.'}</p>
        ${!delivered&&row.mobile_money&&row.to_pay>0?html`<h3>Pay the courier before delivery</h3>
          ${line('Mobile money',row.mobile_money)}${line('Reference',row.number)}
          <p>${ctx.demo?'Made-up details. Do not send money.':'Use the reference above in your mobile money app. The amount due changes once the courier confirms receipt.'}</p>
          ${button('Check payment',ctx.refresh,'s')}`:nothing}
        ${row.contents?line('Inside',row.contents):nothing}
        ${row.signature?line('Signed by',row.signature):nothing}
        ${row.photo&&ctx.readFile?button('Open proof',async()=>{
          try{
            const url=URL.createObjectURL(await ctx.readFile(row.photo,ctx.actor.link))
            await dialog({title:'Delivery proof',body:html`<img style="max-width:100%" alt="Photo at delivery" src=${url}>`})
            URL.revokeObjectURL(url)
          }catch(error){notify(error.message)}
        }):nothing}
        ${delivered&&!row.signature&&!row.photo?button('See proof with a code',()=>codeFor(ctx,row.number)):nothing}</section>
      <section><h2>Where it’s going</h2><b>${row.first_name}, ${row.street||row.area}</b>
        <p>Your flat, full name and phone are hidden.</p>${line('Where it is',row.place)}${line('Area',row.area)}</section>
      ${delivered?html`<section class="track-rating" ?hidden=${row.brand?.show?.rating===false}><h2>How was it?</h2>${Object.entries({good:'All good',late:'It came late',damaged:'It was damaged',rude:'The rider wasn’t polite'}).map(([id,v])=>button(v,()=>rate(id)))}</section>
        ${row.returns?html`<section><h2>Returns</h2>
          <p>${({received:'The shop has received the return.',accepted:'The shop accepted your return.',declined:'The shop declined your return.',open:'Waiting for the shop to answer.',expired:'The return period has ended.'})[row.returns.state]??'Ask the shop by '+new Date(row.returns.until).toLocaleString('en-GB',{dateStyle:'medium',timeStyle:'short',timeZone:ctx.firm.zone??'Africa/Nairobi'})+' ('+(ctx.firm.zone??'Africa/Nairobi')+').'}</p>
          ${row.returns.state==='available'?button('Send it back',()=>ask(true)):nothing}</section>`:nothing}`:
      html`<section><h2>Before yours</h2><p>This page counts stops. It doesn’t show where the rider is.</p><div class="stop-track">${Array.from({length:row.stops_left},(_,i)=>html`<span>${i+1}</span>`)}<b>You</b></div></section>
      <section><h2>Need help?</h2>${button('Ask the shop',()=>ask())}</section>`}
    </div></div>`)
}
function recent(){
  try{return JSON.parse(localStorage.getItem('inhouse-track-recent')??'[]').filter(n=>/^TC-\d{5}$/.test(n))}catch{return []}
}
export async function trackingPage(ctx){
  const {params,query,key}=ctx.route
  if(key.endsWith('/many'))return lookupNumbers(ctx,query.get('n')?.split(',')??demoNumbers)
  if(params.number||key.endsWith('not-found'))return lookupNumbers(ctx,[key.endsWith('not-found')?'TC-6048':params.number])
  if(params.code){
    const answer=await ctx.act('parcels.open_tracking_link')
    if(!answer.ok)return page(ctx,html`<h1>This link can’t be opened</h1>${search(ctx)}`)
    const base='/t/'+params.code
    ctx.shop=answer.result.brand
    return key.endsWith('pick-time')?schedule(ctx,answer.result,base):one(ctx,answer.result,base)
  }
  return page(ctx,html`<h1>Where is your parcel?</h1>${search(ctx,ctx.demo?'TC-60481':'')}
    ${recent().length?html`<p>Recent on this device</p>${recent().map(n=>jump('/t/'+n+shopQuery(ctx),n,'bt'))}${button('Clear',()=>{localStorage.removeItem('inhouse-track-recent');ctx.refresh()})}`:nothing}
    <div class="track-grid"><section><h2>Anyone with the number</h2><p>See where it is, the area and the day. Nothing about you.</p></section>
    <section><h2>Only you</h2><p>See the hour, the street and what to pay with the link or a code.</p></section></div>`)
}

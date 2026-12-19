import {ask,input,check} from '../../ui/forms.js'
import {exampleLocation} from '../../ui/location.js'
import {html,nothing,notify,button,jump,line,badge} from '../../ui/view.js'
import {shell,denied} from '../../ui/shell.js'
import {dialog} from '../../ui/dialog.js'
import {go} from '../../router.js'
import {cents,money} from '../../core/money.js'
import {timeAt} from '../../core/clock.js'
import {areas,stages,statusOf} from './fields.js'

const labels={recipient:'Recipient',address:'Address',phone:'Phone',area:'Area',note:'Note for the rider',their_number:'Their order number',cash:'Cash to collect',weight_g:'Weight, g',contents:'What’s inside'}
export const printSelection=ids=>go('/parcels/labels?ids='+encodeURIComponent(ids.join(',')))
function field(key,p){
  return html`<label class="field"><span>${labels[key]}</span>${key==='area'?html`<select name="area" required>${Object.keys(areas).map(v=>html`<option ?selected=${p.area===v}>${v}</option>`)}</select>`:
    html`<input name=${key} ?required=${!['note','contents'].includes(key)} type=${['cash','weight_g'].includes(key)?'number':key==='phone'?'tel':'text'}
    min=${key==='cash'?0:1} step=${key==='cash'?'.01':'1'} .value=${String(p[key]??'')}>`}</label>`
}
export async function newOrder(ctx,merchant){
  const shops=merchant?null:await ctx.act('parcels.list_merchants')
  const result=await dialog({title:'New order',body:html`<p>${ctx.demo?'Use made-up customer details for this demo.':''}</p><div class="form-grid">
    ${shops?.ok?html`<label class="field">Merchant<select name="merchant">${shops.result.map(m=>html`<option value=${m.id}>${m.name}</option>`)}</select></label>`:nothing}
    ${Object.keys(labels).map(k=>field(k,{weight_g:1000,cash:0}))}</div>`,yes:'Add order',
    submit:async data=>{
      const row=Object.fromEntries(data)
      row.cash=cents(row.cash);row.weight_g=Number(row.weight_g);row.merchant=merchant??row.merchant??'mwezi'
      const reply=await ctx.act('parcels.add_order',{orders:[row]},{once:crypto.randomUUID()})
      if(!reply.ok)return reply
      if(reply.result.already_here.length)throw Error('This shop already has that order number.')
      if(reply.result.fix.length)throw Error('Check the '+reply.result.fix[0].field+'.')
      return reply.result.added[0].id
    }})
  if(result){notify('Added '+result);go((merchant?'/m':'/parcels')+'/orders/'+result)}
}
export function conflict(ctx,parcel,reply){
  const {theirs,yours}=reply
  const names=Object.keys(yours).filter(k=>yours[k]!==theirs[k])
  return dialog({title:'Someone changed this parcel while you had it open',yes:'Save these lines',back:'Keep theirs',
    body:html`<p>Nothing is lost. Choose which value to keep on each line.</p>
    ${names.map(k=>html`<fieldset><legend>${labels[k]??k}</legend>
      <label><input type="radio" name=${k} value="theirs" checked> Theirs · ${theirs[k]}</label>
      <label><input type="radio" name=${k} value="mine"> Mine · ${yours[k]}</label></fieldset>`)}`,
    submit:data=>ctx.act('parcels.change_order',{parcel,seen_version:theirs.version,changes:Object.fromEntries(names.map(k=>[k,data.get(k)==='mine'?yours[k]:theirs[k]]))})})
}
export async function changeStatus(ctx,rows){
  const allowed=ctx.contracts.card.parcel_states[rows[0].status]?.filter(status=>['picked_up','at_hub','between_hubs','cancelled'].includes(status)&&rows.every(p=>ctx.contracts.card.parcel_states[p.status]?.includes(status)))
  if(!allowed?.length){notify('Use the run or bag page to record the next step for these parcels.');return}
  const done=await dialog({title:'Change status',body:html`<p>${rows.length} parcels selected</p><label class="field">Move to<select name="status">${allowed.map(v=>html`<option value=${v}>${stages[v]}</option>`)}</select></label>`,
    yes:'Save status',submit:async data=>{
      for(const row of rows){
        const result=await ctx.act('parcels.change_order',{parcel:row.id,changes:{status:data.get('status')},seen_version:row.version})
        if(!result.ok)return result
      }
      return true
    }})
  if(done)ctx.refresh()
}
async function returnParcel(ctx,p){
  const received=p.status==='returning'||p.receipt?.answer==='yes'
  const ok=await dialog({title:received?'Confirm receipt by the shop':'Return '+p.id+'?',body:html`<p>${received?'Record who accepted this parcel and when.':'The shop will see the reason. Confirm when the returned parcel is received.'}</p>
    <label class="field">Why<textarea name="why" required></textarea></label>`,yes:received?'Record receipt':'Return parcel',
    submit:form=>ctx.act('parcels.return_parcel',{parcel:p.id,received,why:form.get('why')},{confirm:true,once:crypto.randomUUID()})})
  if(ok)ctx.refresh()
}
async function trace(ctx,p){
  const reply=await ctx.act('parcels.trace',{parcel:p.id})
  if(!reply.ok){notify(reply.say);return}
  await dialog({title:'Chain of custody · '+p.id,body:html`${reply.result.map((r,i)=>{
    const minutes=Math.max(0,Math.round((Date.parse(reply.result[i+1]?.at??ctx.now)-Date.parse(r.at))/60000))
    return html`<div class="kv"><div><b>${stages[r.status]??r.status} · ${r.holder}</b><small>${r.at.slice(0,10)} · ${timeAt(r.at)} · ${r.event}</small></div>
      <span>${Math.floor(minutes/60)}h ${minutes%60}m</span></div>`
  })}`,yes:'Done'})
}
async function contact(ctx,p){
  const saved=await dialog({title:'Message about '+p.id,yes:'Send message',body:html`<p>${p.recipient} · ${p.phone}</p>
    <label class="field">Message<textarea name="text" required maxlength="1000"></textarea></label>`,
    submit:d=>ctx.act('parcels.answer_customer',{parcel:p.id,text:d.get('text')},{once:crypto.randomUUID()})})
  if(saved?.ok){notify('Message queued.');ctx.refresh()}
}
export async function orderPage(ctx){
  const id=ctx.route.params.id
  const reply=await ctx.act('parcels.track',{parcel:id,show:'history'})
  if(!reply.ok)return denied(ctx,'parcels.track',reply.say)
  const {parcel:p,history}=reply.result
  const receive=()=>ask(ctx,'Receive '+p.id,html`${line('At',p.hubs?.[0]||p.hub)}
    ${input('weight','Measured weight in grams',p.weight_g,'number',true,{min:1,step:1})}
    ${input('shelf','Shelf','','text',false)}${input('damage','Condition or damage','','text',false)}`,
    'Receive at hub','parcels.scan',d=>({parcel:p.id,hub:p.hub,weight_g:Number(d.get('weight')),
      ...d.get('shelf')?{shelf:d.get('shelf')}:{},...d.get('damage')?{damage:d.get('damage')}:{}}),null,{seen_version:p.version})
  const markPaid=()=>ask(ctx,'Confirm advance payment',html`${line('Parcel',p.id)}${line('Payment',ctx.firm.currency+' '+money(p.cash,true))}
    <p>The rider will collect nothing after their phone syncs. If the rider is already out, tell them to refresh before delivery.</p>
    ${input('reference','Payment reference')}${check('received','I checked that the full amount arrived.',false,true)}`,'Confirm receipt','parcels.mark_paid',
    d=>({parcel:p.id,amount:p.cash,reference:d.get('reference')}),null,{seen_version:p.version})
  const msg=await ctx.act('parcels.list_messages',{parcel:id})
  const messages=msg.result?.messages??[]
  const save=async event=>{
    event.preventDefault()
    const changes=Object.fromEntries(new FormData(event.target))
    changes.weight_g=Number(changes.weight_g)
    for(const k in changes)if(changes[k]===(p[k]??''))delete changes[k]
    if(!Object.keys(changes).length){notify('Nothing changed.');return}
    let out=await ctx.act('parcels.change_order',{parcel:id,changes,seen_version:p.version})
    if(out.code==='conflict')out=await conflict(ctx,id,out)
    if(out?.ok){notify('Parcel saved.');ctx.refresh()}
    else if(out)notify(out.say)
  }
  if(ctx.route.key==='parcels/error-conflict')setTimeout(()=>conflict(ctx,id,{theirs:p,yours:{address:'House 14, Riara Rd',note:'Call from the gate'}}),0)
  return shell(ctx,{title:p.id,hint:statusOf(p)+' · '+p.merchant_name+' · '+p.their_number,selected:'/parcels/orders',
    actions:[jump('/parcels/orders','Orders','bt n'),button('Print label',()=>printSelection([id]),'','print'),
      button('Change status',()=>changeStatus(ctx,[p])),p.status==='returning'||p.receipt?.answer==='yes'&&!p.receipt.received_at?button('Shop received it',()=>returnParcel(ctx,p)):
      ['at_hub','failed'].includes(p.status)?button('Return it',()=>returnParcel(ctx,p),'bad'):nothing,html`<button form="order-edit" class="bt p">Save</button>`],
    body:html`<div class="scroll order-detail">
    <section><div class="bh"><b>Who has it</b><span class="sp"></span>${badge(statusOf(p),'mv')}</div>
      <div class="pad"><h2>${p.held_by}</h2><p>${p.run?jump('/parcels/runs?run='+p.run,p.run):p.area}</p>
      <div class="history">${history.map((entry,i)=>html`<div><b>${entry.holder}</b><small>${stages[entry.status]} · ${timeAt(entry.at)}</small>
        <div class="pb"><i style=${'width:'+Math.min(100,Math.max(1,(Date.parse(history[i+1]?.at??ctx.now)-Date.parse(entry.at))/360000))+'%'}></i></div></div>`)}</div>
      ${['new','picked_up'].includes(p.status)?button('Receive at hub',receive,'s p'):nothing}
      ${p.day?line('Requested day',p.day):nothing}
      ${p.status==='at_hub'?jump('/parcels/runs?'+new URLSearchParams({hub:p.hub,...p.day?{day:p.day}:{}}),'Plan delivery','bt s'):nothing}
      ${line('From',p.merchant_name)}${line('Shop number',p.their_number)}${line('Tries used',p.tries+' of 3')}${button('Trace parcel',()=>trace(ctx,p),'s')}</div>
      ${p.receipt?line('Return',p.receipt.received_at?'Received':p.receipt.answer==='yes'?'Shop approved':p.receipt.answer==='no'?'Declined':'Waiting for shop'):nothing}
      ${p.issue?line('Last decision',p.issue.answer.replaceAll('_',' ')+' · '+money(p.issue.cost??0)):nothing}
      <div class="bh"><b>Cash to collect</b><span class="sp"></span><b>${ctx.firm.currency} ${money(p.paid?0:p.cash)}</b></div>
      ${p.paid?line('Paid in advance',money(p.cash)):p.cash&&!['cancelled','returned','returning','delivered'].includes(p.status)?button('Record advance payment',markPaid,'s'):nothing}
      <div class="pad">${line('To '+p.merchant_name,money(p.cash-p.price))}${line('Delivery, weight and cash fee',money(p.price,true))}${p.shop||!p.price?nothing:line('Return fee',ctx.firm.currency+' 140')}</div></section>
    <section><div class="bh"><b>To the customer</b></div>
    ${exampleLocation(ctx)}<form id="order-edit" class="pad" @submit=${save}>${['recipient','phone','address','area','note','contents','weight_g'].map(k=>field(k,p))}</form>
    ${p.items?html`<table><thead><tr><th>Item</th><th>Qty</th><th>Price</th></tr></thead><tbody>${p.items.map(row=>html`<tr>${row.map(v=>html`<td>${v}</td>`)}</tr>`)}</tbody></table>`:nothing}</section>
    <section><div class="bh"><b>Messages to the customer</b><span class="sp"></span>${button('Write',()=>contact(ctx,p),'s')}</div>
    <div class="pad">${messages.length?messages.map(m=>html`<p>${m.text} <small>${m.state}</small></p>`):'No messages yet.'}</div>
    <div class="bh"><b>Log</b><span class="sp"></span>${jump('/log?q='+id,'Open the log')}</div>
    <div class="pad history">${[...history].reverse().map(e=>html`<div>${e.event||stages[e.status]}<small>${e.holder} · ${timeAt(e.at)}</small></div>`)}</div>
    </section></div>`})
}

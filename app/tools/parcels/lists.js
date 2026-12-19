import {html,button,jump,notify,badge,nothing,panel,line,avatar,cap,metrics} from '../../ui/view.js'
import {grid} from '../../ui/table.js'
import {shell,denied} from '../../ui/shell.js'
import {dialog} from '../../ui/dialog.js'
import {filters,go} from '../../router.js'
import {bars,comparison} from '../../ui/charts.js'
import {money,number,sum} from '../../core/money.js'
import {actionForm} from '../../core/form.js'

const specs={
  riders:{title:'Riders',action:'parcels.list_riders',fields:[['name','Rider'],['hub','Hub'],['vehicle','Vehicle'],['work','Doing now'],['cash_held','Cash held'],['first','First try'],['state','State']]},
  merchants:{title:'Merchants',action:'parcels.list_merchants',fields:[['name','Merchant'],['owner','Owner'],['weekly','This week'],['back','Sent back'],['first','First try'],['paid','Paid'],['source','Sends by'],['status','State']]},
  pickups:{title:'Pickups',action:'parcels.list_pickups',fields:[['name','Shop'],['parcels','Parcels'],['from_time','From'],['to_time','Until'],['rider','Rider'],['note','State']]}
}
async function addPickup(ctx){
  const [shops,hubs,riders]=await Promise.all(['parcels.list_merchants','parcels.list_hubs','parcels.list_riders'].map(name=>ctx.act(name)))
  const result=await actionForm(ctx,'parcels.add_pickup',{pickers:{merchant:shops.result,hub:hubs.result?.hubs,rider:riders.result},initial:{hub:'kilimani',from_time:'16:00',to_time:'18:30'}})
  if(result)ctx.refresh()
}
async function pause(ctx,row){
  const result=await dialog({title:(row.paused?'Resume ':'Pause ')+row.name+'?',body:html`<label class="field">Why<textarea name="why" required></textarea></label>`,
    yes:row.paused?'Resume rider':'Pause rider',submit:d=>ctx.act('parcels.pause_rider',{rider:row.id,paused:!row.paused,why:d.get('why')})})
  if(result)ctx.refresh()
}
function volume(key,rows,currency){
  if(!rows.length)return nothing
  if(key==='pickups'){
    const unassigned=rows.filter(r=>!r.rider||r.rider==='Nobody yet')
    return metrics([
      ['Pickups',number(rows.length)],
      ['Parcels',number(sum(rows,r=>r.parcels??0))],
      ['With a rider',number(rows.length-unassigned.length)],
      ['Need a rider',number(unassigned.length)]
    ])
  }
  if(key==='riders')return metrics([
    ['Hubs',new Set(rows.map(r=>r.hub).filter(Boolean)).size],
    ['Riders',number(rows.length)],
    ['Cash held',currency+' '+money(sum(rows,r=>r.cash_held??0))],
    ['Over the limit',rows.filter(r=>r.cash_limit!=null&&r.cash_held>r.cash_limit).length]
  ])
  const merchants=rows.filter(r=>r.weekly>0).sort((a,b)=>b.weekly-a.weekly)
  const total=sum(merchants,'weekly')
  return bars(number(total)+' parcels this week · '+number(merchants.length)+' merchants with parcels',
    merchants.map((r,i)=>({label:r.name,value:r.weekly,muted:i>=8})),number)
}
export async function directoryPage(ctx){
  const key=ctx.route.key.split('/')[1],spec=specs[key],q=ctx.route.query
  const reply=await ctx.act(spec.action)
  if(!reply.ok)return denied(ctx,spec.action,reply.say)
  const term=q.get('q')?.toLowerCase()
  const rows=reply.result.filter(row=>!term||Object.values(row).some(v=>String(v).toLowerCase().includes(term)))
  const selected=rows.find(row=>row.id===q.get('row'))??rows[0]
  const columns=spec.fields.map(([field,label],i)=>({key:field,label,priority:i===0||i===spec.fields.length-1||i===2?1:i<5?2:4,
    numeric:['weekly','parcels','cash_held'].includes(field),
    render:row=>{
      if(field==='name')return html`<span class="person">${key==='riders'?avatar(row.name):nothing}<b>${row.name}</b></span>`
      if(field==='cash_held')return comparison(row.cash_held??0,row.cash_limit??0)
      if(field==='from_time'&&!row.from_time)return row.slot?.replaceAll('_',' ')??'Not set'
      if(field==='rider'&&!row.rider)return 'Nobody yet'
      if(field==='hub')return row.hub?cap(row.hub):'Unassigned'
      if(['state','status','note'].includes(field))return badge(row[field]??row.state,row.paused?'ho':'ok')
      return row[field]??'None'
    }}))
  const actions=key==='riders'?[jump('/parcels/cash','Cash limits','bt'),jump('/access/people/invite','Invite a rider','bt p')]:
    key==='pickups'?[jump('/parcels/labels','Print seals','bt'),button('Add a pickup',()=>addPickup(ctx),'p','plus')]:
    [jump('/pay/rates','Rate plans','bt'),jump('/parcels/merchants/pages','Their page','bt'),button('Add a merchant',async()=>{
      const answer=await actionForm(ctx,'parcels.add_merchant',{pickers:{plan:['small_shop','large_shop','standard']}})
      if(answer)ctx.refresh()
    },'p','plus')]
  return shell(ctx,{title:spec.title,hint:rows.length+' '+key,counts:{[ctx.route.path]:rows.length},actions,
    body:html`<form class="fl" @submit=${e=>{e.preventDefault();filters({q:e.currentTarget.elements.q.value,page:null})}}>
    <input type="search" name="q" aria-label=${'Find '+key} .value=${q.get('q')??''} placeholder=${'Find '+key}>
    <button class="bt" type="submit">Find</button>${term?button('Clear',()=>filters({q:null,page:null}),'n'):nothing}</form>
    <div class="workspace"><div class="column"><div class="directory-summary">${volume(key,rows,ctx.firm.currency)}</div>${grid({caption:spec.title,rows,columns,selected:selected?.id,query:q,open:row=>filters({row:row.id}),size:20})}</div>
    ${selected&&(q.has('row')||innerWidth>=1200)?panel(selected.name,html`
      ${spec.fields.slice(1).map(([field,label])=>line(label,field==='cash_held'?money(selected[field]??0):selected[field]??selected.state??'None'))}
      ${selected.phone?line('Phone',selected.phone):nothing}
      ${key==='riders'?html`${line('Cash limit','KES '+money(selected.cash_limit))}${button(selected.paused?'Resume rider':'Pause rider',()=>pause(ctx,selected),'bad')}`:nothing}
      ${key==='merchants'?html`${line('Rate plan',selected.plan.replaceAll('_',' '))}${jump('/parcels/orders?merchant='+selected.id,'Show orders','bt')}${selected.id==='mwezi'?jump('/m/today','See what they see','bt'):nothing}`:nothing}
      ${key==='pickups'?html`${line('Address',selected.address)}${jump('/parcels/orders?merchant='+selected.merchant,'Show parcels','bt')}
        ${selected.items?.length?html`<h3>Pickup scans</h3>${selected.items.map(id=>line(id,selected.scans?.includes(id)?badge('Scanned','ok'):button('Scan',async()=>{
          const reply=await ctx.act('parcels.scan',{parcel:id,hub:selected.hub,pickup:selected.id})
          if(reply.ok)ctx.refresh()
          else notify(reply.say)
        },'s')))}`:nothing}`:nothing}
    `,()=>filters({row:null})):nothing}</div>`})
}
export async function messagesPage(ctx){
  const reply=await ctx.act('parcels.list_messages')
  if(!reply.ok)return denied(ctx,'parcels.list_messages',reply.say)
  const {rules,messages}=reply.result
  const selected=rules.find(r=>r.step===ctx.route.query.get('step'))??rules[0]
  async function submit(e){
    e.preventDefault()
    const form=new FormData(e.currentTarget)
    const output=await ctx.act('parcels.set_message',{step:selected.step,on:form.has('on'),text:form.get('text'),
      channels:form.getAll('channels'),quiet_from:form.get('quiet_from'),quiet_to:form.get('quiet_to')})
    notify(output.ok?'Message saved.':output.say)
    if(output.ok)ctx.refresh()
  }
  return shell(ctx,{title:'Tracking messages',hint:'What customers hear from you',actions:html`<button form="message-edit" type="submit" class="bt p">Save</button>`,
    body:html`<div class="workspace messages"><div class="scroll">
      <div class="bh"><b>When to tell the customer</b></div>
      ${rules.map(r=>html`<button class=${'message-row '+(r===selected?'chosen':'')} @click=${()=>filters({step:r.step})}><b>${cap(r.step.replaceAll('_',' '))}</b>
        <span>${r.text}</span>${badge(r.on?'On':'Off',r.on?'ok':'id')}</button>`)}
      <div class="bh"><b>Messages</b> ${messages.length}</div>
      ${messages.map(m=>line(m.parcel,m.text))}</div>
      ${selected?html`<form id="message-edit" class="scroll pad" @submit=${submit}>
        <h2 class="h">${cap(selected.step.replaceAll('_',' '))}</h2>
        <label class="kv">Send this message<input type="checkbox" name="on" .checked=${selected.on}></label>
        <label class="field">What to say<textarea name="text" rows="5" .value=${selected.text} required></textarea></label>
        ${['WhatsApp','SMS'].map(c=>html`<label class="kv">${c}<input type="checkbox" name="channels" value=${c} .checked=${selected.channels.includes(c)}></label>`)}
        ${['quiet_from','quiet_to'].map((name,i)=>html`<label class="field">${i?'Resume at':'Keep quiet from'}<input type="time" required name=${name} .value=${selected[name]}></label>`)}
        <p class="mu">The message that a parcel is on its way can go out at any time.</p>
      </form>`:nothing}</div>`})
}

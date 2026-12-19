import {html,nothing,button,notify,jump,line,panel,badge} from '../../ui/view.js'
import {stages} from './fields.js'
import {grid} from '../../ui/table.js'
import {shell,denied} from '../../ui/shell.js'
import {dialog} from '../../ui/dialog.js'
import {transit} from '../../ui/hub-map.js'
import {money} from '../../core/money.js'
import {go,filters} from '../../router.js'
import {actionForm} from '../../core/form.js'
import {printSelection} from './edit.js'

function network(data){
  const wrapper=document.createElement('div')
  wrapper.className='network'
  wrapper.innerHTML=transit(820,407)
  const labels=[...wrapper.querySelectorAll('text')]
  for(const hub of data){
    const at=labels.findIndex(label=>label.textContent===hub.name)
    const info=labels[at+1]
    if(at>=0&&info?.textContent.includes(' here'))info.textContent=info.textContent.replace(/^[\d,]+/,String(hub.here))
  }
  wrapper.setAttribute('role','img')
  wrapper.setAttribute('aria-label','Routes between the hubs listed below. Made-up data.')
  return wrapper
}
export async function hubs(ctx){
  const reply=await ctx.act('parcels.list_hubs')
  if(!reply.ok)return denied(ctx,'parcels.list_hubs',reply.say)
  const {hubs,bags,events}=reply.result
  const columns=[{key:'name',label:'Hub'},{key:'here',numeric:true,label:'Here'},{key:'late',label:'Over a day',numeric:true},
    {key:'riders',label:'Riders',priority:2},{key:'held',label:'Cash held, '+ctx.firm.currency,numeric:true,render:h=>money(h.held)},{key:'manager',label:'Manager',priority:2}]
  const q=ctx.route.query,selected=hubs.find(h=>h.id===q.get('hub'))??hubs.find(h=>h.id==='kilimani')??hubs[0]
  const open=bags.filter(b=>b.state==='open')
  async function send(){
    const answer=await dialog({title:'Send a bag from '+selected.name,yes:'Seal and send',body:html`
      <label class="field">Destination<select name="destination" required>${hubs.filter(h=>h.id!==selected.id).map(h=>html`<option value=${h.id}>${h.name}</option>`)}</select></label>
      <label class="field">Seal number<input name="seal" required></label>
      <label class="field">Scan or paste the parcel numbers<textarea rows="6" required name="numbers"></textarea></label>`,
      submit:d=>ctx.act('parcels.send_bag',{hub:selected.id,destination:d.get('destination'),seal:d.get('seal'),parcels:d.get('numbers').trim().toUpperCase().split(/[\s,]+/)},{once:crypto.randomUUID()})})
    if(answer?.ok){notify('Sent bag '+answer.result.id);ctx.refresh()}
  }
  async function receive(){
    if(!open.length){notify('No bags are waiting.');return}
    const answer=await dialog({title:'Receive a bag',body:html`<label class="field">Bag number<select name="id">${open.map(b=>html`<option value=${b.id}>${b.id} from ${b.from}</option>`)}</select></label>`,yes:'Open bag',submit:data=>data.get('id')})
    if(answer)go('/parcels/hubs/'+open.find(b=>b.id===answer).hub+'/bags/'+answer)
  }
  const add=async()=>{
    if(await actionForm(ctx,'access.change_place',{initial:{kind:'hub'}}))ctx.refresh()
  }
  return shell(ctx,{title:'Hubs',hint:hubs.filter(h=>h.kind==='Hub').length+' hubs, '+hubs.filter(h=>h.kind==='Counter').length+' partner counters',
    actions:[button('Send a bag',send,'','',hubs.length<2),button('Receive a bag',receive,'','bag'),button('Add a hub',add,'p','plus')],counts:{'/parcels/hubs':hubs.length},
    body:html`<div class="workspace hub-page"><section class="column">
      ${ctx.demo&&ctx.firm.id==='tandem'?network(hubs):nothing}
      ${grid({caption:'Hubs',columns,rows:hubs,query:q,selected:selected?.id,open:h=>filters({hub:h.id}),page:false})}
    </section>
    ${panel(selected?.name??'Hubs',html`${selected?html`${line('Here',selected.here)}${line('Over a day',selected.late)}${line('Riders',selected.riders)}
      ${line('Manager',selected.manager)}${line('Cash held','KES '+money(selected.held))}`:nothing}
      <h3 class="h">Bags</h3>${bags.filter(b=>b.hub===selected?.id).map(b=>line(jump('/parcels/hubs/'+b.hub+'/bags/'+b.id,b.id+' from '+b.from),badge(b.state)))}
      <h3 class="h">Latest scans</h3>${events.filter(e=>e.hub===selected?.id).map(e=>line(jump('/parcels/orders/'+e.parcel,e.parcel),e.event?.replaceAll('_',' ')||stages[e.status]||e.status))}`,()=>filters({hub:null}))}
    </div>`})
}
export async function bagPage(ctx){
  const response=await ctx.act('parcels.list_hubs')
  const bag=response.result?.bags.find(b=>b.id===ctx.route.params.id&&b.hub===ctx.route.params.hub)
  if(!bag)return denied(ctx,'parcels.bags.see','This bag could not be found at this hub.')
  const q=ctx.route.query
  const rows=bag.scans.map(s=>({...s,id:s.parcel}))
  const selected=rows.find(s=>s.id===q.get('parcel'))??rows[0]
  const missing=bag.expected.filter(id=>!rows.some(row=>row.id===id))
  const closed=bag.state!=='open'
  const columns=[['time','Time'],['parcel','Parcel'],['from','From'],['area','Area'],['said','Said, kg'],['weight','Weighs'],['shelf','Put it on'],['detail','What we saw']].map(([key,label])=>({key,label,priority:['parcel','weight','shelf'].includes(key)?1:3}))
  async function scan(e){
    e.preventDefault()
    const form=e.currentTarget,data=new FormData(form)
    const parcel=data.get('id').trim().toUpperCase()
    if(!bag.expected.includes(parcel)){notify('That parcel is not on this bag’s list.');return}
    const reply=await ctx.act('parcels.scan',{parcel,hub:bag.hub,weight_g:Math.round(Number(data.get('kg'))*1000),shelf:data.get('shelf')})
    if(!reply.ok){notify(reply.say);return}
    form.reset()
    filters({parcel})
    ctx.refresh()
    notify('Scanned '+parcel)
  }
  async function close(){
    const done=await dialog({title:'Close '+bag.id+'?',body:html`<p>${rows.length} scanned. ${missing.length} missing.</p>
      ${missing.map(id=>html`<label class="kv"><span>${id}</span><span><input type="checkbox" name="missing" required value=${id}> Mark missing</span></label>`)}
      ${missing.length?html`<label class="field">What happened?<textarea name="why" required></textarea></label>`:nothing}`,yes:'Close the bag',
      submit:data=>ctx.act('parcels.close_bag',{bag:bag.id,hub:bag.hub,missing:data.getAll('missing'),why:data.get('why')??''})})
    if(done)go('/parcels/hubs')
  }
  return shell(ctx,{title:'Bag '+bag.id,hint:'From '+bag.from+' · '+rows.length+' of '+bag.expected.length+' scanned',selected:'/parcels/hubs',
    actions:[jump('/parcels/hubs','Finish later','bt'),button('Close the bag',close,'p','',closed)],
    body:html`<div class="workspace"><section class="column">
      <div class="bag-meter" aria-label=${rows.length+' scanned'}>${bag.expected.map(id=>html`<span class=${missing.includes(id)?'short':''} title=${id}></span>`)}</div>
      ${closed?nothing:html`<form class="fl" @submit=${scan}><input aria-label="Parcel" required name="id" placeholder="Scan or type a parcel number"><input aria-label="Weight, kg" name="kg" type="number" step=".001" min=".001" max="20" placeholder="Weight, kg" required>
      <input name="shelf" required aria-label="Shelf" placeholder="Shelf"><button type="submit" class="bt p">Scan</button></form>`}
      ${grid({caption:'Bag contents',query:q,rows,columns,selected:selected?.id,open:r=>filters({parcel:r.id})})}</section>
      ${selected?panel(selected.id,html`${line('From',selected.from)}${line('Area',selected.area)}${line('Weight',selected.weight+' kg')}${line('Shelf',selected.shelf)}
        <p>${selected.detail}</p>${button('Print the label again',()=>printSelection([selected.id]),'','print')}${jump('/parcels/orders/'+selected.id,'Trace it','bt')}
        <h3 class="h">Not scanned</h3>${missing.map(id=>line(id,'Waiting'))}`,()=>filters({parcel:null})):nothing}
    </div>`})
}

import {html,nothing,button,avatar,glyph,notify,line,jump,badge} from '../../ui/view.js'
import {dialog,confirmAction} from '../../ui/dialog.js'
import {shell,denied} from '../../ui/shell.js'
import {money,sum} from '../../core/money.js'
import {filters,go} from '../../router.js'
import {map} from '../../ui/street-map.mjs'
import {stopMap} from '../../ui/map.js'

function routeMap(runs,selected,demo){
  const stops=runs.flatMap(r=>r.stops)
  const art=document.createElement('div')
  art.className='map-view'
  const w=520,h=750
  const coords=stops.filter(p=>Number.isFinite(p.lat)&&Number.isFinite(p.lng))
  if(!coords.length)return html`<div class="empty">No stops with a place yet.</div>`
  const lats=coords.map(s=>s.lat),lngs=coords.map(s=>s.lng)
  const top=Math.max(...lats),side=Math.min(...lngs)
  const scale=Math.min((w-74)/Math.max(.001,Math.max(...lngs)-side),(h-74)/Math.max(.001,top-Math.min(...lats)))
  const cx=(Math.max(...lngs)+side)/2,cy=(top+Math.min(...lats))/2
  const pos=s=>[Math.round(w/2+(s.lng-cx)*scale),Math.round(h/2+(cy-s.lat)*scale)]
  const layers=[...runs].sort((a,b)=>Number(a===selected)-Number(b===selected)).map(run=>{
    const active=run===selected
    const points=run.stops.filter(p=>coords.includes(p)).map(pos)
    const line=`<polyline points="${points.map(p=>p.join(',')).join(' ')}" fill="none" stroke="${active?'#1D4F91':'#8DAFCE'}" stroke-width="${active?3:1.5}"/>`
    return line+points.map(([x,y],i)=>`<rect x="${x-9}" y="${y-9}" width="18" height="18" fill="${active?'#1D4F91':'#CBDDED'}" stroke="#fff"/><text x="${x}" y="${y+4}" font-size="11" text-anchor="middle" fill="${active?'#fff':'#1C1F23'}">${i+1}</text>`).join('')
  }).join('')
  // The generated markup uses only numeric coordinates and stop positions.
  art.innerHTML=demo?map(w,h,layers,{lab:[['KILIMANI',280,112],['WOODLEY',120,372],['HURLINGHAM',480,380]]}):
    `<svg viewBox="0 0 ${w} ${h}">${layers}</svg>`
  art.firstElementChild.setAttribute('preserveAspectRatio','none')
  art.setAttribute('role','img')
  art.setAttribute('aria-label','Planned routes. Stops for the selected run are listed alongside.')
  return art
}
async function send(ctx,runs){
  if(!runs.length)return
  const stopCount=runs.reduce((n,r)=>n+r.stops.length,0)
  const label='Send '+runs.length+(runs.length===1?' run':' runs')
  const answer=await dialog({title:label+'?',body:html`
    <p>${runs.length} riders will get their stops. ${stopCount} parcels are on the list. Once sent, the message can’t be taken back.</p>
    ${ctx.demo?html`<p class="mu">Made-up data. Links open here. No real messages will be sent.</p>`:nothing}
    ${runs.map(r=>line(r.id+' · '+r.rider_name,r.stops.length+' stops · KES '+money(r.cash)))}
    ${line('Total to collect','KES '+money(sum(runs,'cash')))}`,
    yes:label,back:'Not yet',submit:()=>ctx.act('parcels.send_runs',{runs:runs.map(r=>r.id)},{confirm:true,once:crypto.randomUUID()})})
  if(ctx.route.key==='parcels/confirm-send-runs'){go('/parcels/runs');return}
  if(answer?.ok){
    await ctx.refresh()
    dialog({title:'Runs sent',yes:'Done',body:close=>html`<p>Open a rider’s link to see their stops.</p>
      ${answer.result.map(r=>html`<a class="kv" @click=${()=>close()} href=${'#/r/'+encodeURIComponent(r.link)}><b>${r.id} · ${r.rider}</b><span>Open rider page</span></a>`)}`})
  }
}
async function plan(ctx){
  const result=await dialog({title:'Plan runs from Kilimani',body:html`<p>Include parcels ready at the hub. Sent runs stay as they are.</p>
    <label class="field">Leave at<input type="time" value="18:00" name="start" required></label>
    <label class="field">Back by<input type="time" value="21:00" name="end" required></label>
    <label class="field">Parcels per rider<input type="number" name="capacity" value="14" min="1" max="20" required></label>`,yes:'Preview plan',
    submit:async data=>{
      const input={hub:'kilimani',leaves_at:data.get('start'),back_by:data.get('end'),max_parcels:Number(data.get('capacity')),dry_run:true}
      const preview=await ctx.act('parcels.plan_run',input,{dry_run:true})
      if(!preview.ok)return preview
      return {input,preview:preview.result.preview}
    }})
  if(!result)return
  const {runs,left}=result.preview
  const ok=await confirmAction('Use this plan?',runs.length+' runs, '+left.length+' parcels left at the hub. No messages will be sent.','Use plan')
  if(!ok)return
  const response=await ctx.act('parcels.plan_run',{...result.input,dry_run:false},{once:crypto.randomUUID()})
  if(!response.ok){notify(response.say);return}
  notify('New plan saved. Nothing sent.')
  await ctx.refresh()
}
async function addToRun(ctx,runs,ids){
  const result=await dialog({title:'Add to a run',body:html`
    <label class="field">Parcel numbers<textarea name="ids" rows="3" required .value=${ids.join('\n')}></textarea></label>
    <label class="field">Run<select name="run" required>${runs.map(r=>html`<option value=${r.id}>${r.id}, ${r.rider_name} · ${r.stops.length} stops</option>`)}</select></label>`,
    yes:'Add to run',submit:async data=>{
      const numbers=data.get('ids').toUpperCase().trim().split(/[\s,]+/)
      for(const stop of numbers){
        const reply=await ctx.act('parcels.assign_rider',{run:data.get('run'),stop})
        if(!reply.ok)return reply
      }
      return data.get('run')
    }})
  if(result){filters({run:result,add:null});ctx.refresh()}
  else if(ids.length)filters({add:null})
}
export async function runsPage(ctx){
  const response=await ctx.act('parcels.list_runs')
  if(!response.ok)return denied(ctx,'parcels.list_runs',response.say)
  const {runs,left}=response.result
  const query=ctx.route.query
  const current=runs.find(r=>r.id===query.get('run'))??runs[0]
  const single=!query.has('all')
  const ready=runs.filter(r=>r.state==='planned')
  if(!current)return shell(ctx,{title:'Runs',body:html`<div class="empty-page">${button('Plan runs',()=>plan(ctx),'p')}</div>`})
  if(ctx.route.key==='parcels/confirm-send-runs')setTimeout(()=>send(ctx,ready),0)
  if(query.has('add'))setTimeout(()=>addToRun(ctx,ready,query.get('add').split(',')),0)
  const readyNow=ready.includes(current)
  return shell(ctx,{title:'Runs',hint:ready.length+' ready, '+(runs.length-ready.length)+' sent or back',selected:'/parcels/runs',
    counts:{'/parcels/runs':runs.length},actions:[
      ctx.demo&&ctx.route.key==='parcels/runs'?button('Try assistant',()=>go('/parcels/runs?assistant=1'),'s'):nothing,
      button('Print list',()=>window.print(),'','print'),button('Plan again',()=>plan(ctx)),
      button('Send '+ready.length+' runs',()=>send(ctx,ready),'p','',!ready.length)],
    body:html`<div class="workspace dispatch">
    <section class="scroll run-list"><div class="bh"><b>Tonight, 18 Dec</b><span class="sp"></span>Kilimani hub</div>
    <table><thead><tr><th>Run</th><th>Rider</th><th>Stops</th><th class="r">Collect</th><th>Load</th><th>Back by</th></tr></thead><tbody>
    ${runs.map(r=>html`<tr data-record=${r.id} class=${r.id===current.id?'sel':''} @click=${()=>filters({run:r.id})}>
      <td><button type="button" class="h">${r.id}</button></td><td>${r.rider_name}</td><td>${r.stops.length}</td><td class="r">${money(r.cash)}</td>
      <td><div class="pb"><i style=${'width:'+Math.min(100,r.stops.length/14*100)+'%'}></i></div></td><td>${r.back_by}</td></tr>`)}</tbody></table>
      <div class="bh"><b>${left.length} parcels don’t fit tonight</b></div>
      <table><thead><tr><th>Parcel</th><th>Area</th><th>Why</th><th class="r">Collect</th></tr></thead><tbody>
      ${left.map(p=>html`<tr><td>${jump('/parcels/orders/'+p.id,p.id)}</td><td>${p.area}</td><td>${p.no_run}</td><td class="r">${money(p.cash)}</td></tr>`)}</tbody></table>
      <div class="bh">${jump('/parcels/riders','See available riders','bt s')}</div></section>
    <section class="column map-pane"><div class="bh"><b>${current.id}</b> ${current.stops.length} stops <span class="sp"></span>${button(single?'All runs':'This run only',()=>filters({all:single?'1':null}),'s')}</div>
    ${ctx.demo?routeMap(single?[current]:runs,current,true):stopMap(ctx,current.stops)}
    <div class="bh">${ctx.demo?'Made-up streets':ctx.firm.tiles?.credit||'No map is set up'} · About ${current.km.toFixed(1)} km, ${Math.floor(current.minutes/60)} h ${current.minutes%60} min</div></section>
    <section class="scroll run-stops"><div class="bh"><b>${current.id}</b> ${badge(current.state,readyNow?'ho':'mv')}</div>
    <div class="pad"><div class="person">${avatar(current.rider_name)}<b>${current.rider_name}</b></div>
    ${line('Delivered first time',current.first)}${line('Vehicle',current.vehicle)}${line('Holding now','KES '+money(current.holding)+' of '+money(current.limit))}
    ${readyNow?button('Add a parcel by number or scan',()=>addToRun(ctx,[current],[]),'s','plus'):nothing}</div>
    <table><thead><tr><th></th><th>Stop</th><th class="r">Collect</th></tr></thead><tbody>
    ${current.stops.map((p,i)=>html`<tr data-record=${p.id}><td>${i+1}</td><td>${jump('/parcels/orders/'+p.id,p.street||p.address)}</td><td class="r">${money(p.cash)}</td></tr>`)}</tbody></table>
    <div class="pad">${line('To collect','KES '+money(current.cash))}
      ${line('Under the cash limit',money(current.cash)+' of '+money(current.limit))}
      <div class="run-actions">${readyNow?button('Confirm run',()=>send(ctx,[current]),'p'):nothing}
      ${current.link&&!readyNow?jump('/r/'+current.link,'Open rider page','bt p'):nothing}
      ${current.state==='back'?jump('/parcels/cash/runs/'+current.id,'Count cash','bt'):nothing}</div></div></section>
    </div>`})
}

import {firstDay} from '../shared/empty.js'
import {html,button,nothing,avatar,jump,notify,panel,badge,line,metrics,csv,download} from '../../ui/view.js'
import {ask,check,select,input,note,col,tools,datePlus,empty,perform,includes,search,flag} from '../../ui/forms.js'
import {dialog} from '../../ui/dialog.js'
import {shell,denied} from '../../ui/shell.js'
import {grid} from '../../ui/table.js'
import {readSheet,parseDelimited} from '../../core/files.js'
import {go,filters} from '../../router.js'
import {stopMap} from '../../ui/map.js'
export const base='/access/people/'
const index=base+'farah'
const nameOf=(list,id)=>list.find(r=>r.id===id)?.name||id
export async function directory(ctx,includeRoles=true){
  const people=await ctx.act('access.list_people')
  if(!people.ok)return {error:denied(ctx,'access.list_people',people.say)}
  const roles=includeRoles?(await ctx.act('access.list_roles')).result||ctx.contracts.roles.roles:[]
  const places=(await ctx.act('access.list_places')).result||[]
  return {people:people.result,roles,places,location:id=>nameOf(places,id),role:id=>nameOf(roles,id),name:id=>nameOf(people.result,id)}
}
export const options=list=>list.map(r=>[r.id,r.name])
const grants=(data,role,places=[],until='')=>html`
  ${select('role','Role',options(data.roles.filter(r=>r.where!=='own_records'&&r.version!==0)),role)}
  <fieldset class="grant-list"><legend>Places</legend>${data.places.map(p=>check('place-'+p.id,p.name,places.includes(p.id)))}</fieldset>
  ${input('until','Last day, if temporary',until?.slice(0,10)||'','date',false)}`
const values=(d,data)=>({role:d.get('role'),places:data.places.filter(p=>d.has('place-'+p.id)).map(p=>p.id),...d.get('until')?{until:d.get('until')}:{}})
function change(ctx,data,p){
  return ask(ctx,'Change access for '+p.name,html`<p>This replaces all current grants and signs them out on every device.</p>
    ${grants(data,p.grants[0]?.role,p.grants.flatMap(g=>g.places),p.grants[0]?.until)}`,'Replace access','access.change_person',
    d=>({person:p.id,...values(d,data)}),null,{seen_version:p.version})
}
function explain(ctx,data,p){
  const list=ctx.contracts.actions.filter(a=>!['anyone','link'].includes(a.places))
  const results=document.createElement('p')
  results.role='status'
  dialog({title:'What can '+p.name+' do?',body:html`${select('action','Action',list.map(a=>[a.name,a.title]),'parcels.list_orders')}
    ${select('place','Place',options(data.places),p.grants[0]?.places[0])}${results}`,yes:'Check access',
    submit:async d=>{
      const res=await ctx.act('access.explain',{person:p.id,action:d.get('action'),...d.get('place')?{place:d.get('place')}:{}})
      if(!res.ok)return res
      results.textContent=(res.result.ok?'Allowed. ':'Denied. ')+(res.result.reason||res.result.waiting||'An active role covers this action here.')
      return false
    }})
}
export async function people(ctx){
  const data=await directory(ctx)
  if(data.error)return data.error
  const q=ctx.route.query
  const rows=data.people.map(p=>({...p,role:p.grants.map(g=>data.role(g.role)).join(', '),places:[...new Set(p.grants.flatMap(g=>g.places.map(data.location)))].join(', '),
    state:p.state??(p.active?'active':'left')})).filter(p=>includes(p,q.get('q'))&&(!q.get('role')||p.grants.some(g=>g.role===q.get('role'))))
  const p=rows.find(p=>p.id===ctx.route.params.id)??rows[0]
  const exportRows=()=>download('people.csv',csv([['Name','Role','Places','State'],...rows.map(r=>[r.name,r.role,r.places,r.state])]))
  const actions=[button('Export',exportRows),jump(base+'invite','Invite people','bt p')]
  if(ctx.route.key==='access/first-day'||data.people.length===1&&!q.size)return shell(ctx,{title:'People',selected:index,actions,body:firstDay(ctx,{title:"Start with the people on your team",description:"Give each person a role and the places they work. Invite another person before setting up approvals.",
    options:[
      ["Invite the team","Send a private invitation and choose a role.","Invite people","/access/people/invite"],
      ["Add your places","Choose where each person can work.","Add a workplace","/access/places"],
      ["Connect an assistant","Choose the actions it can use and when access ends.","Connect an assistant","/access/assistants"]
    ]})})
  const granted=new Set((p?.grants??[]).flatMap(g=>data.roles.find(r=>r.id===g.role)?.can??[]))
  const permissions=ctx.contracts.actions.filter(a=>granted.has(a.needs))
  return shell(ctx,{title:'People',hint:rows.filter(p=>p.state==='active').length+' active · '+rows.filter(p=>p.state==='invited').length+' invited',selected:index,actions,
    body:html`${tools(search(q,'Name, role or place'),html`<select aria-label="Role" @change=${e=>filters({role:e.target.value,page:null})}>
      <option value="">All roles</option>${data.roles.map(r=>html`<option value=${r.id} ?selected=${q.get('role')===r.id}>${r.name}</option>`)}</select>`)}
      <div class="workspace"><div class="staff-list">${rows.map(row=>html`<a class=${p===row?'on':''} href=${'#'+base+row.id+(q.size?'?'+q:'')}>
        ${avatar(row.name)}<span>${row.name}<small>${row.role||row.state}</small></span>${row.state!=='active'?badge(row.state):nothing}</a>`)}</div>
      ${p?html`<section class="staff-grants"><h2>${p.name} ${badge(p.state)}</h2><p>${p.role} · ${p.places||'All places'}</p>
        ${tools(button('Check an action',()=>explain(ctx,data,p),'s'),p.active&&p.id!==ctx.user.id?button('Change role or places',()=>change(ctx,data,p),'s'):nothing)}
        ${grid({rows:permissions.map(a=>({...a,id:a.name,tool:a.name.split('.')[0]})),columns:[col('tool','Tool'),col('title','What the role allows'),col('places','Where',r=>flag(r.places)),col('kind','Action',r=>badge(flag(r.kind)))],
          caption:'Granted actions',size:35,query:q,open:r=>go('/access/actions/'+r.name)})}</section>
        ${panel('Access details',html`${line('ID',p.id)}${line('Phone',p.phone||'No number')}
          ${p.grants.map(g=>html`<h3>${data.role(g.role)}</h3>${line('Places',g.places.map(data.location).join(', ')||'All')}${line('Ends',g.until?.slice(0,10)||'No end date')}`)}
          <h3>Decisions that need someone else</h3>
          ${ctx.contracts.roles.never_together.filter(pair=>granted.has(pair.a)||granted.has(pair.b)).map(pair=>html`<p>${pair.how||'A different person must decide on '+pair.on+'.'}</p>`)}
          ${p.state==='left'?jump('/pay/people?final=1&pick='+encodeURIComponent(p.id),'Final pay','bt s'):jump('/access/reviews/first','Review access','bt s')} ${p.state!=='left'&&p.id!==ctx.user.id?jump(base+p.id+'/leaving','Leaving the company','bt s'):nothing}
          ${p.id===ctx.user.id&&ctx.config.passkeys?button('Manage passkeys',async()=>{const {passkeySettings}=await import('./passkeys.js');passkeySettings(ctx)},'s'):nothing}`)}`:nothing}</div>`})
}
export async function invite(ctx){
  const data=await directory(ctx)
  if(data.error)return data.error
  const example=ctx.demo?'Ann Njeri, +254712555731\nPeter Mugo, +254728555416':''
  const upload=async e=>{
    const file=e.target.files[0]
    if(!file)return
    try{
      let rows=await readSheet(file)
      if(rows[0]?.[0].toLowerCase()==='name')rows=rows.slice(1)
      document.querySelector('#invitations textarea').value=rows.map(row=>row.join('\t')).join('\n')
    }catch(e){notify(e.message)}
  }
  async function submit(e){
    e.preventDefault()
    try{
      const d=new FormData(e.currentTarget),choices=values(d,data)
      const people=parseDelimited(d.get('names')).map(([name,phone,email])=>({name:name.trim(),phone:phone?.trim(),...email?.trim()?{email:email.trim()}:{}}))
      const args={...choices,people}
      const preview=await ctx.act('access.invite',args,{dry_run:true})
      if(!preview.ok)return notify(preview.say)
      await ask(ctx,'Invite '+people.length+' people?',html`${line('Role',data.role(choices.role))}${line('Places',choices.places.map(data.location).join(', '))}
        ${people.map(p=>line(p.name,p.phone))}<p>${ctx.demo?'No messages leave this demo.':'Each person gets instructions to sign in with their phone.'}</p>`,'Send invitations','access.invite',args,r=>go(base+r.invited[0].id))
    }catch(e){notify(e.message)}
  }
  return shell(ctx,{title:'Invite people',selected:index,hint:'No password is sent',actions:[jump(index,'Cancel','bt'),html`<button class="bt p" form="invitations">Review invitations</button>`],body:html`
    <form id="invitations" class="access-form" @submit=${submit}><section><h2>Who</h2>
    ${note('Name, phone with country code, optional email. One person per line.','names',example)}
    <label class="field">Bring in a spreadsheet<input type="file" accept=".csv,.xlsx,.tsv" @change=${upload}></label>
    ${button('Download example',()=>download('invitations.csv',csv([['Name','Phone','Email'],['Ann Njeri','254712555731','']])),'s')}
    <h2>What they’ll do</h2>${grants(data,'hub_staff',[data.places[0]?.id])}</section>
    <aside><h2>Before sending</h2><p>Check the phone number, the role and the location for each new team member. Everyone on this list gets the same access.</p>
      <p>Invite different teams in separate batches. Set a last day for temporary staff.</p><button class="bt p">Review invitations</button></aside></form>`})
}
export async function leaving(ctx){
  const data=await directory(ctx)
  if(data.error)return data.error
  const p=data.people.find(p=>p.id===ctx.route.params.id)
  if(!p)return denied(ctx,'access.list_people','This person is outside your places.')
  const candidates=data.people.filter(r=>r.active&&r.id!==p.id)
  const close=()=>ask(ctx,'Close everything for '+p.name+'?',html`
    <p>Access ends now, including phone links, devices, keys and assistants. The last day is for final pay. The log keeps the person’s name.</p>
    ${input('last','Last working day',datePlus(ctx,ctx.demo?-6:0),'date')}
    ${select('to','Pass open work to',options(candidates),ctx.user.id)}
    ${check('confirm','I checked who will take over.',false,true)}`,'Close everything now','access.remove_person',d=>({person:p.id,last_day:d.get('last'),work_goes_to:d.get('to')}),base+p.id,{seen_version:p.version})
  if(ctx.route.key==='access/confirm-close')setTimeout(()=>{if(location.hash.startsWith('#/see/access/confirm-close'))close()},0)
  return shell(ctx,{title:p.name+' is leaving',selected:index,actions:[jump(base+p.id,'Cancel','bt'),button('Close everything now',close,'p','',!candidates.length||p.state==='left')],body:html`
    <div class="access-form"><section><h2>${p.name}</h2><p>${p.grants.map(g=>data.role(g.role)+' · '+g.places.map(data.location).join(', ')).join(' · ')}</p>
    ${[['Phone and laptop','Sign out on all devices'],['Access to places','End grants'],['Private links','Revoke immediately'],['Apps and assistants','Stop their keys'],['Open requests','Withdraw'],['Routes and open cases','Transfer to one person'],['Last pay','Send for a final count'],['Log','Keep the original author']].map(([a,b])=>line(a,b))}
    </section><aside><h2>Moving to another team?</h2><p>Keep this person’s account and replace their role or places.</p>${button('Change their role',()=>change(ctx,data,p))}</aside></div>`})
}
function placeForm(ctx,r){
  const area=typeof r?.area==='string'?JSON.parse(r.area||'{}'):r?.area
  return ask(ctx,r?'Edit '+r.name:'Add a place',html`${input('name','Name',r?.name)}${select('kind','Kind',['hub','depot','shop','office','van'],r?.kind)}
    ${input('area','Area',area?.name||'','text',false)}${input('lat','Latitude',r?.lat??'','number',false,{min:-90,max:90})}${input('lng','Longitude',r?.lng??'','number',false,{min:-180,max:180})}
    ${r?check('closed','Close this location'):nothing}`,'Save','access.change_place',d=>({name:d.get('name').trim(),kind:d.get('kind'),...r?{place:r.id,closed:d.has('closed')}:{},
      area:{name:d.get('area'),...d.get('lat')&&d.get('lng')?{lat:+d.get('lat'),lng:+d.get('lng')}:{}}}),null,r?{seen_version:r.version}:{})
}
export async function places(ctx){
  const res=await ctx.act('access.list_places')
  if(!res.ok)return denied(ctx,'access.list_places',res.say)
  const q=ctx.route.query,rows=res.result.filter(r=>includes(r,q.get('q')))
  const people=(await ctx.act('access.list_people')).result??[]
  const tile=()=>ask(ctx,'Map provider',html`<p>The owner can choose an HTTPS tile source with {z}, {x} and {y}. A blank address removes it.</p>
    ${input('url','Tile URL',ctx.firm.tiles?.url||'','text',false)}${input('credit','Attribution',ctx.firm.tiles?.credit||'','text',false)}`,'Save','access.set_map',d=>({url:d.get('url'),credit:d.get('credit')}))
  return shell(ctx,{title:'Places',hint:rows.length+' workplaces',actions:[ctx.demo?nothing:button('Map provider',tile),button('Add a place',()=>placeForm(ctx),'p')],body:html`
    ${tools(search(q,'Name or area'))}<div class="workspace"><div class="column">
    ${grid({rows,query:q,caption:'Workplaces',open:r=>placeForm(ctx,r),columns:[col('name','Place'),col('kind','Type',r=>flag(r.kind)),col('area','Area',r=>typeof r.area==='string'?JSON.parse(r.area||'{}')?.name:r.area?.name),
      col('staff','People',r=>people.filter(p=>p.grants.some(g=>g.places.includes(r.id))).length),col('id','ID')]})}
    </div><div class="work-map">${stopMap(ctx,rows,r=>placeForm(ctx,r))}</div></div>`})
}

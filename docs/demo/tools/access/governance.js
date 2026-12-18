import {html,button,nothing,notify,panel,line,metrics,badge,jump,download,csv} from '../../ui/view.js'
import {dialog} from '../../ui/dialog.js'
import {shell,denied} from '../../ui/shell.js'
import {grid} from '../../ui/table.js'
import {ask,check,select,input,note,tools,col,flag,perform,empty,datePlus} from '../../ui/forms.js'
import {money,cents} from '../../core/money.js'
import {go,filters} from '../../router.js'
import {directory,options,base} from './people.js'
const root='/access/roles/',reviewRoot='/access/reviews/'
const date=s=>s?.slice(0,16).replace('T',' ')||'Never'
const downloadJSON=(name,value)=>download(name+'.json',JSON.stringify(value,null,2),'application/json')
const label=s=>s.replaceAll('.',' · ').replaceAll('_',' ')
async function saveRole(ctx,r,form,staff){
  try{
    const d=new FormData(form)
    const can=Object.fromEntries(d.getAll('permission').map(k=>[k,true]))
    const limits={...r?.limits}
    for(const k of ['approve_money','cash_in_hand'])d.get(k)?limits[k]=cents(d.get(k)):delete limits[k]
    const changes=Object.keys(can).filter(p=>!r?.can.includes(p))
    const removed=r?.can.filter(p=>!can[p])||[]
    const draft=await perform(ctx,'access.draft_role',{...r?{role:r.id}:{name:d.get('name')},can,limits})
    if(!draft.ok)return notify(draft.say)
    const {checks,role,version}=draft.result
    const body=html`${line('People affected',staff.length)}<p>${staff.map(p=>p.name).join(', ')}</p>
      ${line('Added',changes.map(label).join(', ')||'None')}${line('Removed',removed.map(label).join(', ')||'None')}
      <h3>Permission checks</h3>${checks.map(c=>line(c.name,badge(c.ok?'Pass':'Blocked',c.ok?'id':'bad')))}`
    if(checks.some(c=>!c.ok))return dialog({title:'Resolve the blocked checks',body,yes:'Back to the role'})
    return ask(ctx,'Save this role?',body,'Save role','access.change_role',{role,version},()=>{go(root+role);ctx.refresh()})
  }catch(e){notify(e.message)}
}
export async function roles(ctx){
  const res=await ctx.act('access.list_roles')
  if(!res.ok)return denied(ctx,'access.list_roles',res.say)
  const list=res.result,id=ctx.route.params.id
  const r=id==='new'?null:list.find(r=>r.id===id)??list[0]
  const people=(await ctx.act('access.list_people')).result??[],members=id=>people.filter(p=>p.grants.some(g=>g.role===id))
  const staff=members(r?.id),q=ctx.route.query,compare=list.find(p=>p.id===q.get('with'))
  const permissions=Array.from(new Set(ctx.contracts.actions.filter(a=>!['link','anyone'].includes(a.places)).map(a=>a.needs))).sort()
  const editable=ctx.user.role==='owner'&&r?.id!=='owner'&&r?.where!=='own_records'
  const groups=Object.groupBy(permissions,p=>p.split('.')[0])
  const who=async perm=>{
    const action=ctx.contracts.actions.find(a=>a.needs===perm)
    const res=await ctx.act('access.who_can',{action:action.name})
    if(!res.ok)return notify(res.say)
    return dialog({title:action.title,body:html`<p>These people hold this permission. Place, record and amount limits still apply.</p>
      ${res.result.map(p=>line(p.name,jump(base+p.id,'Open')))}`,yes:'Done'})
  }
  return shell(ctx,{title:'Roles',selected:root+'hub_manager',hint:list.length+' roles',actions:[
    button('Open as a file',()=>downloadJSON('roles',list)),jump(root+'new','New role','bt'),
    editable?html`<button class="bt p" form="role-form">Review changes</button>`:nothing],body:html`
    <div class="workspace"><div class="staff-list">${list.map(s=>html`<a class=${s===r?'on':''} href=${'#'+root+s.id}><span>${s.name}
      <small>${flag(s.where)} · ${members(s.id).length} people</small></span>${s.draft?badge('Draft'):nothing}</a>`)}</div>
    <form class="role-form" id="role-form" @submit=${e=>{e.preventDefault();if(editable)saveRole(ctx,r,e.currentTarget,staff)}}>
      ${r?html`<h2>${r.name}</h2><p>${staff.length} people · ${flag(r.where)}</p>`:input('name','New role name')}
      ${!editable?html`<p class="mu">${ctx.user.role!=='owner'?'An owner can change staff roles.':'This role is managed separately.'}</p>`:nothing}
      <label class="field">Compare with<select @change=${e=>filters({with:e.target.value})}><option value="">Select a role</option>${list.filter(s=>s!==r).map(s=>html`<option value=${s.id} ?selected=${s===compare}>${s.name}</option>`)}</select></label>
      <fieldset ?disabled=${!editable} class="role-limits">${['approve_money','cash_in_hand'].map(k=>input(k,label(k)+' · '+ctx.firm.currency,r?.limits?.[k]!=null?r.limits[k]/100:'','number',false,{min:0,step:.01}))}</fieldset>
      ${Object.entries(groups).map(([tool,keys])=>html`<details ?open=${tool==='parcels'||!!compare}><summary>${tool} · ${keys.filter(k=>r?.can.includes(k)).length} of ${keys.length}</summary>
        ${keys.map(k=>html`<div class="perm-line"><label><input type="checkbox" name="permission" value=${k} .checked=${r?.can.includes(k)||false} ?disabled=${!editable}>${label(k.slice(tool.length+1))}</label>
          ${compare?badge(compare.can.includes(k)?'Yes':'No'):nothing}${button('Who can?',()=>who(k),'s n')}</div>`)}</details>`)}
      ${editable?html`<button class="bt p">Review changes</button>`:nothing}
    </form>${panel('People in this role',html`${staff.map(p=>line(jump(base+p.id,p.name),p.state||'active'))}<h3>Before saving</h3>
      <p>Permissions must exist, place limits must hold and people cannot approve their own work.</p>
      ${ctx.demo&&!editable&&ctx.user.role!=='owner'?button('View as owner',()=>ctx.as(ctx.directory.find(p=>p.role==='owner'&&p.company===ctx.user.company))):nothing}`)}</div>`})
}
async function limits(ctx){
  const res=await ctx.act('access.list_limits')
  if(!res.ok)return notify(res.say)
  const items=Object.entries(res.result)
  const choices=ctx.contracts.actions.filter(a=>a.asks_a_person&&!Object.hasOwn(res.result,a.name)&&a.name!=='access.answer')
  return ask(ctx,'Require a second person',html`<p>Amounts above these limits need another person’s yes. Enter amounts in ${ctx.firm.currency}.</p>
    ${items.map(([key,val])=>input(key,ctx.action(key)?.title||key,val/100,'number',true,{min:0,step:.01}))}
    ${select('more','Add another action',[['','No change'],...choices.map(a=>[a.name,a.title])])}${input('extra','New threshold','','number',false,{min:0,step:.01})}`,
    'Save limits','access.set_limits',d=>({limits:Object.fromEntries([...items.map(([k])=>[k,cents(d.get(k))]),...d.get('more')?[[d.get('more'),cents(d.get('extra'))]]:[]])}))
}
function answer(ctx,r,yes){
  const title=ctx.action(r.action)?.title??r.action
  return ask(ctx,(yes?'Approve':'Decline')+' this request?',html`<p>${title} · ${r.author}</p>
    ${r.amount?line('Amount',ctx.firm.currency+' '+money(r.amount,true)):nothing}<p>${r.note}</p>
    ${note('Your reply','note','',!yes)}`,yes?'Approve now':'Decline','access.answer',d=>({request:r.id,yes,note:d.get('note')}))
}
export async function approvals(ctx){
  const res=await ctx.act('access.list_approvals')
  if(!res.ok)return denied(ctx,'access.list_approvals',res.say)
  const q=ctx.route.query,waiting=res.result.filter(r=>r.state==='waiting')
  const answered=res.result.filter(r=>r.state!=='waiting')
  const rows=q.has('past')?answered:waiting
  const r=rows.find(r=>r.id===q.get('request'))??rows[0]
  const own=r?.asked_by===ctx.user.id
  const title=r=>(r.kind==='grant'?'Access to ':'')+(ctx.action(r.action)?.title||r.action)
  return shell(ctx,{title:'Approvals',hint:waiting.length+' waiting',actions:[button('Change limits',()=>limits(ctx))],body:html`
    ${tools(button('Waiting · '+waiting.length,()=>filters({past:null,request:null,page:null}),!q.has('past')?'p s':'s'),
      button('Answered · '+answered.length,()=>filters({past:1,request:null,page:null}),q.has('past')?'p s':'s'))}
    <div class="workspace">${grid({rows,query:q,selected:r?.id,open:r=>filters({request:r.id}),caption:'Approval requests',
      columns:[col('action','What',title),col('author','Asked by'),col('amount',ctx.firm.currency,r=>r.amount?money(r.amount,true):''),col('at','Asked',r=>date(r.at)),col('until','Until',r=>date(r.until)),col('state','State',r=>badge(r.state))]})}
      ${r?panel(title(r),html`${line('Asked by',r.author||r.asked_by)}${r.assistant?line('Assistant',r.assistant):nothing}
        ${line('Expires',date(r.until)+' UTC')}${r.grant_until?line('Access ends',date(r.grant_until)):nothing}${r.place?line('Place',r.place):nothing}
        <p>${r.note}</p>${r.input?html`<pre class="rule-sql">${JSON.stringify(r.input,null,2)}</pre>`:nothing}
        ${r.state==='waiting'?html`<p>${own&&!r.assistant?'Someone else has to decide your request.':r.assistant?'Assistant requests expire after 15 minutes.':'Check the details before approving.'}</p>
          ${!own||r.assistant?[button('Decline',()=>answer(ctx,r,false)),button('Approve',()=>answer(ctx,r,true),'p')]:nothing}
          ${own?button('Take it back',()=>ask(ctx,'Withdraw this request?',title(r),'Withdraw','access.take_back',{request:r.id})):nothing}`:html`<p>${r.answer}</p>${line('Decision',r.state)}`}`):nothing}</div>`})
}
async function start(ctx){
  const data=await directory(ctx)
  if(data.error)return notify('You need permission to see people.')
  return ask(ctx,'Start an access review',html`${select('group','Review',[['everyone','Everyone'],...data.roles.map(r=>['role/'+r.id,r.name]),...data.places.map(p=>['place/'+p.id,p.name])])}
    ${input('due','Due',datePlus(ctx,14),'date')}<p>Unused for 60 days starts as a suggestion to take access away. You decide each grant.</p>`,
    'Start review','access.start_review',d=>{const [who,target]=d.get('group').split('/');return {who,due:d.get('due'),...target?{target}:{}}},r=>go(reviewRoot+r.id))
}
export async function reviews(ctx){
  const res=await ctx.act('access.list_reviews')
  if(!res.ok)return denied(ctx,'access.list_reviews',res.say)
  const q=ctx.route.query,list=res.result
  const review=list.find(r=>r.id===ctx.route.params.id)??list[0]
  const rows=review?.items??[],pending=rows.filter(r=>!r.decided_at),r=rows.find(r=>r.id===q.get('item'))??pending[0]??rows[0]
  const decide=keep=>ask(ctx,keep?'Keep this access?':'Take away this access?',html`${line('Person',r.name)}${line('Role',ctx.roleName(r.role))}
    <p>${keep?'This grant stays in place.':'This signs them out, stops their keys and removes this grant.'}</p>${note('Review note','note','',false)}`,
    keep?'Keep':'Remove grant','access.review',d=>({item:r.id,keep,note:d.get('note')}),()=>{filters({item:null});ctx.refresh()})
  const save=()=>download('review.csv',csv([['Person','Role','Place','Last active','Keep','Decided by','Decided at','Note'],...rows.map(r=>[r.name,r.role,r.place,r.last_used_at,r.keep,r.decided_by,r.decided_at,r.note])]))
  return shell(ctx,{title:'Access review',selected:reviewRoot+'first',hint:review?'Due '+review.due_on:'',actions:[review?button('Download record',save):nothing,button('Start a review',()=>start(ctx),'p')],
    body:!review?empty('Review your team’s access','Go through each active grant and decide what people still need.',button('Start a review',()=>start(ctx),'p')):html`
    ${metrics([['Reviewed',rows.length-pending.length,'of '+rows.length],['Still to review',pending.length],['Unused for 60 days',pending.filter(r=>!r.suggest_keep).length],['Removed',rows.filter(r=>r.decided_at&&!r.keep).length]])}
    ${tools(html`<select aria-label="Review" @change=${e=>go(reviewRoot+e.target.value)}>${list.map(v=>html`<option value=${v.id} ?selected=${review===v}>${v.about} · ${v.due_on}</option>`)}</select>`)}
    <div class="workspace">${grid({rows,query:q,selected:r?.id,open:r=>filters({item:r.id}),caption:'Review access',columns:[
      col('name','Person'),col('role','Role',r=>ctx.roleName(r.role)),col('place','Place',r=>r.place||'All'),col('last_used_at','Last active',r=>date(r.last_used_at)),
      col('suggest_keep','Suggestion',r=>r.suggest_keep?'Keep':'Take away'),col('decided_at','Decision',r=>r.decided_at?badge(r.keep?'Kept':'Removed'):'Waiting')]})}
      ${r?panel(r.name,html`${line('Role',ctx.roleName(r.role))}${line('Last active',date(r.last_used_at))}
        <p>${r.suggest_keep?'Recent activity was recorded.':'No activity in the last 60 days. Ask whether this work has moved.'}</p>
        ${r.decided_at?line('Decision',r.keep?'Kept':'Removed'):[button('Keep',()=>decide(true)),button('Take away',()=>decide(false),'p')]}
        ${jump(base+r.person,'Open person','bt s')} ${jump(base+r.person+'/leaving','Close all access','bt s')}`):nothing}</div>`})
}

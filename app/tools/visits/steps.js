import {html,render,button,notify,badge,jump,line,panel,nothing} from '../../ui/view.js'
import {shell,denied} from '../../ui/shell.js'
import {grid} from '../../ui/table.js'
import {dialog} from '../../ui/dialog.js'
import {ask,input,check,select,note,tools,col,num,empty,datePlus} from '../../ui/forms.js'
import {go,filters} from '../../router.js'
import {marker} from '../../ui/camera.js'
import {cachedPage} from '../../core/outbox.js'
import {checkSteps,productCount} from './rules.js'
import {reject} from './team.js'

const root='/visits/steps'
const types=['choice','text','number','photo','yes']
function editor(ctx,versions){
  const id=ctx.route.params.id,q=ctx.route.query
  const current=versions.find(r=>r.number===Number(q.get('version')))??versions.at(-1)
  const currentDay=datePlus(ctx),fresh=id==='new'
  const title=current?.name??'New visit'
  const initial=current?.steps??[{id:'open',type:'choice',label:'Is the shop open?',must:true}]
  let steps=structuredClone(initial)
  const form=document.createElement('form')
  form.className='column'
  function snapshot(){
    const d=new FormData(form)
    const next=steps.map((s,i)=>({...s,label:d.get('label'+i),type:d.get('type'+i),must:d.has('must'+i)}))
    return {name:d.get('name'),describe:d.get('describe'),minutes:Number(d.get('minutes')),steps:next,...fresh?{}:{kind:id}}
  }
  function redraw(){
    const target=form.querySelector('.v-fields')
    const move=(i,n)=>{
      steps=snapshot().steps
      if(n===0)steps.splice(i,1)
      else [steps[i],steps[i+n]]=[steps[i+n],steps[i]]
      redraw()
    }
    render(html`${steps.map((s,i)=>html`<div class="v-step"><b>${i+1}</b>${input('label'+i,'Step',s.label)}
      <select aria-label="Answer type" name=${'type'+i}>${types.map(t=>html`<option ?selected=${t===s.type}>${t}</option>`)}</select>
      ${check('must'+i,'Must',s.must)}${button('↑',()=>move(i,-1),'s','',!i)}${button('↓',()=>move(i,1),'s','',i===steps.length-1)}${button('Remove',()=>move(i,0),'s')} </div>`)}`,target)
    preview()
  }
  function preview(){
    const options=snapshot()
    render(html`<h3>${options.name}</h3><p>${options.minutes} minutes</p>${options.steps.map((s,i)=>html`<div class="kv"><span>${i+1}. ${s.label}${s.must?' *':''}</span><b>${s.type}</b></div>`)}`,form.querySelector('.v-preview'))
  }
  function add(){
    steps=snapshot().steps
    steps.push({id:'step-'+crypto.randomUUID().slice(0,8),label:'',type:'text',must:true})
    redraw()
  }
  function describe(){
    const {describe}=snapshot()
    const labels=describe.split(/[\n.]/).map(t=>t.trim()).filter(Boolean)
    if(!labels.length)return notify('Describe the steps, one per line.')
    steps=labels.map((label,i)=>({id:'step-'+i,label,type:/photo|picture/i.test(label)?'photo':/count|quantity/i.test(label)?'number':'text',must:true}))
    redraw()
  }
  async function save(){
    if(!form.reportValidity())return
    const data=snapshot()
    try{checkSteps(data.steps)}catch(error){return notify(error.message)}
    const res=await ctx.act('visits.draft_steps',data,{once:crypto.randomUUID()})
    if(!res.ok)return notify(res.say)
    notify('Saved version '+res.result.number)
    go(root+'/'+res.result.kind+'?version='+res.result.number)
  }
  async function publish(){
    if(JSON.stringify(snapshot().steps)!==JSON.stringify(initial))return notify('Save the changes as a draft first.')
    return ask(ctx,'Publish version '+current.number+'?',html`<p>Phones will get the new steps at the next connection. Visits already started keep their earlier steps.</p>
      ${line('Steps',current.steps.length)}${line('Minutes in shop',current.minutes)}${input('from','First day',current.from>=currentDay?current.from:currentDay,'date',true,{min:currentDay})}${jump('/visits/routes','Even out the routes','bt')}`,
      'Publish version '+current.number,'visits.publish',d=>({kind:id,version:current.number,from:d.get('from')}),root)
  }
  form.onsubmit=e=>{e.preventDefault();save()}
  render(html`<div class="workspace"><div class="scroll">
    <div class="field-grid">${input('name','Kind of visit',title)}${input('minutes','Minutes in shop',current?.minutes??7,'number',true,{min:1,max:20,step:1})}</div>
    <div class="pad">${note('Describe the visit or paste a checklist','describe',current?.description??'',false)}${button('Replace steps from description',describe,'s')}</div>
    <div class="v-fields"></div>${tools(button('Add a step',add))}</div>
    ${panel('Phone preview',html`<section class="v-preview"></section>${ctx.demo?jump('/v/example-visit','Open the live phone route','bt'):nothing}`)}</div>`,form)
  redraw()
  form.oninput=preview
  if(ctx.route.key.endsWith('confirm-publish')&&current)setTimeout(()=>{if(form.isConnected)publish()},0)
  return shell(ctx,{title,selected:root,actions:[jump(root,'All steps','bt'),button('Save draft',save),current?.state==='draft'?button('Publish version '+current.number,publish,'p'):nothing],body:html`
    ${tools(...versions.map(v=>button('Version '+v.number+' · '+v.state,()=>filters({version:v.number}),current===v?'p s':'s')))}${form}`})
}
export async function stepsPage(ctx){
  const id=ctx.route.key==='visits/steps-list'?null:ctx.route.params.id
  const req=await ctx.act('visits.list_steps',id?{kind:id}:{})
  if(!req.ok)return denied(ctx,'visits.list_steps',req.say)
  const data=req.result.sort((a,b)=>a.number-b.number)
  if(id)return editor(ctx,data)
  const rows=[...new Map(data.map(r=>[r.kind,r])).values()]
  const columns=[col('name','Visit'),col('steps','Time in shop',r=>html`<div class="vis-day">${r.steps.map(s=>html`<i class=${s.must?'done':''} style=${'flex:'+(s.type==='photo'?3:1)} title=${s.label}></i>`)}</div>`),col('minutes','Minutes'),col('used','Used by'),col('count','This week'),col('finished','Finished'),col('state','State',r=>badge('Version '+r.number+' · '+r.state))]
  return shell(ctx,{title:'Visit steps',hint:rows.length+' kinds of visit',actions:[jump(root+'/new','New kind of visit','bt p')],body:grid({rows,columns,query:ctx.route.query,caption:'Kinds of visit',roomy:true,open:r=>go(root+'/'+encodeURIComponent(r.kind))})})
}
const objectUrls=[]
const photoURL=async(ctx,r)=>{
  if(ctx.demo&&r.file.startsWith('data/photos/'))return r.file
  const blob=ctx.demo?await cachedPage('photo:'+r.file):await ctx.readFile(r.file)
  if(!blob)return null
  const url=URL.createObjectURL(blob)
  objectUrls.push(url);return url
}
export async function photosPage(ctx){
  while(objectUrls.length)URL.revokeObjectURL(objectUrls.pop())
  const q=ctx.route.query,res=await ctx.act('visits.find_photos',{odd:q.has('odd')})
  if(!res.ok)return denied(ctx,'visits.find_photos',res.say)
  const rows=res.result.filter(r=>r.state==='new'&&(!q.has('area')||r.area===q.get('area')))
  const idx=Math.max(0,rows.findIndex(r=>r.id===q.get('photo'))),r=rows[idx]
  const move=n=>filters({photo:rows[(idx+n+rows.length)%rows.length]?.id})
  const controls=[button('Back',()=>move(-1),'','',!idx),button('Next',()=>move(1),'','',idx===rows.length-1)]
  const bar=tools(button(q.has('odd')?'All reasons':'Flagged only',()=>filters({odd:q.has('odd')?null:1,photo:null}),'s'),
    html`<label>Area <select @change=${e=>filters({area:e.target.value,photo:null})}><option value="">All</option>${[...new Set(res.result.map(p=>p.area))].map(a=>html`<option ?selected=${a===q.get('area')}>${a}</option>`)}</select></label>`)
  if(!r)return shell(ctx,{title:'Photo review',body:html`${bar}${empty('No photos waiting','New visits with photos will appear here.')}`})
  const url=await photoURL(ctx,r).catch(()=>null),marks=structuredClone(r.marks)
  const update=()=>{document.getElementById('new-count').textContent=productCount(marks)}
  const decide=result=>ask(ctx,result==='accept'?'Accept this count?':result==='fix_count'?'Use the marks as the count?':'Ask for a new photo?',html`
    ${line('Person’s count',r.counted)}${line('Product marks',productCount(marks))}${note('Note for the person','note','',result==='new_photo')}`,'Save decision','visits.review_photo',d=>({photo:r.id,marks,result,note:d.get('note')}))
  return shell(ctx,{title:'Photo review',hint:rows.length+' waiting',actions:controls,body:html`${bar}
    <div class="workspace"><aside class="visit-list proofs">${rows.map(p=>html`<a href=${'#/visits/photos?'+new URLSearchParams({...Object.fromEntries(q),photo:p.id})} class=${p===r?'on':''}>
      ${ctx.demo&&p.file.startsWith('data/photos/')?html`<img src=${p.file} alt="" loading="lazy">`:badge('View')}<span><b>${p.name}</b><small>${p.area}</small>${p.reason}</span></a>`)}</aside>
    <div class="column visit-review">
      <header class="bh"><b>${r.name}</b><span class="muted">${r.day} · ${r.area}</span></header>
      ${url?marker(url,marks,update):'This photo is unavailable.'}
      ${ctx.demo?html`<div class="bh"><b>Other photos to review</b></div><nav aria-label="Review more photos">${rows.filter(p=>p!==r&&p.file.startsWith('data/photos/')).slice(0,6).map(p=>html`
        <a href=${'#/visits/photos?'+new URLSearchParams({...Object.fromEntries(q),photo:p.id})}><img src=${p.file} alt=""><small>${p.name}</small></a>`)}</nav>`:nothing}
    </div>
    ${panel(r.name,html`<p>${r.area} · ${r.day}</p>${badge(r.reason,'ho')}
      ${line('Counted',r.counted)}${line('Suggested',r.suggested??'None')}${line('Last visit',r.previous??'None')}${line('Product marks',html`<b id="new-count">${productCount(marks)}</b>`)}
      <p>Tap to add or remove marks. The product count leaves out racks and rival strips. Your changes need confirmation.</p>
      ${button('Accept count',()=>decide('accept'),'p','',!url)} ${button('Use marked count',()=>decide('fix_count'),'','',!url)}
      ${button('Ask for new photo',()=>decide('new_photo'))} ${button('Reject visit',()=>reject(ctx,r.visit),'bad')}`)}</div>`})
}

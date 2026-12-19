import {exampleLocation} from '../../ui/location.js'
import {html,button,jump,iconButton,notify,nothing,line,badge} from '../../ui/view.js'
import {input,note,select,datePlus} from '../../ui/forms.js'
import {dialog} from '../../ui/dialog.js'
import {camera,photoPrint,marker} from '../../ui/camera.js'
import {exampleMarks,productCount} from './rules.js'
import {go} from '../../router.js'
import {money} from '../../core/money.js'
import {distance} from '../../rules/routes.js'
import {cachedPage,savePage,forgetPage,enqueue,drain,waiting} from '../../core/outbox.js'

const now=ctx=>ctx.demo?ctx.now:new Date().toISOString()
function screen(title,back,body,footer){
  return html`<div class="phone-stage"><main data-tool="visits" class="ph rider visit-phone"><div class="hd">
    ${back?iconButton('left','Back',()=>go(back)):nothing}<h1>${title}</h1></div><div class="bd">${body}</div>${footer}</main></div>`
}
const foot=(text,click,step='')=>html`<div class="visit-bottom">${button(text,click,'p')}${step}</div>`
const geo=async(ctx,s)=>{
  if(ctx.demo)return {lat:s.lat+.00011,lng:s.lng,accuracy_m:10}
  return new Promise(resolve=>{
    if(!navigator.geolocation)return resolve({accuracy_m:9999})
    navigator.geolocation.getCurrentPosition(({coords})=>resolve({lat:coords.latitude,lng:coords.longitude,accuracy_m:coords.accuracy}),()=>resolve({accuracy_m:9999}),{timeout:10000,maximumAge:0,enableHighAccuracy:true})
  })
}
async function phoneForm(ctx,key,shop){
  const kind=shop?'change_ticket':'ask_leave'
  const res=await dialog({title:shop?'Tell the team':'Ask for leave',yes:'Save and send',body:shop?note('What needs fixing?','text'):html`
    ${select('kind','Why',['holiday','sick','family','other'])}${input('from','From',datePlus(ctx,1),'date')}${input('to','To',datePlus(ctx,1),'date')}${note('Note','note','',false)}`,
    submit:async d=>{
      if(!shop&&d.get('from')>d.get('to'))throw Error('Check the end date.')
      await enqueue(key,'visits.'+kind,{...Object.fromEntries(d),...shop?{shop:shop.id,kind:'Shop issue'}:{}})
      return true
    }})
  if(res){const r=await drain(ctx,key);notify(r.say??(r.ok?'Sent':'Saved on this phone.'));ctx.refresh()}
}
function checkin(ctx,shop,key,base){
  const onNext=async()=>{
    const form=document.querySelector('#checkin')
    if(!form.reportValidity())return
    const d=new FormData(form)
    const open=d.get('open')
    const start=shop.started??now(ctx)
    if(!shop.started){
      const place=await geo(ctx,shop)
      place.why=d.get('why')
      const metres=place.lat!=null&&shop.lat!=null?Math.round(distance(shop,place)):null
      if(place.accuracy_m>50||metres>100)notify('Location marked for review. You can continue.')
      await enqueue(key,'visits.check_in',{shop:shop.id,version:shop.step_version,at:start,open,place})
      const res=await drain(ctx,key)
      if(res.say){notify(res.say);return}
    }
    go(open==='open'?base+'/shops/'+shop.id+'/photo':base+'/waiting')
  }
  return screen('Check in',base,html`${exampleLocation(ctx,'visit')}<h2>${shop.name}</h2><p>${shop.owner} · ${shop.phone}</p>
    <p>${shop.address}</p>${badge(ctx.demo?'12 m away':'Location read once when you check in')}
    <form id="checkin"><fieldset><legend>Is the shop open?</legend>${[['open','Open'],['closed_today','Closed today'],['closed_for_good','Closed for good']].map(([id,title])=>html`<label class="option">
    <input type="radio" name="open" value=${id} ?checked=${id==='open'} ?disabled=${!!shop.started&&id!=='open'}>${title}</label>`)}</fieldset>
    ${note('Location note, if needed','why','',false)}</form>
    ${ctx.demo?html`<h2>Last time, 4 Dec</h2><p>24 of our strips, rack full. Asked for more 3-in-1 coffee.</p>`:nothing}
    ${button('Tell the team',()=>phoneForm(ctx,key,shop))}`,foot(shop.started?'Continue visit':'Next',onNext,'1 of '+shop.steps.length))
}
const previewUrls=[]
function asUrl(blob){
  const url=URL.createObjectURL(blob);previewUrls.push(url)
  return url
}
async function visitPage(ctx,shop,key,base){
  const back=base+'/shops/'+shop.id
  if(!shop.started&&!ctx.route.seeing)return checkin(ctx,shop,key,base)
  const draftId=key+'-'+shop.id+'-'+shop.step_version
  const draft=await cachedPage(draftId)??{answers:ctx.demo?{open:'open',stock:24,strips:11,rack:3,rival:22}:{open:'open'},photos:{}}
  const persist=()=>savePage(draftId,draft)
  const pictures=[]
  for(const step of shop.steps.filter(s=>s.type==='photo')){
    let photo=draft.photos[step.id]
    if(!photo&&ctx.demo){
      const file='data/photos/photo-01.jpg'
      photo=draft.photos[step.id]={file,live:true,step:step.id,print:await photoPrint(await (await fetch(file)).blob()),marks:exampleMarks(11)}
    }
    const capture=async()=>{
      try{
        const blob=await camera()
        if(!blob)return
        const file=crypto.randomUUID()
        await savePage('photo:'+file,blob)
        draft.photos[step.id]={file,live:true,step:step.id,print:await photoPrint(blob),marks:[]}
        await persist();ctx.refresh()
      }catch{notify('Allow the camera on this page and try again. Your counts are saved.')}
    }
    const url=photo?.file.startsWith('data/photos/')?photo.file:photo?asUrl(await cachedPage('photo:'+photo.file)):null
    let tag='Our strips'
    function update(marks,changed){
      const label=document.getElementById('marks-'+step.id)
      if(label)label.textContent=marks.length+' marks'
      for(const [type,id] of [['Our strips','strips'],['Our rack','rack'],['Rival strips','rival']]){
        if(type!==changed)continue
        const n=marks.filter(m=>m.tag===type).length
        const input=document.getElementById('count-'+id)
        if(input){input.value=n;draft.answers[id]=n}
      }
      persist()
    }
    pictures.push(html`<section class="visit-picture">${url?marker(url,photo.marks,update,()=>tag):nothing}
      ${photo?html`<div class="mark-choices"><select aria-label="What to mark" @change=${e=>{tag=e.target.value}}><option>Our strips</option><option>Our rack</option><option>Rival strips</option></select>
      <span id=${'marks-'+step.id}>${photo.marks.length} marks</span>${button('Retake',capture,'s')}</div>`:button('Take '+step.label,capture,'p')}</section>`)
  }
  function change(id,n){
    const el=document.getElementById('count-'+id)
    el.value=Math.max(0,(Number(el.value)||0)+n)
    draft.answers[id]=Number(el.value);persist()
  }
  const fields=shop.steps.filter(s=>s.type!=='photo'&&s.id!=='open').map(s=>s.type==='number'?html`<div class="visit-count"><label for=${'count-'+s.id}>${s.label}</label>
    ${button('−',()=>change(s.id,-1))}<input id=${'count-'+s.id} name=${s.id} type="number" min="0" step="1" inputmode="numeric" .value=${String(draft.answers[s.id]??'')} ?required=${s.must}>${button('+',()=>change(s.id,1))}</div>`:
    s.type==='yes'||s.type==='choice'?select(s.id,s.label,['Yes','No'],draft.answers[s.id]):input(s.id,s.label,draft.answers[s.id],'text',s.must))
  const save=async()=>{
    const form=document.getElementById('visit')
    if(!form.reportValidity())return
    if(shop.steps.some(s=>s.must&&s.type==='photo'&&!draft.photos[s.id]))return notify('Take the required photo first.')
    const answers={...draft.answers,...Object.fromEntries(new FormData(form))}
    for(const step of shop.steps)if(step.type==='number'&&answers[step.id]!=null)answers[step.id]=Number(answers[step.id])
    const photos=Object.values(draft.photos).map(p=>({...p,counted:Number.isSafeInteger(answers.strips)?answers.strips:productCount(p.marks)}))
    const started=shop.started??now(ctx)
    if(!shop.started)await enqueue(key,'visits.check_in',{shop:shop.id,version:shop.step_version,place:await geo(ctx,shop),at:started,open:'open'})
    await enqueue(key,'visits.save_visit',{shop:shop.id,kind:shop.kind,version:shop.step_version,started,ended:now(ctx),answers,photos})
    await forgetPage(draftId)
    const res=await drain(ctx,key)
    if(res.say)notify(res.say)
    go(base+'/waiting')
  }
  return screen(pictures.length?'Photo of our display':shop.name,back,html`${pictures}<form id="visit" @input=${e=>{const el=e.target;if(el.name){draft.answers[el.name]=el.value;persist()}}}>${fields}</form>
    <p>Tap the photo to mark an item. Tap a mark to remove it. Your count is the one that gets saved.</p>${button('Tell the team',()=>phoneForm(ctx,key,shop))}`,foot('Looks right, save visit',save,shop.steps.length+' steps'))
}
export async function mobile(ctx){
  while(previewUrls.length)URL.revokeObjectURL(previewUrls.pop())
  const {token,id}=ctx.route.params,key='visit:'+token,base='/v/'+encodeURIComponent(token)
  let route=await cachedPage(key)
  if(navigator.onLine){
    const result=await drain(ctx,key)
    if(result.say)notify(result.say)
    const res=await ctx.act('visits.list_routes').catch(()=>null)
    if(res?.ok&&res.result.routes[0]){
      route=res.result.routes[0];await savePage(key,route)
    }else if(['not_found','not_allowed','too_late'].includes(res?.code)){await forgetPage(key);return screen('This route has ended',null,'Ask your supervisor for a new link.')}
  }
  if(!route)return screen('No connection',null,'Open the link once with a signal to save your shops.')
  const jobs=await waiting(key)
  for(const job of jobs){
    const s=route.stops.find(r=>r.id===job.input.shop)
    if(!s)continue
    if(job.name==='visits.check_in'){
      s.started=job.input.at
      if(job.input.open!=='open')s.state='missed'
    }
    if(job.name==='visits.save_visit')s.state='done'
  }
  const path=ctx.route.key,remaining=route.stops.filter(s=>s.state==='planned'),next=remaining[0]
  const shop=remaining.find(s=>s.id===id)??(ctx.route.seeing?next:null)
  if(shop&&path.endsWith('check-in'))return checkin(ctx,shop,key,base)
  if(shop&&path.endsWith('photo'))return visitPage(ctx,shop,key,base)
  const goNext=()=>go(next?base+'/shops/'+next.id:base)
  if(path.endsWith('saved')){
    const saved=route.stops.filter(r=>r.state!=='planned'||r.started).reverse()
    return screen('Saved on this phone',base,html`<h2>${jobs.length} waiting</h2><p>Open this page with a signal to send any waiting visits.</p>
      ${saved.map(s=>line(s.name,jobs.some(j=>j.input.shop===s.id)?badge('Waiting','ho'):badge('Sent','ok')))}
      ${button('Send now',ctx.refresh)} ${button('Ask for leave',()=>phoneForm(ctx,key))}`,foot(next?'Next shop':'Today',goNext))
  }
  return screen('Today',null,html`<h2>${route.name}</h2><p>${route.day} · ${route.stops.length} shops · ${route.km} km</p>
    <div class="sync">${route.stops.length-remaining.length} done ${jump(base+'/waiting',jobs.length+' waiting','bt s')}</div>
    ${remaining.map(s=>html`<a class="v-stop" href=${'#'+base+'/shops/'+s.id}><span>${route.stops.indexOf(s)+1}</span><div><b>${s.name}</b><small>${s.address}</small></div>
      ${s.owes?badge('Owes '+ctx.firm.currency+' '+money(s.owes),'ho'):s.status&&s.status!=='Seen'?badge(s.status):nothing}</a>`)}
    ${button('Ask for leave',()=>phoneForm(ctx,key))}`,foot(next?(next.started?'Continue ':'Start ')+next.name:'Saved visits',next?goNext:()=>go(base+'/waiting')))
}

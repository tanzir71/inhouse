import {html,nothing,button,render,notify} from '../ui/view.js'
import {go} from '../router.js'

let page,controller
const api=()=>window.toolManager?.registerTool?window.toolManager:document.modelContext
const via='browser_tool'
export function leaveTools(){
  controller?.abort()
  controller=null
}
function safe(value,key=''){
  if(/(?:secret|password|hash|link|token|starter|signature|before|after|body|input|file|account|credential|csrf|session|passkey|mobile_money|directory|payment_reference|evidence)/i.test(key))return 'hidden'
  if(Array.isArray(value))return value.map(v=>safe(v,key))
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,safe(v,k)]))
  if(typeof value!=='string')return value
  if(/(?:name|phone|recipient|address|street|landmark|held_by|owner|author|email|says|customer|contact)/i.test(key))return 'hidden'
  if(/(?:note|event|why|reason|area|instructions|info|text|title|question|reply|message|contents|description|label|their_number|details|comment)/i.test(key))return {from_outside:value}
  return value
}
const ids=(result,input)=>new Set([result?.id,result?.code,...(result?.runs??[]).map(r=>r.id),...(result?.added??[]).map(r=>r.id),
  ...Object.values(input).flat().filter(v=>typeof v==='string')].filter(Boolean))
function outline(state){
  document.querySelectorAll('[data-record]').forEach(el=>{
    const id=el.dataset.record
    const marked=state.changes.has(id)
    el.classList.toggle('assistant-change',marked)
    if(!marked)return
    const read=()=>{state.changes.delete(id);el.classList.remove('assistant-change')}
    el.addEventListener('focusin',read,{once:true})
    el.addEventListener('click',read,{once:true})
  })
}
async function withdraw(ctx,request){
  const reply=ctx.user.merchant?await ctx.act('parcels.answer_shop_request',{request,yes:false},{confirm:true}):await ctx.act('access.take_back',{request})
  if(!reply.ok)notify('Check the request in Approvals. '+reply.say)
}
async function end(ctx,state,cancel){
  state.ended=true
  state.cancel=cancel
  leaveTools()
  draw(ctx,state)
  if(cancel)for(const request of state.requests)await withdraw(ctx,request)
  if(state===page&&ctx.route.key==='parcels/runs-assistant')go('/parcels/runs')
  else if(state===page)await ctx.refresh()
  notify(cancel?'Assistant stopped. Saved changes are in the log.':'You have control. Saved changes are in the log.')
}
function draw(ctx,state){
  if(page!==state)return
  const host=document.getElementById('assistant')
  if(!host)return
  outline(state)
  if(state.ended||!state.message){render(nothing,host);return}
  const waiting=state.requests.size
  const sample=state.sample
  const example=(name,input)=>execute(ctx,state,ctx.action('parcels.'+name),input)
  const plan={hub:'kilimani',leaves_at:'17:00',back_by:'21:00',max_parcels:14}
  render(html`<div class="assistant-strip">
    <div><b>Assistant is on this page</b><span role="status">${state.message}</span></div>
    ${!state.busy&&sample&&!waiting?(sample==='preview'?button('Preview runs',()=>example('plan_run',{...plan,dry_run:true}),'s'):
      sample==='apply'?button('Use this plan',()=>example('plan_run',{...plan,dry_run:false}),'p s'):
      button('Ask to send',()=>example('send_runs',{runs:state.runs}),'p s')):nothing}
    ${waiting?html`<a class="bt s" href=${(ctx.user.merchant?'#/m/connect':'#/access/approvals')+'?request='+[...state.requests].at(-1)}>View request</a>`:nothing}
    ${button('Take over',()=>end(ctx,state,false),'s')}${button('Stop',()=>end(ctx,state,true),'s')}
  </div>`,host)
}
async function execute(ctx,state,action,values){
  if(state!==page||state.ended||state.busy||!state.allowed.has(action?.name))return {ok:false,code:'not_allowed'}
  state.busy=true
  state.message=action.title+'…'
  draw(ctx,state)
  try{
    const input=structuredClone(values??{})
    const dry_run=input.dry_run??action.input.properties.dry_run?.default??(!!ctx.user.merchant&&action.kind!=='read')
    if(!action.input.properties.dry_run)delete input.dry_run
    const once=input.once
    delete input.once
    if(ctx.demo&&input.hub?.toLowerCase()==='kilimani')input.hub='kilimani'
    const reply=await ctx.act(action.name,input,{via,dry_run,once})
    if(state.ended||state!==page){
      if(state.cancel&&reply.code==='waiting')await withdraw(ctx,reply.request)
      return {ok:false,code:'stopped'}
    }
    state.message=reply.ok?action.title+(dry_run?' · preview only':''):reply.say
    if(reply.code==='waiting'){
      state.requests.add(reply.request)
      state.message='Waiting for a person to confirm. Nothing sent.'
    }
    if(reply.ok&&action.name==='parcels.plan_run'){
      const result=dry_run?reply.result.preview:reply.result
      state.runs=result.runs.map(r=>r.id)
      state.message=(dry_run?'Previewed ':'Planned ')+result.runs.length+' runs. '+result.left.length+' left at the hub. Nothing sent.'
      if(state.sample&&result.runs.length)state.sample=dry_run?'apply':'send'
    }
    if(reply.ok&&!dry_run&&action.kind!=='read'){
      for(const id of ids(reply.result,input))state.changes.add(id)
      await ctx.refresh()
    }
    const output=ctx.demo?safe(reply):reply
    if(reply.code==='waiting')output.link=new URL(reply.link,location.href).href
    return output
  }catch{
    state.message='The connection was interrupted. Check the log before retrying.'
    return {ok:false,code:'interrupted',say:state.message}
  }finally{
    state.busy=false
    draw(ctx,state)
  }
}
export async function pageTools(ctx,allowed){
  leaveTools()
  const special=ctx.demo&&ctx.route.key==='parcels/runs-assistant'
  const key=ctx.user?.id+' '+ctx.route.key
  if(key!==page?.key)page={key,changes:new Set(),requests:new Set(),message:special?'Ready to group the parcels at Kilimani.':'',sample:special?'preview':null}
  const state=page
  if(state.ended||ctx.actor.link||!ctx.user||!document.getElementById('assistant')||!special&&!api()?.registerTool)return
  controller=new AbortController()
  const {signal}=controller
  const names=ctx.route.actions.filter(name=>ctx.action(name)?.places!=='anyone')
  const enabled=ctx.demo?await allowed(names,ctx.actor):ctx.user.allowed??[]
  if(signal.aborted)return
  state.allowed=new Set(names.filter(name=>enabled.includes(name)).slice(0,10))
  draw(ctx,state)
  if(!api()?.registerTool)return
  for(const name of state.allowed){
    if(signal.aborted)return
    const action=ctx.action(name)
    const inputSchema=structuredClone(action.input)
    if(action.kind!=='read'){
      inputSchema.properties.dry_run??={type:'boolean',default:!!ctx.user.merchant}
      inputSchema.properties.once={type:'string'}
    }
    const annotations={readOnlyHint:action.kind==='read',consequentialHint:action.asks_a_person||!!ctx.user.merchant&&action.kind!=='read',untrustedContentHint:true}
    const properties={title:action.title,description:action.description,inputSchema,annotations}
    const base={name:name.replaceAll('.','_'),execute:input=>signal.aborted?{ok:false,code:'stopped'}:execute(ctx,state,action,input)}
    const tool=api()===window.toolManager?{...base,naturalLanguageProperties:{...properties,outputSchema:{type:'object',additionalProperties:true}}}:{...base,...properties}
    try{await api().registerTool(tool,{signal})}catch{ /* The browser trial is optional. */ }
  }
}

import {html,render,button,nothing,line,jump,metrics,badge,notify} from '../../ui/view.js'
import {dialog} from '../../ui/dialog.js'
import {shell,denied} from '../../ui/shell.js'
import {grid} from '../../ui/table.js'
import {ask,perform,select,input,check,note,datePlus,num,col,tools} from '../../ui/forms.js'
import {go} from '../../router.js'
import {money,sum,number} from '../../core/money.js'
import {templates,fields,ops,compile} from './rules.js'
import {km,evidence} from './cases.js'

export const rulePath=id=>'/checks/new?rule='+encodeURIComponent(id)
export const on=(ctx,r,done)=>ask(ctx,'Turn on '+r.name+'?',html`
  <p>New matches open a case. A person must review it before any money can be held.</p>
  ${select('kind','How often',['daily','weekly','hourly'],r.when?.kind)}${input('time','Company time',r.when?.time||'07:00','time')}
  ${input('owner','Reviewer ID',r.opens_for||ctx.user.id)}<p class="mu">Your ID is ${ctx.user.id}. Weekly checks run on Monday.</p>
  ${check('tell','Ask the person for their side',r.tell_person??true)}`,'Turn it on','checks.turn_on',
  d=>({rule:r.id,when:{kind:d.get('kind'),time:d.get('time')},opens_for:d.get('owner'),tell_person:d.has('tell')}),done,{seen_version:r.version})
export const off=(ctx,r)=>ask(ctx,'Turn off '+r.name+'?',html`<p>Open cases and all past decisions stay available.</p>${note()}`,'Turn off','checks.turn_off',d=>({rule:r.id,why:d.get('why')}),null,{seen_version:r.version})
const dateRange=(ctx)=>({from:datePlus(ctx,-29),to:datePlus(ctx)})
function preview(ctx,result){
  if(!result)return html`<h2>Try this on past records</h2><p>Choose the period, then try it. You’ll see the records behind every match before anyone is contacted.</p>`
  const {matches,alternatives,read}=result
  return html`<h2>${number(read)} records checked</h2>
    <p class="mu">No cases opened and no messages sent.</p>
    ${metrics([['Flagged',matches.length],['Records',sum(matches,'times')],['Amount, '+ctx.firm.currency,money(sum(matches,'amount'))],['Cleared before',matches.filter(m=>m.cleared).length]])}
    <h3>What happens if you change the limit?</h3>
    <div class="limit-options">${alternatives.map(({limit,count})=>html`<div><b>${limit} or more</b><meter value=${count} min="0" max=${Math.max(1,...alternatives.map(a=>a.count))}></meter>${count} flagged</div>`)}</div>
    ${grid({rows:matches,columns:[col('name','Who or what'),col('place','Place'),num('times','Times',number),num('farthest','Farthest',km),num('amount',ctx.firm.currency,n=>money(n)),col('cleared','Before',r=>r.cleared?'Cleared':'')],sort:false,page:false,caption:'Matches',
      open:m=>dialog({title:m.name,body:evidence(m.evidence,ctx.firm.currency),yes:'Done'})})}
    <p class="mu">Each person or item appears once, with the busiest matching window. Open a row to see the records used.</p>`
}
export async function editor(ctx){
  const q=ctx.route.query,original=q.get('rule')
  const listing=await ctx.act('checks.list_rules')
  if(!listing.ok)return denied(ctx,'checks.list_rules',listing.say)
  const sources=(await ctx.act('checks.list_files')).result?.filter(s=>s.kind==='file'&&!s.historical)??[]
  const saved=listing.result.find(r=>r.id===original)
  const chosen=Number(q.get('template'))||0
  let current=structuredClone(saved??templates[chosen]??templates[0])
  let range=dateRange(ctx),result=ctx.demo&&!original&&!chosen?listing.result.find(r=>r.id==='far')?.sample:null
  let dirty=!saved||saved.historical,busy=false
  const root=document.createElement('div')
  root.className='rule-desk'
  function read(){
    const form=root.querySelector('form')
    const d=new FormData(form)
    range={from:d.get('from'),to:d.get('to')}
    const steps=current.steps.slice(0,-1).map((_,j)=>({field:d.get('field'+j),op:d.get('op'+j),value:d.get('value'+j)}))
    const look_at=d.get('source')
    steps.push({group:d.get('group'),minimum:+d.get('minimum'),order:d.get('order'),...look_at==='file'?{source:d.get('file')||sources[0]?.id}:{}})
    return {look_at,steps,last_days:+d.get('days'),catch:d.get('name').trim()}
  }
  function changed(){
    dirty=true
    const status=root.querySelector('[data-status]')
    if(status)status.textContent='Unsaved changes'
    showQuery()
  }
  function showQuery(){
    const target=root.querySelector('pre')
    try{
      const rule=compile(read())
      target.textContent=rule.query+'\n\n'+rule.steps.slice(0,-1).map((s,i)=>':p'+i+' = '+JSON.stringify(s.value)).join('    ')+'\n:minimum = '+rule.steps.at(-1).minimum
    }catch(e){target.textContent=e.message}
  }
  function step(fn){
    const data=read()
    current={...current,...data,name:data.catch}
    fn(current.steps)
    dirty=true;result=null;draw()
  }
  function preset(){
    dialog({title:'Ready-made checks',body:close=>html`<div class="rule-library">${templates.map(t=>button(t.name+' · '+t.look_at,()=>{
      current=structuredClone(t);dirty=true;result=null;draw();close()
    },'n'))}</div>`})
  }
  async function save(tryIt=false,model=false){
    if(busy)return
    busy=true
    try{
      const data=read()
      if(!data.catch)return notify('Give this check a name.')
      if(!model)compile(data)
      if(dirty||model){
        const answer=await perform(ctx,'checks.draft_rule',model?{catch:data.catch,look_at:data.look_at,last_days:data.last_days}:data)
        if(!answer.ok){notify(answer.say);return}
        current=answer.result;dirty=false;result=null
      }
      if(tryIt){
        const tried=await perform(ctx,'checks.test_rule',{rule:current.id,...range})
        if(!tried.ok){notify(tried.say);draw();return}
        result=tried.result
      }else notify('Draft saved.')
      draw()
      return current
    }catch(e){notify(e.message)}
    finally{busy=false}
  }
  const publish=async()=>{
    const r=await save()
    if(r)await on(ctx,r,'/checks/scheduled?pick='+r.id)
  }
  function draw(){
    const group=current.steps.at(-1)
    render(html`<form class="rule-editor" @submit=${e=>{e.preventDefault();save(true)}} @input=${changed}>
      <p data-status>${dirty?'Draft':current.state+' · Saved'}</p>
      ${note('What do you want to catch?','name',current.name)}
      ${ctx.config.check_model?button('Write steps with my model',()=>save(false,true),'s'):html`<p class="mu">Choose the steps below. No model is connected.</p>`}
      <h2>Steps</h2>
      <div class="step-row" @change=${e=>{if(e.target.name==='source')step(()=>{})}}>
        ${select('source','Look at',['parcels','pay','visits','plan','file'],current.look_at)}
        ${input('days','Within days',current.last_days,'number',true,{step:1,min:1,max:365})}</div>
      ${current.look_at==='file'?sources.length?select('file','File',sources.map(s=>[s.id,s.name]),group.source):jump('/checks/files','Add a file first','bt'):nothing}
      ${current.steps.slice(0,-1).map((s,j)=>html`<div class="step-row">
        ${select('field'+j,j?'And':'Where',Object.entries(fields),s.field)}${select('op'+j,'Comparison',Object.entries(ops),s.op)}
        ${input('value'+j,'Value',s.value,'text',false)}${button('Remove',()=>step(list=>list.splice(j,1)),'n s','',current.steps.length<3)}
      </div>`)}
      ${button('Add a step',()=>step(list=>list.splice(-1,0,{field:'amount',op:'gt',value:0})),'s','',current.steps.length>=13)}
      <div class="step-row">${select('group','Group by',[['subject','Person or item'],['place','Place'],['ref','Reference']],group.group)}
        ${input('minimum','Flag at least',group.minimum,'number',true,{min:1,max:10000,step:1})}
        ${select('order','Highest first',['amount','times','farthest'],group.order)}</div>
      <details open><summary>The same rule as a query</summary><p>Read only · 10 seconds · 10,000 rows</p><pre></pre></details>
      <div class="step-row">${input('from','Try from',range.from,'date')}${input('to','To',range.to,'date')}<button class="bt p">Try it</button></div>
      </form><section class="rule-preview">${preview(ctx,result)}</section>`,root)
    showQuery()
  }
  draw()
  return shell(ctx,{title:'New check',hint:saved?'Editing saves a new draft':'',actions:[button('Ready-made checks',preset),button('Save for later',()=>save()),button('Try it',()=>save(true)),button('Turn it on',publish,'p')],body:root})
}

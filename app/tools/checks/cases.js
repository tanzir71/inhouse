import {firstDay} from '../shared/empty.js'
import {html,button,notify,nothing,jump,line,metrics,avatar,badge,download,csv} from '../../ui/view.js'
import {grid} from '../../ui/table.js'
import {dialog} from '../../ui/dialog.js'
import {shell,denied} from '../../ui/shell.js'
import {ask,perform,input,note,select,check,datePlus,tools,col,num,includes,search,empty} from '../../ui/forms.js'
import {money,sum,cents} from '../../core/money.js'
import {go,filters} from '../../router.js'
import {camera} from '../../ui/camera.js'
import {savePage,cachedPage} from '../../core/outbox.js'
const base='/checks/flagged/'
const when=s=>s?.slice(0,16).replace('T',' ')||''
const amount=n=>money(n,n%100!==0)
export const km=n=>n==null?'':n>=500?(n/1000).toFixed(1)+' km':n+' m'
const explain='A person reviews the records and your answer. A flag alone does not change your pay.'
export function evidence(rows,currency){
  const columns=[col('ref','Reference'),col('day','Recorded',r=>r.time||r.day),...rows.some(r=>r.distance!=null)?[num('distance','Away',km)]:[],
    num('amount',currency,amount),col('status',rows.some(r=>r.customer)?'Customer says':'Status',r=>r.customer??r.status)]
  return grid({rows,columns,caption:'Recorded evidence',sort:false,page:false})
}
function timeline(rows){
  const high=Math.max(...rows.map(r=>r.distance||0))
  if(!high)return nothing
  return html`<div class="case-plot" role="img" aria-label="Distance from the address in order of recording">${rows.slice(0,80).map(r=>html`<div title=${r.ref+' · '+km(r.distance)}><span style=${'height:'+Math.round(78*r.distance/high)+'%'}></span><small>${km(r.distance)}</small></div>`)}</div>`
}
async function request(ctx,c){
  const text=c.question||c.evidence.length+' records match “'+c.title+'”. What happened?'
  await ask(ctx,'Ask '+c.name,html`${note('Describe what was recorded','text',text)}
    <p>They have two days. If they don’t reply, a manager will review the case. There is no automatic penalty.</p>`,'Make a private link','checks.tell_person',
    d=>({case:c.id,text:d.get('text')}),async r=>{
      const url=location.href.split('#')[0]+'#/q/'+r.link
      await dialog({title:'Question for '+c.name,yes:'Done',body:html`<p>Share only with ${c.name}. The link expires ${when(r.until)} UTC.</p>
        ${jump('/q/'+r.link,'Open the question','bt')} ${button('Copy link',async()=>{await navigator.clipboard.writeText(url);notify('Link copied.')})}`})
      ctx.refresh()
    })
}
async function hold(ctx,c){
  const max=Math.min(c.available,c.amount-c.held),suggest=Math.min(c.suggested||max,max)
  const reply=await dialog({title:'Hold part of '+c.name+'’s pay?',yes:'Confirm hold',body:html`
    ${line('Ready to pay',ctx.firm.currency+' '+amount(c.available))}
    ${input('amount','Amount to hold',suggest/100,'number',true,{min:.01,max:max/100,step:.01})}
    ${input('until','Until',datePlus(ctx,3),'date',true,{min:datePlus(ctx,1),max:datePlus(ctx,7)})}
    ${note('Reason the person will see','why',ctx.demo&&c.id==='1184'?'Two customers say TC-59822 and TC-59827 never arrived. We are checking both deliveries.':'')}
    <p>Only the amount above will be held. Pay records who asked. Another person must release the money.</p>`,
    submit:d=>perform(ctx,'checks.hold_pay',{case:c.id,amount:cents(d.get('amount')),until:d.get('until')},{confirm:true,why:d.get('why'),seen_version:c.version})})
  if(reply?.ok&&!reply.waiting){
    if(reply.result.link)await dialog({title:'Money held in Pay',body:jump('/q/'+reply.result.link,'Open the private question','bt'),yes:'Done'})
    ctx.refresh()
  }
}
function decide(ctx,c,reopen=false){
  const body=html`${reopen?nothing:select('result','What did you find?',[['cleared','Cleared'],['confirmed','Confirmed'],['partly','Partly confirmed']])}
    ${note('Explain the decision')}${reopen?nothing:check('tell','Tell the person',true)}
    <p>The case history stays in the log. Payments on hold need a separate decision in Pay.</p>`
  return ask(ctx,reopen?'Open case '+c.id+' again?':'Decide case '+c.id,body,reopen?'Open again':'Save decision',reopen?'checks.reopen':'checks.decide',
    d=>({case:c.id,why:d.get('why'),...reopen?{}:{result:d.get('result'),tell_person:d.has('tell')}}),base+c.id+(reopen?'':'/decided'),{seen_version:c.version})
}
async function image(ctx,photo){
  const blob=ctx.demo?await cachedPage('photo:'+photo):await ctx.readFile(photo)
  if(!blob)return notify('This photo is no longer on this device.')
  const url=URL.createObjectURL(blob)
  try{await dialog({title:'Photo with reply',body:html`<img style="width:100%" alt="Attached to the reply" src=${url}>`,yes:'Done'})}
  finally{URL.revokeObjectURL(url)}
}
function details(ctx,c){
  const done=c.state==='decided'
  return html`<article class="case-page">
    <header><h2>${c.name}</h2><p>${c.title} · ${badge(done?c.result:'Open')} · Case ${c.id}</p>
      <span class="mu">Opened ${when(c.opened_at)} UTC · With ${c.owner}</span></header>
    <section class="case-facts"><h3>${c.evidence.length} records · ${ctx.firm.currency} ${amount(c.amount)}</h3>
      ${timeline(c.evidence)}${evidence(c.evidence,ctx.firm.currency)}</section>
    ${c.alternatives?.length?html`<h3>What else could explain it?</h3><ul>${c.alternatives.map(t=>html`<li>${t}</li>`)}</ul>`:nothing}
    <h3>${c.flagged_person?c.name+'’s answer':'Review'}</h3>
    ${c.reply?html`<blockquote>${c.reply}</blockquote><p class="mu">${c.reason} · ${when(c.reply_at)} UTC</p>${c.photo?button('View photo',()=>image(ctx,c.photo),'s'):nothing}`:
      c.deadline?html`<p>${c.deadline<ctx.now?'No reply. A manager should review this case.':'Waiting for an answer by '+when(c.deadline)+' UTC.'}</p>`:html`<p>${c.flagged_person?'No question sent yet.':'Check the original records with the team.'}</p>`}
    ${c.summary?html`<h3>Model summary</h3><p>${c.summary}</p>`:nothing}
    ${done?html`<h3>${c.result}</h3><p>${c.why}</p><small>${c.decided_by} · ${when(c.decided_at)}</small>`:nothing}
    ${c.history?.length?html`<details><summary>History</summary>${c.history.map(h=>html`<p>${h.person} · ${when(h.at)} · ${h.text}</p>`)}</details>`:nothing}
    ${c.held?line('Held in Pay',jump('/pay/on-hold?case='+encodeURIComponent(c.id),amount(c.held))):nothing}
    <footer>${done?[button('Print the case',()=>window.print()),button('Open it again',()=>decide(ctx,c,true),'p')]:[
      c.flagged_person?button(c.told_at?'Ask again':'Ask for their side',()=>request(ctx,c)):nothing,
      c.available&&c.amount>c.held?button('Hold '+ctx.firm.currency+' '+amount(Math.min(c.suggested||c.amount,c.available,c.amount-c.held)),()=>hold(ctx,c)):nothing,
      button('Decide',()=>decide(ctx,c),'p')]}</footer>
  </article>`
}
function first(ctx){
  return shell(ctx,{title:'Flagged',selected:base+'first',hint:'No checks are running',body:firstDay(ctx,{title:"Nothing is being checked yet",description:"A check opens a case when something needs a closer look. A person always decides.",
    options:[
      ["Start with a rule","Choose a check and try it on past orders.","Start with a ready-made check","/checks/new"],
      ["Bring in a file","Use a spreadsheet from another system.","Add a file","/checks/files"],
      ["Choose a schedule","Review which checks run and who sees them.","Scheduled checks","/checks/scheduled"]
    ]})})
}
export async function flagged(ctx){
  if(ctx.route.key==='checks/first-day'&&ctx.route.seeing)return first(ctx)
  const q=ctx.route.query,id=ctx.route.params.id||'first',over=Math.max(0,Math.round(Number(q.get('over')||0)*100))
  const res=await ctx.act('checks.list_cases',{state:'open',over,...q.get('check')?{check:q.get('check')}:{}})
  if(!res.ok)return denied(ctx,'checks.list_cases',res.say)
  const rows=res.result,chosen=id==='first'?rows[0]?.id:id
  if(!rows.length&&!q.size&&id==='first')return first(ctx)
  const answer=chosen?await ctx.act('checks.get_case',{case:chosen}):null
  if(answer&&!answer.ok)return denied(ctx,'checks.get_case',answer.say)
  const c=answer?.result,decided=c?.state==='decided'
  const idx=rows.findIndex(r=>r.id===chosen),back=rows[idx-1],next=rows[idx+1]??rows[0]
  const path=id=>base+encodeURIComponent(id)+(q.size?'?'+q:'')
  if(ctx.route.key==='checks/confirm-hold'&&c?.available&&!decided)setTimeout(()=>{if(location.hash.startsWith('#/see/checks/confirm-hold')&&!document.querySelector('dialog[open]'))hold(ctx,c)},0)
  const checks=new Map(rows.map(r=>[r.rule,r.title]))
  return shell(ctx,{title:decided?'Case '+chosen+', decided':'Flagged',selected:decided?'/checks/closed':base+'first',counts:{[base+'first']:rows.length},
    hint:rows.length+' open · '+ctx.firm.currency+' '+amount(sum(rows,'amount'))+' in question',actions:[
      button('Back',()=>go(path(back.id)),'','',!back),button('Next case',()=>go(path(next.id)),'','',!next||chosen===next.id)],
    body:html`${decided?nothing:tools(html`<label>Check <select @change=${e=>go(base+'first?check='+encodeURIComponent(e.target.value))}><option value="">All</option>
       ${[...checks].map(([k,v])=>html`<option value=${k} ?selected=${q.get('check')===k}>${v}</option>`)}</select></label>
       <label>Worth at least <input aria-label="Worth at least" style="max-width:100px" type="number" min="0" .value=${String(over/100)} @change=${e=>go(base+'first?over='+Number(e.target.value))}></label>`,jump('/checks/new','New check','bt s'))}
      <div class="case-desk">${decided?nothing:html`<nav aria-label="Open cases" class="case-list">${rows.map(r=>html`<a class=${r.id===chosen?'on':''} href=${'#'+path(r.id)}><b>${r.name}</b><span>${r.title}</span><span class="mu">${r.times} records · ${ctx.firm.currency} ${amount(r.amount)}</span></a>`)}</nav>`}
        ${c?details(ctx,c):empty('No matching cases','Change the filters to see more.',jump(base+'first','Clear filters','bt'))}
        ${c?html`<aside class="case-info">${avatar(c.name)}<h2>${c.name}</h2><p>${c.place}</p>
          ${c.first?line('First delivery attempt',c.first):nothing}${line('In question',amount(c.amount))}
          ${c.held?line('On hold',amount(c.held)):nothing}
          <h3>Cases like this one</h3>${c.priorCases.map(r=>html`<a href=${'#'+base+r.id+'/decided'}><b>${r.name}</b><p>${r.why}</p>${badge(r.result)}</a>`)}
          ${jump('/checks/results/'+c.rule,'Check results','bt s')}${ctx.demo&&c.id==='1184'&&!c.reply&&!decided?jump('/q/example-question','See Brian’s phone','bt s'):nothing}</aside>`:nothing}
      </div>`})
}
export async function closed(ctx){
  const res=await ctx.act('checks.list_cases',{state:'decided'})
  if(!res.ok)return denied(ctx,'checks.list_cases',res.say)
  const q=ctx.route.query
  const data=res.result.filter(r=>includes(r,q.get('q'))&&(!q.get('result')||r.result===q.get('result')))
  const rows=q.has('review')?data.slice(0,10):data
  const exportRows=()=>download('cases.csv',csv([['Case','Subject','Check','Decided','Reason','Amount in minor units','Reviewer','Result'],...rows.map(r=>[r.id,r.name,r.title,r.decided_at,r.why,r.amount,r.decided_by,r.result])]))
  const confirmed=rows.filter(r=>r.result==='confirmed').length,cleared=rows.filter(r=>r.result==='cleared').length
  return shell(ctx,{title:'Closed',hint:rows.length+' decisions',actions:[button('Download for an auditor',exportRows),button(q.has('review')?'All cases':'Look at 10 again',()=>filters({review:q.has('review')?null:1,page:null}),'p')],
    body:html`${metrics([['Confirmed',confirmed],['Cleared',cleared],['Partly confirmed',rows.length-cleared-confirmed],['Confirmed share',confirmed+cleared?Math.round(100*confirmed/(confirmed+cleared))+'%':'No decisions']])}
      ${tools(search(q,'Name, number or check'),html`<select aria-label="Ended as" @change=${e=>filters({result:e.target.value,page:null})}><option value="">All outcomes</option>${['confirmed','cleared','partly'].map(k=>html`<option ?selected=${q.get('result')===k}>${k}</option>`)}</select>`)}
      ${grid({rows,query:q,caption:'Decisions',open:r=>go(base+r.id+'/decided'),columns:[col('id','Case'),col('name','Who or what'),col('title','Check'),col('decided_at','Closed',r=>r.decided_at.slice(0,10)),col('why','What it was'),num('amount','In question',amount),col('decided_by','Decided by'),col('result','Ended as',r=>badge(r.result))]})}`})
}
export async function questionPage(ctx){
  const res=await ctx.act('checks.open_question'),c=res.result
  const phone=(heading,body,action)=>html`<div class="phone-stage"><main class="ph rider" data-tool="checks"><div class="hd"><h1>${heading}</h1>${c?.id}</div><div class="bd">${body}</div>${action?html`<div class="visit-bottom">${action}</div>`:nothing}</main></div>`
  if(!c)return phone('Question unavailable',res.say||'Ask for a fresh link.')
  if(c.state==='decided')return phone('Decision',c.why)
  if(c.reply)return phone('Answer sent',html`<p>${c.reply}</p><p>${c.owner} will review it.</p>${ctx.demo?jump(base+c.id,'Back to the case','bt'):nothing}`)
  let photo
  async function attach(){
    try{const blob=await camera();if(!blob)return;photo=crypto.randomUUID();await savePage('photo:'+photo,blob);notify('One photo attached.')}
    catch(e){notify(e.message)}
  }
  async function send(){
    const form=document.getElementById('case-answer')
    if(!form.reportValidity())return
    const d=new FormData(form)
    const res=await perform(ctx,'checks.answer',{text:d.get('text'),reason:d.get('reason'),...photo?{photo}:{}})
    if(!res.ok)return notify(res.say)
    ctx.refresh()
  }
  const row=r=>line(r.ref,(r.time||r.day)+' · '+(km(r.distance)||r.status||''))
  return phone('We have a question',html`<h2>${c.question}</h2><p>${explain}</p>
    ${c.evidence.slice(0,3).map(row)}${c.evidence.length>3?html`<details><summary>See the other ${c.evidence.length-3}</summary>${c.evidence.slice(3).map(row)}</details>`:nothing}
    <form id="case-answer">${select('reason','What happened?',['Other','Phone was off','Met them outside','Wrong pin'])}
      ${note('Your side','text',ctx.demo&&c.id==='1184'?'My battery died from 7. I marked them all when I charged it at the shop on Ngong Road. I did deliver them.':'')}</form>
    ${button('Add a photo',attach)}<p>Answer by ${when(c.deadline)} UTC</p>`,button('Send to '+c.owner,send,'p'))
}

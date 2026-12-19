import {bars} from '../../ui/charts.js'
import {html,nothing,button,jump,badge,line,notify,panel,metrics,download,csv} from '../../ui/view.js'
import {grid} from '../../ui/table.js'
import {dialog} from '../../ui/dialog.js'
import {shell,denied} from '../../ui/shell.js'
import {input,check,select,note,ask,search,includes,tools,tabs,col,num,flag,datePlus} from '../../ui/forms.js'
import {filters,go} from '../../router.js'
import {money,cents,sum,number} from '../../core/money.js'

const show=n=>money(n,n%100!==0)
const filter=(rows,q)=>rows.filter(r=>includes(r,q.get('q')))
const chosen=(rows,q)=>q.has('pick')?rows.find(r=>r.id===q.get('pick')):rows[0]
function list(ctx,columns,rows,selected,caption,detail){
  return html`<div class="workspace"><div class="column">${grid({columns,rows,query:ctx.route.query,caption,roomy:true,selected:selected?.id,open:r=>filters({pick:r.id})})}</div>
    ${selected?panel(selected.name||selected.why,detail(selected),()=>filters({pick:'hide'})):nothing}</div>`
}
async function finalPay(ctx){
  const q=ctx.route.query,reply=await ctx.act('pay.list_final')
  if(!reply.ok)return denied(ctx,'pay.list_final',reply.say)
  const rows=filter(reply.result,q),selected=chosen(rows,q)
  const settle=r=>ask(ctx,'Finish final pay for '+r.name,html`<p>Check payments through ${r.last_day}. This records your decision. No money will be sent.</p>
    ${note('Payment reference or why no payment is due','reference')}${check('checked','I checked all work and the payment record.',false,true)}`,
    'Record settlement','pay.settle_final',d=>({person:r.id,reference:d.get('reference')}))
  const detail=r=>html`${line('Last day',r.last_day)}
    ${line('Cash differences',jump('/parcels/cash',String(r.gaps)))}${line('Runs to close or pay',jump('/pay/runs',String(r.runs)))}
    ${line('Held',jump('/pay/on-hold',show(r.held)))}${r.lines.map(l=>line(flag(l.state),jump('/pay/runs/'+encodeURIComponent(l.run),show(l.amount))))}
    ${r.state==='settled'?html`<h3>Settled on ${r.settled_at.slice(0,10)}</h3><p>${r.reference}</p>`:
      r.runs||r.gaps||r.held||r.lines.length?html`<p>Finish the open work and payments first.</p>`:button('Record final settlement',()=>settle(r),'p')}`
  return shell(ctx,{title:'Final pay',hint:rows.filter(r=>r.state!=='settled').length+' waiting',actions:[jump('/pay/people','People owed','bt'),jump('/pay/runs','Pay runs','bt p')],body:html`
    ${tools(search(q,'Find a person'))}
    ${list(ctx,[col('name','Name'),col('last_day','Last day'),col('runs','Open runs'),col('gaps','Cash differences'),num('held','On hold',show),col('state','State',r=>flag(r.state))],rows,selected,'Final pay',detail)}`})
}
export async function people(ctx){
  if(ctx.route.query.has('final'))return finalPay(ctx)
  const q=ctx.route.query,reply=await ctx.act('pay.list_people',q.has('waiting')?{needs_check:true}:{})
  if(!reply.ok)return denied(ctx,'pay.list_people',reply.say)
  const rows=filter(reply.result,q),selected=chosen(rows,q)
  const change=r=>ask(ctx,'Change where '+r.name+' is paid',html`
    <p>${ctx.demo?'Use made-up details. ':''}The old account stays in use until someone else calls to check.</p>
    ${input('name','Name on account',r.name)}${select('method','How to pay',['bank','mobile_money'])}${input('number','Account or mobile number')}`,
    'Send for a check','pay.change_account',d=>({person:r.id,account:Object.fromEntries(d),checked_by_call:false}))
  const confirm=r=>ask(ctx,'Confirm the new account',html`${line('Account name',r.waiting.name)}${line('Ends in',r.waiting.last)}
    ${check('called','I called the number already on file and checked the details.',false,true)}`,'Accept account','pay.change_account',{person:r.id,checked_by_call:true,account:{id:r.waiting.id}})
  const detail=r=>html`${line('Owed now',show(r.amount))}${line('How to pay',flag(r.method)||'No account')}${line('Current account',r.last?'•••• '+r.last:'None')}
    ${r.waiting?html`<h3>Needs a call</h3>${line('New name',r.waiting.name)}${line('New account','•••• '+r.waiting.last)}
      ${r.waiting.name_changed?badge('The account name changed','ho'):nothing} ${r.waiting.shared?badge('Another person uses this account','ho'):nothing}
      <p>Call ${r.phone||'the number you already have'} before accepting the change.</p>
      ${r.waiting.entered_by===ctx.user.id?html`<p>Someone else needs to check the details you entered.</p>`:button('Check by phone',()=>confirm(r),'p')}`:
      button('Change account',()=>change(r))}`
  return shell(ctx,{title:'People owed',hint:rows.length+' people and shops',actions:[jump('/pay/people?final=1','Final pay','bt'),jump('/pay/runs','Pay runs','bt')],body:html`
    ${tools(search(q,'Name or last four digits'),...tabs(q,'waiting',[[null,'All'],['yes','Needs a call']]))}
    ${list(ctx,[col('name','Name'),col('kind','Kind',r=>flag(r.kind)),num('amount','Owed now, '+ctx.firm.currency,show),col('due','Next pay day'),col('method','How to pay',r=>flag(r.method)),col('last','Account',r=>r.waiting?badge('Check new details','ho'):r.last?'Checked · '+r.last:'Add details')],rows,selected,'People owed',detail)}`})
}
export async function holds(ctx){
  const q=ctx.route.query,reply=await ctx.act('pay.list_holds',{state:q.get('state')||'waiting'})
  if(!reply.ok)return denied(ctx,'pay.list_holds',reply.say)
  const rows=filter(reply.result,q).filter(r=>!q.has('case')||String(r.case)===q.get('case')),selected=chosen(rows,q)
  const release=r=>ask(ctx,'Release a payment',html`${line('Held for '+r.name,show(r.remaining))}${line('Reason',r.why)}
    ${input('amount','Amount to release',r.remaining/100,'number',true,{min:.01,max:r.remaining/100,step:.01})}${note('What changed','note')}`,
    'Release this amount','pay.release_line',d=>({line:r.id,amount:cents(d.get('amount')),note:d.get('note')}))
  const detail=r=>html`${line('Put on hold by',r.holder)}${line('Held since',r.since)}${line('Review by',r.until)}${line('Original amount',show(r.amount))}${line('Still held',show(r.remaining))}
    ${r.case?line('Case',jump('/checks/flagged/'+encodeURIComponent(r.case),r.case)):nothing}${r.line?line('Pay line',r.line):nothing}
    <p>${r.why}</p><p>${r.note}</p>${!r.remaining?badge('Released','ok'):r.held_by===ctx.user.id?'Another person must release this payment.':button('Release all or part',()=>release(r),'p')}`
  return shell(ctx,{title:'On hold',hint:rows.length+' payments · '+ctx.firm.currency+' '+show(sum(rows,'remaining')),actions:[jump('/pay/merchants','Hold a merchant payment','bt'),jump('/pay/runs','Choose a run','bt p')],body:html`
    ${tools(q.has('case')?jump('/pay/on-hold','All holds','bt s'):nothing,search(q),...tabs(q,'state',[[null,'On hold'],['let_go','Released']]))}
    ${list(ctx,[col('name','Who'),num('remaining',ctx.firm.currency,show),col('why','Why'),col('holder','Held by'),col('until','Review by',r=>r.until<=datePlus(ctx)&&r.remaining?badge(r.until,'ho'):r.until)],rows,selected,'Payments held',detail)}`})
}
export async function ledger(ctx){
  const q=ctx.route.query
  const reply=await ctx.act('pay.ledger',{text:q.get('q')||'',page:Number(q.get('batch'))||1})
  if(!reply.ok)return denied(ctx,'pay.ledger',reply.say)
  const {rows,months}=reply.result,selected=chosen(rows,q)
  const add=()=>ask(ctx,'Add a correction',html`<p>Record a new entry. The earlier entries stay as they are.</p>
    ${input('from_account','From account')}${input('to_account','To account')}${input('amount','Amount','','number',true,{step:.01,min:.01})}${note()}`,'Add correction','pay.add_correction',d=>({...Object.fromEntries(d),amount:cents(d.get('amount'))}))
  const close=()=>ask(ctx,'Close a month',html`${input('month','Month',datePlus(ctx).slice(0,7),'month')}<p>Further entries in that month will be blocked.</p>`,'Close month','pay.close_month',d=>Object.fromEntries(d))
  async function save(){
    const data=[['Entry','Date','Time','What','Account','Amount','By']]
    let page=0
    while(true){
      const res=await ctx.act('pay.ledger',{text:q.get('q')||'',page:++page})
      if(!res.ok)return notify(res.say)
      for(const r of res.result.rows)for(const [account,amount] of [[r.from,-r.amount],[r.to,r.amount]])data.push([r.id,r.date,r.time,r.why,account,amount/100,r.author])
      if(res.result.rows.length<100)break
    }
    download('accounts.csv',csv(data))
  }
  const detail=r=>html`${line('Entry',r.id)}${line('Date',r.date)}${line(r.from,'−'+show(r.amount))}${line(r.to,show(r.amount))}${line('Balance',show(r.entries.reduce((a,b)=>a+b,0)))}${line('Added by',r.author)}`
  const batch=Number(q.get('batch'))||1
  return shell(ctx,{title:'Ledger',hint:'Money in and out',actions:[button('Export for your accountant',save),button('Close month',close),button('Add a correction',add,'p')],body:html`
    ${bars('Amount moved per entry, '+ctx.firm.currency,rows.slice(0,30).reverse().map(r=>({label:r.id,value:r.amount,muted:true})),show)}
    ${tools(search(q,'Account or description'),...months.map(m=>badge(m.month+' closed')),batch>1?button('Earlier page',()=>filters({batch:batch-1,page:null}),'s'):nothing,rows.length===100?button('More entries',()=>filters({batch:batch+1,page:null}),'s'):nothing)}
    ${list(ctx,[col('id','Number'),col('date','Date'),col('time','Time'),col('why','What'),col('from','From'),col('to','To'),num('amount',ctx.firm.currency,show),col('author','Came from')],rows,selected,'Ledger',detail)}`})
}
export async function rates(ctx){
  const q=ctx.route.query
  const reply=await ctx.act('pay.rates',q.has('v')?{version:Number(q.get('v'))}:{})
  if(!reply.ok)return denied(ctx,'pay.rates',reply.say)
  const {current:r,versions}=reply.result,zones=Object.entries(r.rates),weights=r.weight_g.map(g=>g/1000+' kg')
  const prev=versions.find(v=>v.number!==r.number&&String(v.number)===q.get('compare'))
  const maximum=zones.reduce((n,[,prices])=>Math.max(n,...prices),1)
  const save=()=>download('rates.csv',csv([['Zone',...weights],...zones.map(([key,prices])=>[flag(key),...prices.map(v=>v/100)])]))
  const change=async(zone,prices)=>{
    await ask(ctx,'Draft rates for '+flag(zone),html`${weights.map((w,i)=>input('w'+i,'Up to '+w,prices[i]/100,'number',true,{step:.01,min:0}))}${input('from','Start on',datePlus(ctx,14),'date')}`,
      'Save draft','pay.draft_rates',d=>({changes:{[zone]:weights.map((_,i)=>cents(d.get('w'+i)))},from:d.get('from')}),async data=>{
        await dialog({title:'Last 30 days at these prices',body:html`${line('Current',show(data.previous))}${line('Proposed',show(data.proposed))}${line('Difference',show(data.proposed-data.previous))}`,yes:'View draft'})
        filters({v:data.number,compare:r.number})
      })
  }
  const start=()=>ask(ctx,'Start version '+r.number,html`<p>Give shops 14 days’ notice. Parcels already picked up keep their price.</p>${input('from','Start on',r.from,'date',true,{min:datePlus(ctx,14)})}`,'Schedule rates','pay.change_rate',d=>({version:r.number,from:d.get('from')}))
  const calculate=async e=>{
    e.preventDefault()
    const form=e.currentTarget,d=new FormData(form)
    const res=await ctx.act('pay.try_rate',{zone:d.get('zone'),weight_g:Math.round(Number(d.get('weight'))*1000),cash:cents(d.get('cash')),version:r.number})
    form.querySelector('output').textContent=res.ok?Object.entries(res.result).map(([k,v])=>flag(k)+'  '+show(v)).join('\n'):res.say
  }
  const box=html`<form @submit=${calculate}>${select('zone','Where to',zones.map(([k])=>[k,flag(k)]))}${input('weight','Kilos','1.5','number',true,{min:.001,step:.001})}${input('cash','Cash to collect','1420','number',true,{min:0,step:.01})}
    <button type="submit" class="bt p">Work out the price</button><output style="display:block;white-space:pre-line;padding-top:16px;line-height:2"></output></form>`
  return shell(ctx,{title:'Rates and fees',hint:'Version '+r.number+' · '+flag(r.state)+' · '+r.from,actions:[button('Download the rate card',save),r.state==='draft'?button('Schedule rates',start,'p'):button('Draft a version',()=>change(...zones[0]),'p')],body:html`
    ${tools(...versions.map(v=>button('Version '+v.number,()=>filters({v:v.number,compare:null}),v.number===r.number?'p s':'s')),html`<span class="sp"></span>
    <label>Compare with <select @change=${e=>filters({compare:e.target.value})}><option value="">Choose version</option>${versions.filter(v=>v.number!==r.number).map(v=>html`<option value=${v.number} ?selected=${v.number===prev?.number}>${v.number}</option>`)}</select></label>`)}
    <div class="workspace"><div class="scroll"><table><thead><tr><th>Where to</th>${weights.map(w=>html`<th class="r">Up to ${w}</th>`)}<th></th></tr></thead>
    <tbody>${zones.map(([k,prices])=>html`<tr><td>${flag(k)}</td>${prices.map((v,i)=>html`<td class="r" style=${'background:color-mix(in srgb,var(--tint) '+Math.round(v*94/maximum)+'%,white)'}>${prev?html`<s>${show(prev.rates[k][i])}</s> `:nothing}${show(v)}</td>`)}<td>${button('Draft',()=>change(k,prices),'s')}</td></tr>`)}</tbody></table>
    <div class="bh"><b>Plans</b></div><table><tbody>${Array.isArray(r.plans)?r.plans.map(row=>html`<tr>${row.map(v=>html`<td>${v}</td>`)}</tr>`):nothing}</tbody></table></div>${panel('Try a price',box)}</div>`})
}

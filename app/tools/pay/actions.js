import {merchantCharge} from '../../rules/statement.js'
import {riderPay} from '../../rules/rider-pay.js'
import {priceOfParcel} from '../../rules/price.js'
import {after,day} from '../../core/clock.js'
import {sum,integer} from '../../core/money.js'
import {missing,refuse} from '../../core/schema.js'
import {explainShop} from '../../merchant/actions.js'

const bad=s=>refuse('bad_input',s)
const date=(ctx,n=0)=>after(ctx.at,n*day).slice(0,10)
const run=ctx=>ctx.get('pay_run',ctx.input.run)
const lines=(ctx,id)=>ctx.rows('pay_line').filter(r=>r.run===id)
const held=ctx=>ctx.get('pay_hold',ctx.input.line)
const defaultColumns=['name','account','amount','reference']
const accounts=(ctx,id)=>ctx.rows('pay_account').filter(r=>r.person===id)
const method=(ctx,id)=>accounts(ctx,id).find(a=>a.state==='checked')
const text=v=>typeof v==='string'&&v.trim()||bad('Add the reason before you continue.')
const person=(ctx,id)=>ctx.rows('pay_person').find(r=>r.id===id)??(ctx.who.merchant===id?ctx.state.tables.merchant.find(r=>r.company===ctx.who.company&&r.id===id):ctx.get('merchant',id))??missing()
export function payableRows(ctx){
  const result=ctx.rows('payable').filter(r=>!r.in_run).map(r=>({...r}))
  const disputed=new Set(ctx.rows('pay_question').filter(q=>q.state==='open').map(q=>q.line))
  const parcels=ctx.rows('parcel')
  const receipts=ctx.rows('return_ask').filter(r=>r.received_at&&!r.pay_line).map(r=>({...parcels.find(p=>p.id===r.parcel),id:'return-'+r.parcel,receipt:r.id,status:'returned',tries:0,pay_line:null}))
  for(const item of [...parcels,...receipts]){
    if(!['delivered','returned'].includes(item.status)||item.pay_line||item.shop||disputed.has(item.id))continue
    const {collected,fee}=merchantCharge(item)
    let row=result.find(r=>r.merchant===item.merchant&&r.live)
    if(!row){
      row={id:'live-'+item.merchant,merchant:item.merchant,person:item.merchant,name:item.merchant_name,kind:'merchant',live:true,due:date(ctx),orders:[],parcels:0,cash:0,fee:0,held:0}
      result.push(row)
    }
    if(item.receipt)(row.receipts??=[]).push(item.receipt)
    else row.orders.push(item.id)
    row.parcels++;row.cash+=collected;row.fee+=fee
    row.held=sum(ctx.rows('pay_hold').filter(h=>h.line===row.id),'remaining')
    row.gross=row.cash-row.fee;row.net=row.gross-row.held
  }
  return result
}
function payables(ctx){
  if(ctx.input.questions_only)return ctx.rows('pay_question').filter(r=>r.merchant&&r.state==='open'&&(!ctx.input.merchant||ctx.input.merchant===r.merchant)).map(r=>({id:r.id,name:ctx.rows('merchant').find(m=>m.id===r.merchant)?.name??'Merchant',text:r.text??r.plan,line:r.line,at:r.at}))
  return payableRows(ctx).filter(r=>(!ctx.input.merchant||r.merchant===ctx.input.merchant)&&(!ctx.input.due_by||r.due<=ctx.input.due_by))
}
function riderLines(ctx,from,to){
  const result=[]
  for(const rider of ctx.rows('rider')){
    const runs=ctx.rows('run').filter(r=>r.rider===rider.id&&r.day>=from&&r.day<=to&&['back','closed'].includes(r.state)&&!r.pay_line)
    if(!runs.length)continue
    const parcels=ctx.rows('parcel').filter(r=>runs.some(s=>r.run===s.id)&&r.status==='delivered').length
    const km=runs.reduce((n,r)=>n+Number(r.km??0),0)
    const details={parcels,km,per_parcel:rider.per_parcel??12000,per_km:rider.per_km??800,bonus:0,cash_held:rider.cash_held||0}
    const {fuel,to_pay}=riderPay(details)
    result.push({...details,person:rider.id,kind:'rider',name:rider.name,held:0,fuel,net:to_pay,gross:to_pay,sources:runs.map(r=>r.id)})
  }
  return result
}
function make(ctx){
  const {kind,from,to}=ctx.input
  if(from>to)bad('Start before the end of the pay period.')
  const rows=(kind==='riders'?riderLines(ctx,from,to):kind==='merchants'?payableRows(ctx).filter(r=>r.due<=to&&(!r.live||r.due>=from)):ctx.rows('partner_due').filter(r=>r.due<=to&&!r.in_run)).filter(r=>r.gross>0)
  if(!rows.length)bad('No unpaid lines for these dates. Choose another period.')
  const record=ctx.put('pay_run',{kind,from,to,state:'review',made_by:ctx.who.id,maker:ctx.who.name,review_until:after(ctx.at,day),title:kind+' · '+from+' to '+to,total:sum(rows,'net'),count:rows.length})
  for(const row of rows){
    const item=ctx.put('pay_line',{...row,id:undefined,source:row.id,run:record.id,state:row.net?'ready':'held'})
    if(!ctx.rows('pay_person').some(p=>p.id===row.person))ctx.put('pay_person',{id:row.person,name:row.name,kind:row.kind,amount:row.net,due:to})
    for(const id of row.receipts??[])ctx.put('return_ask',{id,pay_line:item.id})
    for(const id of row.orders??[])ctx.put('parcel',{id,pay_line:item.id})
    for(const id of row.sources??[])ctx.put('run',{id,pay_line:item.id})
    if(row.id&&!row.live)ctx.put(kind==='merchants'?'payable':'partner_due',{id:row.id,in_run:record.id})
    if(row.id)for(const h of ctx.rows('pay_hold').filter(h=>h.line===row.id))ctx.put('pay_hold',{id:h.id,line:item.id})
  }
  return record
}
function explain(ctx){
  if(ctx.who.merchant&&!ctx.input.run)return explainShop(ctx)
  const {run:id,person,merchant,order}=ctx.input
  if(order){
    if(!ctx.can(ctx.policy,ctx.who,ctx.actions.get('pay.gaps'),{at:ctx.at,via:ctx.options.via}).ok)missing()
    return ctx.rows('gap').find(r=>r.order===order)??missing()
  }
  if(!id)return payables(ctx).filter(r=>!person||r.person===person)
  const list=lines(ctx,id).filter(l=>(!person||l.person===person)&&(!merchant||l.merchant===merchant))
  if(ctx.who.merchant||ctx.who.grants.some(g=>g.role==='rider'))return {lines:list}
  const r=run(ctx),questions=ctx.rows('pay_question').filter(q=>list.some(l=>q.line===l.id||l.merchant&&q.merchant===l.merchant))
  return {...r,lines:list,questions,formats:Object.fromEntries(['bank_csv','mobile_money_csv'].map(k=>[k,ctx.rows('payout_format').find(f=>f.format===k)?.columns??defaultColumns]))}
}
function edit(ctx,row,values){
  const net=integer((values.gross??row.gross)-(values.held??row.held))
  if(net<0)bad('Use an amount no greater than the unheld payment.')
  if(row.live)return {...row,...values,net}
  const record=ctx.put(row.run?'pay_line':'payable',{id:row.id,...values,net,state:net?'ready':'held'})
  if(row.run){
    const r=ctx.get('pay_run',row.run)
    if(['sent','arrived','part_back'].includes(r.state))bad('The payment has already left. Record a correction.')
    ctx.put('pay_run',{id:r.id,total:sum(lines(ctx,r.id),'net'),approved:null,approved_by:null,second_by:null,state:'review',exports:[],reason:values.why||''})
  }
  return record
}
const findLine=(ctx,id)=>ctx.rows('pay_line').find(r=>r.id===id)??payableRows(ctx).find(r=>r.id===id)??missing()
export function holdLine(ctx,input=ctx.input){
  const row=findLine(ctx,input.line),amount=input.amount??row.net
  if(input.until<=date(ctx)||input.until>date(ctx,7))bad('Choose a date in the next seven days.')
  if(amount<=0||amount>row.net)bad('Hold only what is unpaid.')
  edit(ctx,row,{held:row.held+amount})
  return ctx.put('pay_hold',{...input,name:row.name,kind:row.kind,person:row.person,why:text(input.why),amount,remaining:amount,held_by:ctx.who.id,holder:ctx.who.name,since:date(ctx),state:'waiting'})
}
function release(ctx){
  const h=ctx.record,amount=ctx.input.amount??h.remaining
  if(!amount||amount>h.remaining)bad('Release only what is still held.')
  const row=findLine(ctx,h.line),remaining=h.remaining-amount
  const run=row.run&&ctx.get('pay_run',row.run)
  if(run&&['sent','arrived','part_back'].includes(run.state)){
    const next=ctx.put('pay_run',{title:'Released · '+row.name,kind:run.kind,from:date(ctx),to:date(ctx),review_until:after(ctx.at,day),state:'review',made_by:ctx.who.id,maker:ctx.who.name,count:1,total:amount})
    ctx.put('pay_line',{run:next.id,kind:row.kind,person:row.person,name:row.name,gross:amount,net:amount,held:0,state:'ready',why:text(ctx.input.note)})
  }else edit(ctx,row,{held:row.held-amount})
  return ctx.put('pay_hold',{id:h.id,remaining,note:text(ctx.input.note),released_by:ctx.who.id,state:remaining?'waiting':'let_go'})
}
function approve(ctx){
  const r=ctx.record
  if(r.state!=='review'||!r.total||Date.parse(r.review_until)>Date.parse(ctx.at))bad('Give people a full day to question their pay before approval.')
  if(r.made_by===ctx.who.id||r.made_by===ctx.requester?.id)refuse('not_allowed','The person who made this run cannot approve it.')
  const list=lines(ctx,r.id)
  if(list.some(l=>l.net<0)||sum(list,'net')!==r.total)bad('Review the totals again.')
  if(ctx.rows('pay_question').some(q=>q.state==='open'&&list.some(l=>l.id===q.line)))bad('Answer the open questions first.')
  for(const item of list.filter(l=>l.net))ctx.put('pay_line',{id:item.id,state:'approved',account_id:method(ctx,item.person)?.id})
  return ctx.put('pay_run',{id:r.id,state:'approved',approved_by:ctx.requester?.id??ctx.who.id,second_by:ctx.requester?ctx.who.id:null,approved:ctx.who.name,approved_at:ctx.at})
}
function payout(ctx){
  const r=ctx.record,format=ctx.input.format
  if(ctx.who.assistant||ctx.options.via!=='page'||ctx.options.dry_run)refuse('not_allowed','A person must download a payout file from the page.')
  if(r.state!=='approved')bad('Have the run approved before making the file.')
  const columns=ctx.rows('payout_format').find(f=>f.format===format)?.columns??defaultColumns
  const rows=[]
  for(const item of lines(ctx,r.id).filter(l=>l.net>0)){
    const a=method(ctx,item.person)
    if(!a||item.account_id!==a.id)bad('Check the account for '+item.name+' and approve again.')
    if(format!==a.method+'_csv')continue
    const values={name:a.name,account:a.demo_number,amount:(item.net/100).toFixed(2),reference:item.id}
    rows.push(columns.map(k=>values[k]))
  }
  if(!rows.length)bad('There are no payments for this type of account.')
  ctx.put('pay_run',{id:r.id,exports:[...new Set([...(r.exports??[]),format])]})
  return {rows:[columns,...rows]}
}
function mark(ctx){
  const r=ctx.record,{state,reference}=ctx.input
  const active=lines(ctx,r.id).filter(l=>l.net>0)
  if(state==='sent'){
    if(r.state!=='approved'||active.some(l=>!r.exports?.includes(method(ctx,l.person)?.method+'_csv')))bad('Download each required file from the approved run first.')
    post(ctx,{amount:r.total,from_account:'Bank',to_account:'Pay due',why:'Pay run '+r.id+' · '+reference})
  }else if(r.state!=='sent')bad('Record the transfer first.')
  for(const line of active)ctx.put('pay_line',{id:line.id,state,reference})
  return ctx.put('pay_run',{id:r.id,state,reference:text(reference),[state]:date(ctx)})
}
function cameBack(ctx){
  const l=ctx.get('pay_line',ctx.input.line)
  if(!['sent','arrived'].includes(l.state))bad('Only a sent payment can come back.')
  post(ctx,{amount:l.net,from_account:'Pay due',to_account:'Bank',why:'Returned · '+l.name})
  ctx.put('pay_run',{id:l.run,state:'part_back'})
  return ctx.put('pay_line',{id:l.id,state:'came_back',why:ctx.input.why,note:ctx.input.note})
}
function configure(ctx){
  const {columns,format}=ctx.input
  if(columns.length!==4||!defaultColumns.every(k=>columns.includes(k)))bad('Use each column once.')
  return ctx.put('payout_format',{id:ctx.who.company+'-'+format,format,columns})
}
function listPeople(ctx){
  return ctx.rows('pay_person').map(p=>{
    const waiting=accounts(ctx,p.id).find(r=>r.state==='waiting'),old=method(ctx,p.id)
    return {...p,method:old?.method,last:old?.last,waiting:waiting&&{id:waiting.id,name:waiting.name,last:waiting.last,entered_by:waiting.entered_by,
      name_changed:waiting.name!==(old?.name??p.name),shared:ctx.rows('pay_account').some(a=>a.person!==p.id&&a.demo_number===waiting.demo_number&&a.state!=='old')}}
  }).filter(p=>(!ctx.input.kind||p.kind===ctx.input.kind)&&(ctx.input.needs_check==null||!!p.waiting===ctx.input.needs_check))
}
function account(ctx){
  if(ctx.who.assistant||ctx.who.key||ctx.options.via!=='page')refuse('not_allowed','Change payment details in person.')
  const {account,person:id,checked_by_call}=ctx.input
  const owner=person(ctx,id)
  if(checked_by_call){
    const a=ctx.record
    if(!a||a.person!==id||a.state!=='waiting'||a.entered_by===ctx.who.id)bad('Ask another person to confirm the new account.')
    const old=method(ctx,id)
    if(old)ctx.put('pay_account',{id:old.id,state:'old'})
    ctx.put('pay_account',{id:a.id,state:'checked',accepted_by:ctx.who.id})
    for(const l of ctx.rows('pay_line').filter(l=>l.person===id&&l.state==='approved'))edit(ctx,l,{})
    for(const q of ctx.rows('pay_question').filter(q=>q.merchant===id&&q.state==='call_existing_number'))ctx.put('pay_question',{id:q.id,state:'answered'})
    return {last:a.last}
  }
  const digits=String(account.number??'').replace(/[\s+-]/g,'')
  if(!/^\d{6,28}$/.test(digits))bad('Use a made-up number of 6 to 28 digits.')
  if(accounts(ctx,id).some(a=>a.state==='waiting'))bad('A change is already waiting.')
  const item=ctx.put('pay_account',{person:id,merchant:ctx.who.merchant,name:account.name||owner.name,method:account.method==='mobile_money'?'mobile_money':'bank',
    state:'waiting',last:digits.slice(-4),demo_number:digits,entered_by:ctx.who.id})
  return {last:item.last}
}
function post(ctx,args=ctx.input){
  const {amount,from_account:from,to_account:to,why}=args
  if(!amount||text(from)===text(to))bad('Enter a positive amount and two different accounts.')
  if(ctx.rows('month_close').some(r=>r.month===date(ctx).slice(0,7)))bad('This month is closed. Add a correction in the next one.')
  return ctx.put('journal',{amount,from,to,author:ctx.who.name,date:date(ctx),time:ctx.at.slice(11,16),why:text(why),entries:[-amount,amount]})
}
function closeMonth(ctx){
  const {month}=ctx.input
  if(month>date(ctx).slice(0,7)||!/^.{5}(0[1-9]|1[0-2])$/.test(month)||ctx.rows('month_close').some(r=>r.month===month))bad('Choose an open month up to this month.')
  const entries=ctx.rows('journal').filter(r=>r.date.startsWith(month))
  if(entries.some(r=>r.entries.reduce((a,b)=>a+b,0)!==0))bad('An entry is out of balance.')
  return ctx.put('month_close',{month,at:ctx.at,count:entries.length})
}
const versions=ctx=>ctx.rows('rate_version').sort((a,b)=>b.number-a.number)
const rate=(ctx,n)=>versions(ctx).find(r=>n?r.number===n:r.state==='active'&&r.from<=date(ctx))??missing()
function draft(ctx){
  const base=rate(ctx),rates=structuredClone(base.rates)
  for(const [k,v] of Object.entries(ctx.input.changes)){
    if(!Object.hasOwn(rates,k)||!Array.isArray(v)||v.length!==base.weight_g.length||!v.every(x=>Number.isSafeInteger(x)&&x>=0))bad('Choose a zone and a price for each weight.')
    rates[k]=v
  }
  const record=ctx.put('rate_version',{...base,id:undefined,number:versions(ctx)[0].number+1,from:ctx.input.from,state:'draft',rates})
  const parcels=ctx.rows('parcel').filter(r=>r.created_at>=after(ctx.at,-30*day)&&rates[r.zone])
  return {...record,previous:sum(parcels,p=>priceOfParcel(p,base).total),proposed:sum(parcels,p=>priceOfParcel(p,record).total)}
}
function finalPay(ctx){
  const list=ctx.rows('final_pay').map(p=>({
    ...p,name:ctx.get('person',p.person).name,id:p.person,record:p.id,
    gaps:ctx.rows('cash_gap').filter(g=>g.person===p.person&&!g.settled_at).length,
    runs:ctx.rows('run').filter(r=>r.rider===p.person&&(r.state!=='closed'||!r.pay_line)).length,
    held:sum(ctx.rows('pay_hold').filter(h=>h.person===p.person),'remaining'),
    lines:ctx.rows('pay_line').filter(l=>l.person===p.person&&l.net>0&&l.state!=='arrived').map(l=>({run:l.run,state:l.state,amount:l.net}))
  }))
  if(ctx.action.name==='pay.list_final')return list
  const r=list.find(r=>r.id===ctx.input.person)??missing()
  if(r.state!=='needs_count'||r.gaps||r.runs||r.held||r.lines.length)bad('Finish the cash counts, runs, holds and payments before closing final pay.')
  if(!ctx.input.reference.trim())bad('Give a payment reference or explain why nothing is due.')
  return ctx.put('final_pay',{id:r.record,state:'settled',reference:ctx.input.reference.trim(),settled_at:ctx.at,settled_by:ctx.who.id})
}
export const payActions={
  'pay.list_final':{run:finalPay},'pay.settle_final':{run:finalPay},
  'pay.explain':{run:explain},
  'pay.list_runs':{run:ctx=>ctx.rows('pay_run').filter(r=>(!ctx.input.kind||r.kind===ctx.input.kind)&&(!ctx.input.year||r.from?.startsWith(ctx.input.year))&&(!ctx.input.state||(r.state==='arrived')===(ctx.input.state==='paid')))},
  'pay.make_run':{run:make},'pay.approve_run':{lookup:run,amount:ctx=>ctx.record.total,run:approve},
  'pay.send_back':{lookup:run,run:ctx=>{
    if(!['review','approved'].includes(ctx.record.state))bad('Only an open run can go back.')
    return ctx.put('pay_run',{id:ctx.record.id,state:'review',approved_by:null,approved:null,second_by:null,exports:[],reason:text(ctx.input.why),review_until:after(ctx.at,day)})
  }},
  'pay.adjust_line':{run:ctx=>edit(ctx,ctx.get('pay_line',ctx.input.line),{gross:ctx.input.amount,why:text(ctx.input.why),manual_by:ctx.who.name})},
  'pay.payout_file':{lookup:run,run:payout},'pay.mark_run':{lookup:run,run:mark},'pay.payout_columns':{run:configure},
  'pay.came_back':{run:cameBack},'pay.list_payables':{run:payables},
  'pay.list_holds':{run:ctx=>ctx.rows('pay_hold').filter(r=>(!ctx.input.state||ctx.input.state===r.state)&&(!ctx.input.who||r.person===ctx.input.who))},
  'pay.hold_line':{run:holdLine},'pay.release_line':{lookup:held,amount:ctx=>ctx.input.amount??ctx.record.remaining,run:release},
  'pay.list_people':{run:listPeople},'pay.change_account':{lookup:ctx=>ctx.input.checked_by_call?ctx.get('pay_account',ctx.input.account.id):null,run:account},
  'pay.ask_new_account':{run:ctx=>{
    const id=ctx.who.merchant??missing()
    account({...ctx,input:{...ctx.input,person:id}})
    const q=ctx.put('pay_question',{merchant:id,at:ctx.at,state:'call_existing_number'})
    return {id:q.id,state:q.state}
  }},
  'pay.answer_question':{run:ctx=>ctx.put('pay_question',{id:ctx.get('pay_question',ctx.input.question).id,answer:text(ctx.input.text),state:'answered'})},
  'pay.ledger':{run:ctx=>({months:ctx.rows('month_close'),rows:ctx.rows('journal').filter(r=>(!ctx.input.from||r.date>=ctx.input.from)&&(!ctx.input.to||r.date<=ctx.input.to)&&(!ctx.input.text||[r.from,r.to,r.why].join(' ').toLowerCase().includes(ctx.input.text.toLowerCase()))).sort((a,b)=>b.date.localeCompare(a.date)).slice((ctx.input.page-1)*100,ctx.input.page*100)})},
  'pay.add_correction':{amount:ctx=>ctx.input.amount,run:post},'pay.close_month':{run:closeMonth},
  'pay.rates':{run:ctx=>({versions:versions(ctx),current:rate(ctx,ctx.input.version)})},
  'pay.try_rate':{run:ctx=>priceOfParcel({...ctx.input,plan:ctx.input.merchant?ctx.get('merchant',ctx.input.merchant).plan:'standard',extras:(ctx.input.extras??[]).reduce((s,v)=>s+integer(v),0)},rate(ctx,ctx.input.version))},
  'pay.draft_rates':{run:draft},'pay.change_rate':{run:ctx=>{
    const r=rate(ctx,ctx.input.version)
    if(ctx.input.from<date(ctx,14)||r.state!=='draft')bad('Choose a draft and give shops at least 14 days’ notice.')
    for(const m of ctx.rows('merchant'))ctx.put('rate_notice',{merchant:m.id,from:ctx.input.from,number:r.number})
    return ctx.put('rate_version',{id:r.id,state:'active',from:ctx.input.from})
  }}
}

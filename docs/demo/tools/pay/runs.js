import {bars,comparison} from '../../ui/charts.js'
import {firstDay} from '../shared/empty.js'
import {html,button,notify,nothing,jump,line,badge,panel,metrics,csv,download} from '../../ui/view.js'
import {shell,denied} from '../../ui/shell.js'
import {ask,tools,col,num,input,select,note,flag,empty,search,includes,datePlus} from '../../ui/forms.js'
import {grid} from '../../ui/table.js'
import {dialog} from '../../ui/dialog.js'
import {filters,go} from '../../router.js'
import {money,number,sum,cents} from '../../core/money.js'

const path='/pay/runs'
const step=r=>({review:'Waiting for approval',questions:'Open for questions',asked:'Waiting for approval',part_back:'Payment came back',approved:'Approved',sent:'Sent',arrived:'Arrived'})[r.state]??flag(r.state)
const show=n=>money(n,n%100!==0)
const link=id=>path+'/'+id
const state=r=>badge(step(r),['arrived','approved','ready'].includes(r.state)?'ok':'ho')
const make=(ctx,kind='riders')=>ask(ctx,'Make a pay run',html`
  <p>Include unpaid work for this period. People have a day to ask about their lines before approval.</p>
  ${select('kind','Who to pay',['riders','merchants','partners'],kind)}
  ${input('from','From',datePlus(ctx,-6),'date')}${input('to','Through',datePlus(ctx,kind==='merchants'?2:0),'date')}`,'Make draft','pay.make_run',d=>Object.fromEntries(d),r=>go(link(r.id)))
export const hold=(ctx,r)=>ask(ctx,'Hold part of '+r.name+'’s payment',html`${line('Ready now',show(r.net))}
  ${input('amount','Amount to hold',r.net/100,'number',true,{min:.01,max:r.net/100,step:.01})}${note()}${input('until','Review by',datePlus(ctx,7),'date',true,{min:datePlus(ctx,1),max:datePlus(ctx,7)})}
  <p>The rest can go out. Someone else must release the hold.</p>`,'Hold this amount','pay.hold_line',d=>({line:r.id,amount:cents(d.get('amount')),why:d.get('why'),until:d.get('until')}))
function approve(ctx,run){
  const changes=run.lines.filter(r=>r.why)
  return ask(ctx,'Approve this pay run?',html`<h3>${run.title}</h3>${line('Made by',run.maker)}${line('People to pay',run.lines.filter(l=>l.net>0).length)}${line('On hold',show(sum(run.lines,'held')))}
    ${changes.map(r=>line(r.name,r.why))}${line('To pay now',ctx.firm.currency+' '+show(run.total))}
    <p>This lets accounts make a payment file. A person still needs to upload it to the bank.</p>`,
    'Approve '+ctx.firm.currency+' '+show(run.total),'pay.approve_run',{run:run.id},()=>go(path),{seen_version:run.version})
}
async function exportFile(ctx,r,format){
  const fields=r.formats[format],label=format==='bank_csv'?'Bank':'Mobile money'
  const response=await dialog({title:label+' file',yes:'Download CSV',body:html`<p>Choose the order of the file columns. Save the file securely.</p>
    ${fields.map((f,i)=>select(String(i),'Column '+(i+1),fields,f))}`,submit:async d=>{
      const columns=[...d.values()]
      if(columns.join()!==fields.join()){
        const save=await ctx.act('pay.payout_columns',{format,columns})
        if(!save.ok)return save
      }
      return ctx.act('pay.payout_file',{run:r.id,format},{seen_version:r.version})
    }})
  if(response?.ok){download(label+' '+r.id+'.csv',csv(response.result.rows));ctx.refresh()}
}
function runActions(ctx,r){
  const approveNow=()=>approve(ctx,r)
  const sendBack=()=>ask(ctx,'Send back to '+r.maker,note(),'Send back','pay.send_back',d=>({run:r.id,why:d.get('why')}),path,{seen_version:r.version})
  const mark=state=>ask(ctx,'Record as '+state,html`<p>Confirm the transfer with the bank first.</p>${input('reference','Transfer reference')}`,'Record as '+state,'pay.mark_run',d=>({run:r.id,state,reference:d.get('reference')}))
  const slips=()=>download('payslips.csv',csv([['Name','Pay period','Parcels','Kilometres','Fuel','Bonus','Cash held','On hold','Net','Reason'],...r.lines.map(l=>[l.name,r.title,l.parcels,l.km,(l.fuel||0)/100,(l.bonus||0)/100,(l.cash_held||0)/100,l.held/100,l.net/100,l.why])]))
  const actions=[jump(path,'All runs','bt'),button('Payslips',slips)]
  if(['review','questions','asked','draft'].includes(r.state)){
    if(ctx.demo&&ctx.user.id===r.made_by)actions.push(button('View as Peter to approve',()=>{sessionStorage.setItem('inhouse-person','peter');go(link(r.id))},'p'))
    else actions.push(button('Send back',sendBack),button('Approve',approveNow,'p','',r.made_by===ctx.user.id))
  }else if(r.state==='approved')actions.push(button('Bank file',()=>exportFile(ctx,r,'bank_csv')),button('Mobile money file',()=>exportFile(ctx,r,'mobile_money_csv')),button('Record as sent',()=>mark('sent'),'p'))
  else if(r.state==='sent')actions.push(button('Record arrival',()=>mark('arrived'),'p'))
  return actions
}
function detail(ctx,r,company){
  const adjust=()=>ask(ctx,'Correct a line',html`${input('amount','Amount before holds',r.gross/100,'number',true,{min:r.held/100,step:.01})}${note()}<p>Any earlier approval will be removed.</p>`,'Save correction','pay.adjust_line',d=>({line:r.id,amount:cents(d.get('amount')),why:d.get('why')}))
  const returned=()=>ask(ctx,'Record a returned payment',html`${select('why','Why',['closed','wrong_number','refused','other'])}${note('Notes','note')}`,'Record return','pay.came_back',d=>({line:r.id,...Object.fromEntries(d)}))
  const merchant=r.kind==='merchant'
  return panel(r.name,html`
    ${merchant?html`${line('Cash collected',show(r.cash||0))}${line('Fees and extras','−'+show(r.fee||0))}${line('Due',r.due)}${line('Goes to',r.account||'Check account')}`:
    r.per_parcel?html`${line(r.parcels+' parcels × '+show(r.per_parcel),show(r.parcels*r.per_parcel))}${line(r.km+' km × '+show(r.per_km),show(r.fuel))}${line('Bonus',show(r.bonus))}${line('Cash held','−'+show(r.cash_held))}`:nothing}
    ${line('Before holds',show(r.gross))}${line('On hold',show(r.held))}${line(r.net<0?'Owes you':'Pay now',html`<b>${company} ${show(Math.abs(r.net))}</b>`)}
    ${r.why?line(r.manual_by||'Reason',r.why):nothing}
    ${['sent','arrived'].includes(r.state)?button('Payment came back',returned):r.state==='came_back'?jump('/pay/people','Review account','bt'):html`${button('Hold part',()=>hold(ctx,r),'','',r.net<=0)} ${r.run?button('Correct amount',adjust):jump('/pay/rates','Rates and fees','bt')}`}
    ${r.held?jump('/pay/on-hold','Review holds','bt'):nothing}`,()=>filters({person:'hide'}))
}
async function one(ctx){
  const id=ctx.route.params.id,q=ctx.route.query
  const response=await ctx.act('pay.explain',{run:id})
  if(!response.ok||!response.result.title)return denied(ctx,'pay.explain',response.say||'Open your own statement to see this payment.')
  const r=response.result,rows=r.lines,merchant=r.kind==='merchants'
  const data=rows.filter(row=>includes(row,q.get('q')))
  const total=k=>sum(rows,r=>r[k]??0)
  const highest=rows.reduce((n,r)=>Math.max(n,r.net),1)
  const selected=q.has('person')?data.find(r=>r.id===q.get('person')):data[0]
  const columns=[col('name',merchant?'Merchant':'Name'),...merchant?[num('cash','Collected',show),num('fee','Fees',show)]:[col('hub_name','Hub',null,2),num('parcels','Parcels',number),col('first','First try',null,2),num('km','Km',number,2),num('fuel','Fuel',show),num('bonus','Bonus',show),num('cash_held','Cash held',show)],num('held','On hold',show),num('net','Pay now',n=>comparison(n,highest,show)),col('state','State',state)]
  if(ctx.route.key==='pay/confirm-approve')setTimeout(()=>{if(location.hash.startsWith('#/see/pay/confirm-approve'))approve(ctx,r)},0)
  const answers=(r.questions||[]).filter(r=>r.state==='open')
  const answer=q=>ask(ctx,'Answer this question',html`<p>${q.text||q.plan}</p>${note('Your answer','text')}`,'Send answer','pay.answer_question',d=>({question:q.id,text:d.get('text')}))
  return shell(ctx,{title:r.title,selected:path,hint:step(r)+' · Made by '+r.maker,actions:runActions(ctx,r),body:html`
    ${metrics([['To pay now',ctx.firm.currency+' '+show(r.total),rows.filter(l=>l.net>0).length+' people'],['On hold',show(total('held')),rows.filter(l=>l.held).length+' people'],['Parcels',number(total('parcels'))],...merchant?[['Collected',show(total('cash'))],['Fees',show(total('fee'))]]:[['Fuel',show(total('fuel'))],['Bonuses',show(total('bonus'))],['Cash still held',show(total('cash_held'))]]])}
    ${tools(search(q,'Find a person'),r.reason||'',r.approved?'Approved by '+r.approved:Date.parse(r.review_until)>Date.parse(ctx.now)?'Questions open until '+new Date(r.review_until).toLocaleString():'',...answers.map(item=>button(item.text||'Question',()=>answer(item),'s')))}
    <div class="workspace"><div class="column">${grid({columns,rows:data,selected:selected?.id,query:q,open:l=>filters({person:l.id}),caption:r.title,size:35})}</div>${selected?detail(ctx,selected,ctx.firm.currency):nothing}</div>`})
}
export async function runs(ctx){
  if(ctx.route.params.id&&['pay/run','pay/confirm-approve'].includes(ctx.route.key))return one(ctx)
  const req=await ctx.act('pay.list_runs')
  if(!req.ok)return denied(ctx,'pay.list_runs',req.say)
  const q=ctx.route.query
  const rows=ctx.route.key==='pay/first-day'?[]:req.result
  const open=rows.filter(r=>r.state!=='arrived')
  const start=()=>make(ctx)
  const out=()=>download('pay-runs.csv',csv([['Period','People','Amount','Made by','Approved by','State'],...rows.map(r=>[r.title,r.count,r.total/100,r.maker,r.approved,step(r)])]))
  const columns=[col('title','Pay run'),num('count','People',number),num('total','Total, '+ctx.firm.currency,show),col('maker','Made by'),col('approved','Approved by'),col('speed','Approved in',null,2),col('sent','Sent',null,2),col('state','State',state)]
  const inspect=r=>r.archive?dialog({title:r.title,body:html`${line('Made by',r.maker)}${line('Approved by',r.approved)}${line('People',r.count)}${line('Total',show(r.total))}${line('Arrived',r.arrived)}`}):go(link(r.id))
  return shell(ctx,{title:'Pay runs',hint:open.length+' open, '+(rows.length-open.length)+' paid',actions:[button('Export',out),button('Make a pay run',start,'p')],body:!rows.length?firstDay(ctx,{title:"Nobody has been paid from here yet",description:"Check the rates and the period to include, then make a draft.",
    options:[
      ["Check what people earn","Set fees and the amount for each delivery.","Rates and fees","/pay/rates"],
      ["Check who gets paid","Review names and payout accounts.","People","/pay/people"],
      ["Make a draft","Choose a period. Another person checks the amounts.","Make a pay run",start]
    ],fill:()=>ctx.tryData("/pay/runs")}):html`
  ${bars('Last pay runs, '+ctx.firm.currency,rows.slice(0,12).reverse().map(r=>({label:r.title,value:r.total,muted:r.state==='arrived'})),show)}
  ${tools(search(q,'Find a run'),...open.slice(0,3).map(r=>jump(link(r.id),r.title+' · '+show(r.total),'bt s')))}
  ${grid({columns,rows:rows.filter(r=>includes(r,q.get('q'))),open:inspect,query:q,caption:'Pay runs',roomy:true})}`})
}
async function merchantQuestions(ctx,questions){
  const chosen=await dialog({title:'Questions from shops',body:close=>html`
    <p>Only disputed lines wait. The rest can go into a pay run.</p>
    ${questions.map(q=>html`<div class="kv"><div><b>${q.name} · ${q.line??'Plan request'}</b><p>${q.text}</p></div>${button('Answer',()=>close(q),'s')}</div>`)}`})
  if(chosen?.id)await ask(ctx,'Answer '+chosen.name,html`<p>${chosen.line??'Plan'} · ${chosen.text}</p>${note('Your answer','text')}`,'Send answer','pay.answer_question',d=>({question:chosen.id,text:d.get('text')}))
}
export async function merchants(ctx){
  const q=ctx.route.query
  const req=await ctx.act('pay.list_payables',q.get('date')?{due_by:q.get('date')}:{})
  if(!req.ok)return denied(ctx,'pay.list_payables',req.say)
  const questions=(await ctx.act('pay.list_payables',{questions_only:true})).result??[]
  const data=req.result.filter(r=>includes(r,q.get('q')))
  const selected=q.has('person')?data.find(r=>r.id===q.get('person')):data[0]
  const columns=[col('name','Merchant'),col('owner','Owner',null,2),col('frequency','Pays out',null,2),col('due','Due'),num('parcels','Parcels',number),num('cash','COD collected',show),num('fee','What you keep',show),num('held','Held',show),num('net','Net, '+ctx.firm.currency,show),col('account','Goes to',null,2)]
  const days=Array.from({length:14},(_,i)=>datePlus(ctx,i))
  const next=n=>show(sum(data.filter(r=>r.due<=datePlus(ctx,n)&&r.net>0),'net'))
  return shell(ctx,{title:'Merchant payables',hint:data.length+' payments',actions:[questions.length?button('Shop questions · '+questions.length,()=>merchantQuestions(ctx,questions)):nothing,jump('/pay/rates','Rates and plans','bt'),button('Make a pay run',()=>make(ctx,'merchants'),'p')],body:html`
    ${metrics([['Due now',next(0)],['By '+datePlus(ctx,7),next(7)],['By '+datePlus(ctx,14),next(14)],['Owed to you',show(-sum(data.filter(r=>r.net<0),'net'))]])}
    ${data.length?bars('Net due each day, '+ctx.firm.currency,days.map(day=>({label:day.slice(8)+'/'+day.slice(5,7),value:sum(data.filter(r=>r.due===day),'net')})),show):nothing}
    ${tools(search(q,'Find a merchant'),html`<label>Due by <input type="date" .value=${q.get('date')||''} @change=${e=>filters({date:e.target.value})}></label>`)}
    <div class="workspace"><div class="column">${grid({columns,rows:data,query:q,selected:selected?.id,open:r=>filters({person:r.id}),caption:'Merchant payables'})}</div>${selected?detail(ctx,selected,ctx.firm.currency):nothing}</div>`})
}

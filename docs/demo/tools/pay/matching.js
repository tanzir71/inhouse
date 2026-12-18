import {matchStatements} from '../../rules/statement.js'
import {sum} from '../../core/money.js'
import {missing,refuse} from '../../core/schema.js'

export const fields={
  orders:{order:['Order number','order','ref','reference','order id'],phone:['Phone','mobile'],cash:['Cash taken','amount','cod','cash'],city:['City','destination','dest'],weight_kg:['Kilos','kg','wt','weight'],state:['State','status'],date:['Delivered on','placed','date'],fee_used:['Delivery fee','fee']},
  statement:{order:['Order number','ref','reference','order','order id'],phone:['Phone','mobile'],cash:['Cash taken','amount','cod','cash'],they_paid:['Paid to you','net','paid','payout amount'],payout:['Payout','inv','invoice'],charged_kg:['Billed kilos','wt','kilos','weight'],date:['Delivered on','dlv date','date'],state:['State','status'],zone:['Zone','rate']}
}
const str=x=>String(x??'').trim()
const plain=x=>str(x).toLowerCase().replace(/[_-]+/g,' ')
const bad=msg=>refuse('bad_input',msg)
export function suggestColumns(type,rows){
  let score=-1,best={}
  for(const [start,row] of rows.slice(0,15).entries()){
    const columns={start}
    let n=0
    for(const [key,labels] of Object.entries(fields[type])){
      const column=row.findIndex(cell=>labels.some(name=>plain(name)===plain(cell)))
      if(column>=0){columns[key]=column;n++}
    }
    if(n>score){score=n;best=columns}
  }
  return best
}
function numeric(value,at,whole=true){
  const n=str(value).replaceAll(',','')
  if(!/^-?\d+(\.\d+)?$/.test(n)||!Number.isFinite(+n)||whole&&!Number.isSafeInteger(+n))bad('Row '+at+' needs '+(whole?'a whole amount in the statement currency.':'a weight in kilos.'))
  return Number(n)
}
export function readRows(type,rows,options){
  if(!rows?.length)bad('Choose both files again. The earlier files have left this tab.')
  const map=options[type]??suggestColumns(type,rows)
  if(map.order==null&&(map.phone==null||map.cash==null)||map[type==='orders'?'cash':'they_paid']==null)bad('Choose an order number or phone and cash, plus the amount on each sheet.')
  const start=Number(map.start??0)
  if(!Number.isInteger(start)||start<0||start>=rows.length-1)bad('Choose the row with the column names.')
  return rows.slice(start+1).filter(r=>r.some(x=>str(x))).map((r,i)=>{
    const cell=key=>str(r[map[key]])
    const num=(key,whole=true)=>numeric(cell(key),start+i+2,whole)
    const data={order:cell('order'),phone:cell('phone'),date:cell('date'),cash:cell('cash')?num('cash'):null}
    if(!data.order&&(!data.phone||data.cash==null))bad('Check the reference on row '+(start+i+2)+'.')
    const returned=/return|undelivered/i.test(cell('state'))
    if(type==='orders'){
      if(data.cash==null)bad('Enter the cash taken on row '+(start+i+2)+'.')
      const fee=cell('fee_used')?num('fee_used'):numeric(options.fee??250,1)
      return {...data,fee_used:fee,city:cell('city'),weight_kg:cell('weight_kg')?num('weight_kg',false):0,returned,delivered:!returned,return_fee:numeric(options.return_fee??125,1)}
    }
    return {...data,they_paid:num('they_paid'),payout:cell('payout'),marked_returned:returned,other_city:/other.city/i.test(cell('zone')),charged_kg:cell('charged_kg')?num('charged_kg',false):0}
  })
}
const reason=r=>r.says.includes('never')||!r.they_paid?'never_paid':r.says.includes('twice')?'charged_twice':r.says.startsWith('Return fee')?'return_fee':'paid_less'
export function compare(files,input){
  const {columns={}}=input
  const orders=readRows('orders',files.get(input.orders),columns)
  const payments=readRows('statement',files.get(input.statement),columns)
  const report=matchStatements(orders,payments)
  const gaps=report.gaps.map(({phone,lines,...row})=>({...row,order:row.order||'Ending '+phone.slice(-4),reason:reason(row),
    date:lines[0]?.date||row.date,payout:lines.map(r=>r.payout).filter(Boolean).join(', '),line_count:lines.length}))
  for(const row of report.unmatched)if(Math.abs(row.they_paid)>=10)gaps.push({order:row.order||'Ending '+row.phone.slice(-4),city:'',date:row.date,payout:row.payout,cash:row.cash??0,
    should_pay:0,they_paid:row.they_paid,gap:-row.they_paid,reason:'in_theirs_only',says:'Only in their file',line_count:1})
  return {gaps,count:orders.length,paid:sum(payments,'they_paid'),due:sum(report.rows,'should_pay'),payouts:new Set(payments.map(r=>r.payout).filter(Boolean)).size}
}
export function makeReport(ctx,files){
  const {gaps,...stats}=compare(files,ctx.input)
  const {columns={}}=ctx.input
  const item=ctx.put('statement',{...stats,title:String(columns.title||'Statement'),state:'gaps',at:ctx.at,columns})
  const hidden=new Set(ctx.rows('gap_rule').map(r=>r.says))
  for(const row of gaps)ctx.put('gap',{...row,statement:item.id,ignored:hidden.has(row.says)})
  return item
}
export function matchingActions(files){
  const stmt=ctx=>ctx.get('statement',ctx.input.statement)
  const gap=ctx=>ctx.get('gap',ctx.input.line)
  return {
    'pay.match':{run:ctx=>makeReport(ctx,files)},
    'pay.list_statements':{run:ctx=>ctx.rows('statement').filter(s=>!ctx.input.state||s.state===ctx.input.state).reverse()},
    'pay.gaps':{lookup:stmt,run:ctx=>({...ctx.record,lines:ctx.rows('gap').filter(r=>r.statement===ctx.record.id&&(!ctx.input.reason||ctx.input.reason===r.reason)&&Math.abs(r.gap)*100>=ctx.input.over)})},
    'pay.ignore_gap':{lookup:gap,run:ctx=>{
      const {why,always}=ctx.input
      if(!why.trim())bad('Say why this is right.')
      if(ctx.record.claim)bad('Record their answer on the claim.')
      if(always)ctx.put('gap_rule',{says:ctx.record.says,why})
      for(const row of ctx.rows('gap'))if(row.id===ctx.record.id||always&&row.says===ctx.record.says&&!row.claim)ctx.put('gap',{id:row.id,ignored:true,why})
      return {ignored:true}
    }},
    'pay.send_claim':{lookup:stmt,run:ctx=>{
      const {lines,message}=ctx.input
      if(!lines.length||!message.trim()||ctx.record.state==='closed')bad('Choose at least one open line and a message.')
      const claim=ctx.put('claim',{statement:ctx.record.id,message,at:ctx.at,state:'claimed'})
      for(const id of new Set(lines)){
        const r=ctx.get('gap',id)
        if(r.statement!==ctx.record.id||r.ignored||r.claim)missing()
        ctx.put('gap',{id,claim:claim.id,answer:'looking'})
      }
      ctx.put('statement',{id:ctx.record.id,state:'claimed',claim:claim.id,message})
      return claim
    }},
    'pay.answer_claim':{lookup:gap,run:ctx=>{
      const {answer,note}=ctx.input
      if(!ctx.record.claim||ctx.get('claim',ctx.record.claim).state!=='claimed')bad('Choose an open claim.')
      return ctx.put('gap',{id:ctx.record.id,answer,note})
    }},
    'pay.close_claim':{run:ctx=>{
      const c=ctx.get('claim',ctx.input.claim)
      if(c.state!=='claimed')bad('This claim is closed.')
      const pending=ctx.rows('gap').filter(r=>r.statement===c.statement&&!r.ignored&&(!r.claim||r.claim===c.id&&r.answer==='looking'))
      if(pending.length){
        const s=ctx.put('statement',{title:'Carried forward · '+ctx.get('statement',c.statement).title,state:'gaps',at:ctx.at,count:pending.length,paid:sum(pending,'they_paid'),due:sum(pending,'should_pay'),payouts:0})
        for(const r of pending)ctx.put('gap',{...r,id:undefined,statement:s.id,claim:null,answer:null})
      }
      ctx.put('claim',{id:c.id,state:'closed'})
      ctx.put('statement',{id:c.statement,state:'closed'})
      return {moved:pending.length}
    }}
  }
}

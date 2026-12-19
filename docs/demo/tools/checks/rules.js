import {cents,integer,sum} from '../../core/money.js'
import {refuse} from '../../core/schema.js'
export const fail=text=>refuse('bad_input',text)
export const fields={status:'Status',amount:'Amount in minor units',distance:'Distance in metres',accuracy:'Phone accuracy in metres',place:'Place',ref:'Reference',subject:'Person or item',moved:'Pin moved (1 or 0)'}
export const ops={eq:'is',ne:'is not',gt:'is over',lt:'is under',ge:'is at least',le:'is at most'}
const operators={eq:'=',ne:'<>',gt:'>',lt:'<',ge:'>=',le:'<='}
const numeric=['amount','accuracy','distance','moved']
export const templates=[
  ['Delivered far from the address','parcels',7,3,['status','eq','delivered'],['distance','gt',500],['accuracy','lt',50],['moved','eq',0],['place','ne','pickup_point']],
  ['Several failed attempts','parcels',7,3,['status','eq','failed']],
  ['Large payments','pay',30,1,['amount','gt',1000000]],
  ['Repeated missed visits','visits',7,2,['status','eq','missed']],
  ['Repeated stock write-offs','plan',30,2,['status','eq','written_off']],
  ['Repeated file entries','file',30,2,['amount','ge',0]],
  ['Weak location readings','parcels',7,4,['accuracy','ge',50]],
  ['Repeated visits away from the shop','visits',14,3,['distance','gt',250],['accuracy','lt',50]],
  ['Rejected visits','visits',30,2,['status','eq','rejected']],
  ['Repeated failed payments','pay',30,2,['status','eq','failed']],
  ['Unusually large deliveries','parcels',7,1,['amount','gt',5000000]],
  ['Repeated returns to stock','plan',7,3,['status','eq','returned']],
  ['Visits without a reliable fix','visits',7,3,['accuracy','gt',100]],
  ['Deliveries beyond 2 km','parcels',14,1,['distance','gt',2000],['status','eq','delivered']],
  ['Repeated stock transfers','plan',1,5,['status','eq','moved']],
  ['Multiple sales of the same item','plan',1,5,['status','eq','sold']],
  ['Large failed deliveries','parcels',30,2,['amount','ge',500000],['status','eq','failed']],
  ['Zero value lines','file',30,1,['amount','eq',0]],
  ['Repeated refunds','file',7,2,['status','eq','refund']],
  ['Repeated denied claims','file',30,3,['status','eq','denied']],
  ['More than one payment on a day','pay',1,2,['amount','gt',0]],
  ['Large held payment','pay',30,1,['status','eq','held'],['amount','gt',100000]],
  ['Several counts for one item','plan',7,3,['status','eq','counted']],
  ['Duplicate references','file',30,2,['ref','ne','']]
].map(([name,look_at,last_days,minimum,...checks],i)=>({name,look_at,last_days,steps:[...checks.map(([field,op,value])=>({field,op,value})),{group:i===23?'ref':'subject',minimum,order:'amount'}]}))
export function compile(input){
  const {look_at,last_days,steps}=input
  if(!['parcels','pay','plan','visits','file'].includes(look_at)||!Number.isInteger(last_days)||last_days<1||last_days>365)fail('Choose a source and a window of 1 to 365 days.')
  if(!Array.isArray(steps)||steps.length<2||steps.length>13)fail('Choose a condition and how to group the results.')
  const {group,minimum,order,source}=steps.at(-1)??{}
  if(!['subject','place','ref'].includes(group)||!['amount','times','farthest'].includes(order)||!Number.isInteger(minimum)||minimum<1||minimum>10000)fail('Choose the grouping, limit and order.')
  if(look_at==='file'&&!source)fail('Choose an uploaded file.')
  const where=steps.slice(0,-1).map(({field,op,value})=>{
    if(!Object.hasOwn(fields,field)||!Object.hasOwn(ops,op)||!['number','string'].includes(typeof value)||String(value).length>100)fail('Use only listed fields and comparisons.')
    const number=numeric.includes(field)
    if(number&&(!Number.isFinite(+value)||String(value).trim()==='')||!number&&!['eq','ne'].includes(op))fail('Check the value and comparison for '+fields[field]+'.')
    return {field,op,value:number?+value:String(value)}
  })
  const query=`SELECT ${group}, COUNT(*) AS times,
       MAX(distance) AS farthest, SUM(amount) AS amount
FROM ${look_at}
WHERE day BETWEEN :start AND :end
  AND ${where.map((w,i)=>w.field+' '+operators[w.op]+' :p'+i).join('\n  AND ')}
GROUP BY ${group}
HAVING COUNT(*) >= :minimum
ORDER BY ${order} DESC LIMIT 10000`
  return {look_at,last_days,steps:[...where,{group,minimum,order,...look_at==='file'?{source}:{}}],query}
}
export function sheetData(cells){
  if(!Array.isArray(cells)||cells.length<2||cells.length>10001)fail('Add headings and 1 to 10,000 rows.')
  const header=cells[0].map(k=>String(k).trim().toLowerCase())
  const columns=header.filter(k=>['subject','day','amount','ref','place','status','distance','accuracy'].includes(k))
  if(!columns.includes('day')||!columns.includes('subject')||columns.length!==new Set(columns).size)fail('Include a day and a subject column. Use each heading once.')
  const rows=cells.slice(1).map((line,i)=>{
    const row=Object.fromEntries(columns.map(k=>[k,String(line[header.indexOf(k)]??'').trim()]))
    if(Object.values(row).some(v=>v.length>400))fail('Use shorter references and labels.')
    if(!row.subject||!/^\d{4}-\d\d-\d\d$/.test(row.day)||!Number.isFinite(Date.parse(row.day))||new Date(row.day).toISOString().slice(0,10)!==row.day)fail('Check the subject and date on row '+(i+2)+'.')
    row.ref||='Line '+(i+2)
    row.amount=cents(row.amount||0)
    for(const k of ['distance','accuracy'])if(row[k]){if(!Number.isFinite(+row[k]))fail('Check '+k+' on row '+(i+2)+'.');row[k]=+row[k]}else row[k]=null
    return row
  })
  return {rows,columns,hidden:header.length-columns.length}
}
function passes(row,{field,op,value:v}){
  const x=row[field]
  return x!=null&&({eq:x===v,ne:x!==v,gt:x>v,lt:x<v,ge:x>=v,le:x<=v})[op]
}
export function evaluate(rule,rows,from,to){
  const start=performance.now(),groups=new Map()
  const {steps,last_days}=compile(rule),{minimum,group,order}=steps.at(-1)
  if(!from||!to||from>to||Date.parse(to)-Date.parse(from)>365*86400000)fail('Choose up to a year of history.')
  const tests=steps.slice(0,-1)
  let read=0
  for(const r of rows){
    if(performance.now()-start>10000)fail('The check took more than ten seconds. Use a shorter period.')
    if(!r.day||r.day<from||r.day>to)continue
    if(++read>10000)fail('More than 10,000 rows. Choose a shorter period.')
    if(!r[group]||!tests.every(t=>passes(r,t)))continue
    const list=groups.get(r[group])??[]
    list.push(r);groups.set(r[group],list)
  }
  const all=[]
  for(const [subject,list] of groups){
    list.sort((a,b)=>a.day.localeCompare(b.day))
    let first=0,left=0,count=0
    for(let i=0;i<list.length;i++){
      while(Date.parse(list[i].day)-Date.parse(list[left].day)>=last_days*86400000)left++
      if(i+1-left>=count){first=left;count=i+1-left}
    }
    const evidence=list.slice(first,first+count),r=evidence[0]
    all.push({subject,name:group==='subject'?r.name??subject:subject,place:r.place,times:count,farthest:Math.max(...evidence.map(r=>r.distance||0)),
      amount:sum(evidence,r=>integer(r.amount??0)),evidence,person:group==='subject'?r.person:null})
  }
  const matches=all.filter(m=>m.times>=minimum).sort((a,b)=>b[order]-a[order])
  const alternatives=[...new Set([Math.max(1,minimum-1),minimum,minimum+1])].map(limit=>({limit,count:all.filter(m=>m.times>=limit).length}))
  return {matches,read,alternatives,ms:Math.ceil(performance.now()-start)}
}

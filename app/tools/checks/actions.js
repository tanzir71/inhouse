import {compile,evaluate,sheetData,fail} from './rules.js'
import {missing,refuse} from '../../core/schema.js'
import {day,after} from '../../core/clock.js'
import {holdLine} from '../pay/actions.js'
import {sum} from '../../core/money.js'
const date=(ctx,n=0)=>after(ctx.at,n*day).slice(0,10)
const rule=ctx=>ctx.get('check_rule',ctx.input.rule)
const subject=ctx=>ctx.get('check_case',ctx.input.case)
const facts=ctx=>ctx.rows('check_case')
function overview(c){
  const {evidence,reply,question,alternatives,photo,history,...rest}=c
  return {...rest,times:evidence.length,answered:!!reply}
}
function list(ctx){
  const {check,over,state}=ctx.input
  return facts(ctx).filter(r=>(!check||check===r.rule)&&r.amount>=over&&(!state||r.state===state)).map(overview)
}
function summary(ctx,r,weeks=12){
  const records=facts(ctx).filter(c=>c.rule===r.id&&c.state==='decided'&&c.decided_at>=date(ctx,-7*weeks))
  const prior=weeks===12?r.prior:null
  const active=records.filter(c=>!prior||!c.prior)
  const confirmed=active.filter(c=>c.result==='confirmed').length+(prior?.confirmed??0)
  const cleared=active.filter(c=>c.result==='cleared').length+(prior?prior.cases-prior.confirmed:0)
  const percent=confirmed+cleared?Math.round(100*confirmed/(confirmed+cleared)):null
  const trend=Array.from({length:weeks},(_,j)=>{
    const start=date(ctx,-7*(weeks-j)+1),end=date(ctx,-7*(weeks-j-1))
    const cases=records.filter(c=>c.decided_at.slice(0,10)>=start&&c.decided_at.slice(0,10)<=end)
    return {start,confirmed:cases.filter(c=>c.result==='confirmed').length,cleared:cases.filter(c=>c.result==='cleared').length}
  })
  const weak=trend.length>=4&&trend.slice(-4).every(w=>w.cleared>w.confirmed)
  return {confirmed,cleared,percent,trend,weak,prior:!!prior,kept:prior?.kept??0,hours:prior?.hours??0,
    reasons:records.filter(c=>c.result==='cleared').map(c=>c.why),waiting:facts(ctx).filter(c=>c.rule===r.id&&c.state==='open').length}
}
function sources(ctx,kind,id){
  const people=new Map(ctx.rows('person').map(p=>[p.id,p.name]))
  const person=(id)=>({person:id,subject:id,name:people.get(id)??id})
  if(kind==='parcels'){
    const parcels=new Map(ctx.rows('parcel').map(r=>[r.id,r]))
    return [...ctx.rows('check_history'),...ctx.rows('try').map(r=>{
      const p=parcels.get(r.parcel)
      return {...person(r.rider),ref:r.parcel,day:r.at.slice(0,10),amount:p?.cash??0,place:p?.hub??'',status:r.result,moved:0,distance:r.metres_away,accuracy:r.place?.accuracy_m}
    })]
  }
  if(kind==='pay')return ctx.rows('pay_line').map(l=>({...person(l.person),day:ctx.get('pay_run',l.run).to,amount:l.net,status:l.state,ref:l.id,place:l.hub_name}))
  if(kind==='visits')return ctx.rows('visit').map(r=>({...person(r.person??r.assigned_to),day:r.day??r.planned_on,status:r.state,ref:r.id,place:r.shop,distance:r.metres_away,accuracy:r.accuracy_m,amount:0}))
  if(kind==='plan')return ctx.rows('stock_move').map(r=>({subject:r.item,day:r.at.slice(0,10),status:r.kind,ref:r.id,place:r.place,amount:0}))
  const file=ctx.get('check_source',id)
  if(!file.rows)fail('Upload the file to run a check on it.')
  return file.rows
}
function start(ctx){
  const {input:i}=ctx
  if(!i.steps?.length)fail('There is no model connected. Choose the steps below.')
  const spec=compile(i)
  if(i.look_at==='file')sources(ctx,'file',spec.steps.at(-1).source)
  const name=i.catch?.trim().slice(0,200)
  if(!name)fail('Give this check a name.')
  return ctx.put('check_rule',{name,...spec,owner:ctx.who.name,state:'draft',made_by:ctx.who.id,opens_for:ctx.who.id})
}
function turnOn(ctx){
  const {record:r,input:i}=ctx
  if(r.historical)fail('Use these details to make a new rule.')
  if(!['daily','weekly','hourly'].includes(i.when.kind)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(i.when.time))fail('Choose a schedule and time.')
  const owner=ctx.get('person',i.opens_for)
  if(!ctx.can(ctx.policy,owner,ctx.actions.get('checks.get_case'),{at:ctx.at}).ok)fail('Choose a reviewer who can open cases.')
  return ctx.put('check_rule',{id:r.id,state:'on',when:i.when,opens_for:owner.id,owner:owner.name,tell_person:i.tell_person})
}
function test(ctx,live){
  const r=ctx.record,i=ctx.input
  if(r.historical||live&&r.state!=='on')fail('Open this check and choose current fields before running it.')
  const rows=sources(ctx,r.look_at,r.steps.at(-1).source)
  const result=evaluate(r,rows,live?date(ctx,1-r.last_days):i.from,live?date(ctx):i.to)
  const run=ctx.put('rule_run',{rule:r.id,version_used:r.version,kind:live?'real':'test',at:ctx.at,found:result.matches.length,read:result.read,ms:result.ms})
  const opened=[]
  for(const m of result.matches){
    const earlier=facts(ctx).filter(c=>c.rule===r.id&&(m.subject===c.subject||m.name===c.name))
    m.cleared=earlier.some(c=>c.result==='cleared')
    if(!live||earlier.some(c=>c.state==='open'||JSON.stringify(c.evidence)===JSON.stringify(m.evidence)))continue
    const id=String(Math.max(1184,...facts(ctx).map(r=>Number(r.id)||0))+1)
    const c=ctx.put('check_case',{id,rule:r.id,run:run.id,title:r.name,owner:r.owner,subject:m.subject,name:m.name,flagged_person:m.person,place:m.place,
      state:'open',amount:m.amount,opened_at:ctx.at,evidence:structuredClone(m.evidence),alternatives:['Check for a duplicate entry, a late update or a change of location.']})
    const contact=r.tell_person&&m.person?askPerson(ctx,c):{}
    opened.push({id,name:m.name,...contact})
  }
  if(live)ctx.put('check_rule',{id:r.id,last:ctx.at,found:opened.length})
  return {...result,opened}
}
function lineFor(ctx,c){
  if(!c.flagged_person)return
  return ctx.rows('pay_line').find(l=>l.person===c.flagged_person&&l.net>0&&['ready','held','approved'].includes(l.state))
}
function detail(ctx){
  const c=ctx.record,held=sum(ctx.rows('pay_hold').filter(h=>h.case===c.id),'remaining')
  return {...c,held,available:lineFor(ctx,c)?.net??0,priorCases:facts(ctx).filter(p=>p.rule===c.rule&&p.state==='decided'&&p.id!==c.id).slice(-4).map(overview)}
}
function open(c){
  if(c.state!=='open')fail('This case is already decided.')
}
function askPerson(ctx,c=ctx.record){
  open(c)
  if(!c.flagged_person)fail('There is no person linked to this record.')
  const question=ctx.input.text?.trim()||c.evidence.length+' records matched “'+c.title+'”. What happened?'
  const link=crypto.randomUUID(),until=after(ctx.at,2*day)
  for(const old of ctx.rows('links').filter(l=>l.record===c.id&&l.kind==='answer'))ctx.put('links',{id:old.id,revoked:true})
  ctx.put('links',{id:link,kind:'answer',person_id:c.flagged_person,record:c.id,until})
  ctx.put('check_case',{id:c.id,question,told_at:ctx.at,deadline:until})
  return {link,until}
}
function question(ctx){
  if(ctx.who.link?.kind!=='answer')missing()
  const c=ctx.get('check_case',ctx.who.link.record)
  if(c.flagged_person!==ctx.who.id)missing()
  const {id,question,deadline,state,reply,why,owner}=c
  return {id,question,deadline,state,reply,why,owner,evidence:c.evidence.map(({ref,time,day,distance,status})=>({ref,time,day,distance,status}))}
}
function respond(ctx){
  const c=question(ctx)
  open(c)
  if(ctx.who.link.used_at)fail('This question has already been answered.')
  if(!ctx.input.text.trim())fail('Enter your answer.')
  const prev=ctx.get('check_case',c.id)
  ctx.put('links',{id:ctx.who.link.id,used_at:ctx.at},{internal:true})
  ctx.put('check_case',{id:c.id,reply:ctx.input.text,reason:ctx.input.reason,photo:ctx.input.photo,reply_at:ctx.at,history:[...prev.history??[],{text:ctx.input.text,at:ctx.at,person:ctx.who.name}]})
  return {id:c.id}
}
function hold(ctx){
  const c=ctx.record
  open(c)
  const line=lineFor(ctx,c)
  const already=sum(ctx.rows('pay_hold').filter(h=>h.case===c.id),'remaining')
  if(!line||already+ctx.input.amount>c.amount)fail('Only hold money still due for this case.')
  const h=holdLine(ctx,{line:line.id,amount:ctx.input.amount,until:ctx.input.until,case:c.id,why:'Case '+c.id+'. '+(ctx.options.why||c.title)})
  return {id:h.id,...askPerson(ctx,c)}
}
function decide(ctx,reopen){
  const {record:c,input:i,who}=ctx
  if(!i.why.trim())fail('Give a reason.')
  if(c.flagged_person===who.id)refuse('not_allowed','Another person must decide this.')
  if(reopen&&c.state!=='decided'||!reopen&&c.state!=='open')fail('This case has already changed.')
  const history=[...c.history??[],{text:i.why,at:ctx.at,person:who.name,result:i.result??'reopened'}]
  return overview(ctx.put('check_case',{id:c.id,history,...reopen?{state:'open',why:null,decided_by:null,decided_at:null,result:null,prior:false}:
    {state:'decided',result:i.result,why:i.why,decided_at:ctx.at,decided_by:who.name,told:i.tell_person}}))
}
export function checksActions(files){
  return {
    'checks.list_cases':{run:list},'checks.get_case':{lookup:subject,run:detail},
    'checks.tell_person':{lookup:subject,run:ctx=>askPerson(ctx)},'checks.open_question':{run:question},'checks.answer':{run:respond},
    'checks.hold_pay':{lookup:subject,amount:ctx=>ctx.input.amount,run:hold},
    'checks.decide':{lookup:subject,run:ctx=>decide(ctx,false)},'checks.reopen':{lookup:subject,run:ctx=>decide(ctx,true)},
    'checks.draft_rule':{run:start},'checks.list_rules':{run:ctx=>ctx.rows('check_rule').filter(r=>!ctx.input.state||r.state===ctx.input.state).map(r=>({...r,stats:summary(ctx,r),
      ...r.id==='far'&&ctx.can(ctx.policy,ctx.who,ctx.actions.get('checks.test_rule'),{at:ctx.at}).ok?{sample:evaluate(r,ctx.rows('check_history'),date(ctx,-29),date(ctx))}:{}}))},
    'checks.test_rule':{lookup:rule,run:ctx=>test(ctx,false)},'checks.run_now':{lookup:rule,run:ctx=>test(ctx,true)},
    'checks.turn_on':{lookup:rule,run:turnOn},'checks.turn_off':{lookup:rule,run:ctx=>ctx.put('check_rule',{id:ctx.record.id,state:'off',reason:ctx.input.why})},
    'checks.accuracy':{lookup:rule,run:ctx=>summary(ctx,ctx.record,ctx.input.weeks)},
    'checks.list_files':{run:ctx=>[...['parcels','visits','pay','plan'].map(id=>({id,name:id,count:sources(ctx,id).length,state:'Live',columns:['day','ref','subject','amount','status','place',...['parcels','visits'].includes(id)?['accuracy','distance']:[]],kind:'table'})),...ctx.rows('check_source').map(({rows,...r})=>r)]},
    'checks.add_file':{run:ctx=>{
      const data=sheetData(files.get(ctx.input.file))
      const {name,refresh}=ctx.input
      if(!name.trim())fail('Give this file a name.')
      const {rows,...saved}=ctx.put('check_source',{...data,name,refresh,count:data.rows.length,kind:'file',last:ctx.at,state:'Added'})
      return saved
    }}
  }
}

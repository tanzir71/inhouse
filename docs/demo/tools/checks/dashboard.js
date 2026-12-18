import {html,button,nothing,jump,metrics,notify,badge,panel,line,download,csv,cap} from '../../ui/view.js'
import {grid} from '../../ui/table.js'
import {dialog} from '../../ui/dialog.js'
import {shell,denied} from '../../ui/shell.js'
import {tools,search,col,num,includes,select,ask,input,perform,empty} from '../../ui/forms.js'
import {go,filters} from '../../router.js'
import {sum,money,number} from '../../core/money.js'
import {readSheet} from '../../core/files.js'
import {on,off,rulePath} from './editor.js'
import {sheetData} from './rules.js'
const percent=v=>v==null?'No decisions':v+'%'
const date=s=>s?.slice(0,16).replace('T',' ')||'Never'
const runs=r=>r.cadence??(r.when?cap(r.when.kind)+' · '+r.when.time:'On request')
const keys=r=>r.last??r.last_at
const edit=r=>jump(rulePath(r.id),r.historical?'Choose current fields':'Edit a copy','bt s')
async function runNow(ctx,r){
  const res=await perform(ctx,'checks.run_now',{rule:r.id})
  if(!res.ok)return notify(res.say)
  const {opened,read}=res.result
  await dialog({title:opened.length+' new cases',yes:'Done',body:html`<p>${number(read)} records checked. Existing cases are skipped.</p>
    ${opened.map(m=>line(jump('/checks/flagged/'+m.id,m.name),m.link?jump('/q/'+m.link,'Private reply link','bt s'):nothing))}`})
  ctx.refresh()
}
export async function scheduled(ctx){
  const res=await ctx.act('checks.list_rules')
  if(!res.ok)return denied(ctx,'checks.list_rules',res.say)
  const q=ctx.route.query,data=res.result
  const rows=data.filter(r=>includes(r,q.get('q'))&&(!q.get('state')||r.state===q.get('state')))
  const r=rows.find(r=>r.id===(q.get('pick')??ctx.route.params.id))??rows[0]
  if(ctx.route.key==='checks/error-check-stopped'&&r?.error)ctx.afterShow=async()=>{
    const fix=await dialog({title:r.name,side:true,yes:'Choose current fields',back:'Back to checks',body:html`
      <p class="bad"><b>This check has stopped</b></p><p>${r.error}</p>
      ${line('Looks at',r.source)}${line('Last run',date(keys(r)))}${line('Runs',runs(r))}${line('Opens for',r.owner)}
      <h3>What was missed</h3><p>No new cases can open from this check until it runs again. Existing cases are safe.</p>
      <h3>How to fix it</h3><p>Choose a current field. Test a copy against past records, then turn on the corrected check.</p>`})
    if(fix)go(rulePath(r.id))
  }
  const columns=[col('name','Check'),col('source','Looks at',r=>r.source||cap(r.look_at)),col('when','Runs',runs),col('last','Last run',r=>date(keys(r))),
    num('found','Flagged',number),col('percent','Was right',r=>percent(r.stats.percent)),col('owner','Opens for'),col('state','State',r=>badge(r.state,r.state==='stopped'?'bad':'id'))]
  return shell(ctx,{title:'Scheduled checks',selected:'/checks/scheduled',hint:data.length+' checks',actions:[jump('/checks/new','New check','bt p')],
    counts:{'/checks/scheduled':data.length},body:html`
    ${metrics([['Running',data.filter(r=>r.state==='on'&&!r.historical).length],['Needs fixing',data.filter(r=>r.state==='stopped').length],['Drafts',data.filter(r=>r.state==='draft').length],['Waiting',sum(data,r=>r.stats.waiting)]])}
    ${tools(search(q,'Check or owner'),html`<select aria-label="State" @change=${e=>filters({state:e.target.value,pick:null,page:null})}><option value="">All states</option>
      ${['draft','on','off','stopped'].map(k=>html`<option ?selected=${q.get('state')===k}>${k}</option>`)}</select>`)}
    <div class="workspace">${grid({rows,columns,query:q,caption:'Checks',selected:r?.id,open:r=>filters({pick:r.id})})}
      ${r?panel(r.name,html`${r.error?html`<p class="bad">${r.error}</p>`:nothing}
        ${r.historical?html`<p>Past example. The original steps are unavailable. Choose current fields and save a new rule to run it.</p>`:html`
          ${line('Looks at',cap(r.look_at))}${line('Runs',runs(r))}${line('Opens for',r.owner)}${line('Asks the person',r.tell_person?'Yes':'No')}
          <pre class="rule-sql">${r.query}</pre>`}
        ${r.state==='on'&&!r.historical?button('Run now',()=>runNow(ctx,r),'p'):nothing}
        ${edit(r)} ${['on','stopped'].includes(r.state)?button('Turn off',()=>off(ctx,r),'s'):!r.historical?button('Turn it on',()=>on(ctx,r),'p'):nothing}
        ${jump('/checks/results/'+r.id,'Results','bt s')}`):nothing}</div>`})
}
function graph(trend){
  const max=Math.max(1,...trend.map(r=>r.confirmed+r.cleared))
  return html`<div class="case-plot">${trend.map(r=>html`<div title=${r.start+' · '+r.confirmed+' confirmed, '+r.cleared+' cleared'}>
    <span style=${'height:'+75*r.confirmed/max+'%;background:var(--deep)'}></span>
    <span style=${'height:'+75*r.cleared/max+'%;background:var(--tint)'}></span>
    <small>${r.start.slice(5)}</small></div>`)}</div>`
}
export async function results(ctx){
  const listing=await ctx.act('checks.list_rules')
  if(!listing.ok)return denied(ctx,'checks.list_rules',listing.say)
  const q=ctx.route.query,weeks=Number(q.get('weeks'))||12
  const rows=listing.result.map(r=>({...r,...r.stats,cases:r.stats.confirmed+r.stats.cleared})).sort((a,b)=>b.percent-a.percent)
  const r=rows.find(r=>r.id===ctx.route.params.check)??rows.find(r=>r.weak)??rows[0]
  if(!r)return shell(ctx,{title:'Results',body:empty('No checks yet','Results appear once you decide cases.',jump('/checks/new','New check','bt p'))})
  const reply=await ctx.act('checks.accuracy',{rule:r.id,weeks})
  if(!reply.ok)return denied(ctx,'checks.accuracy',reply.say)
  const s=reply.result
  const save=()=>download('checks-summary.csv',csv([['Check','Confirmed','Cleared','Open','Confirmed percent'],...rows.map(r=>[r.name,r.confirmed,r.cleared,r.waiting,r.percent])]))
  const columns=[col('name','Check'),num('cases','Decided',number),num('percent','Was right',percent),
    col('confirmed','Confirmed and cleared',r=>html`<span class="ratio-bar" title=${r.confirmed+' confirmed · '+r.cleared+' cleared'}><span style=${'width:'+(r.percent??0)+'%'}></span></span>`),num('waiting','Open',number)]
  if(ctx.demo)columns.push(num('kept','Past amount kept',v=>money(v)),num('hours','Past hours',number))
  return shell(ctx,{title:'Results',hint:'Last 12 weeks',selected:'/checks/results/first',actions:[button('Download summary',save)],body:html`
    ${metrics([['Confirmed',sum(rows,'confirmed')],['Cleared',sum(rows,'cleared')],['Waiting',sum(rows,'waiting')],['Review suggested',rows.filter(r=>r.weak).length]])}
    <div class="workspace">${grid({rows,columns,query:q,selected:r.id,caption:'Results by rule',open:r=>go('/checks/results/'+r.id)})}
    ${panel(r.name,html`<label>Trend <select @change=${e=>filters({weeks:e.target.value})}>${[4,8,12].map(n=>html`<option value=${n} ?selected=${n===weeks}>${n} weeks</option>`)}</select></label>
      ${graph(s.trend)}<p class="mu">Dark bars show confirmed cases. Light bars show cleared cases. ${s.prior?'The chart covers individual examples. Totals include earlier decisions.':''}</p>
      ${line('Confirmed',s.confirmed)}${line('Cleared',s.cleared)}${line('Was right',percent(s.percent))}
      ${s.weak?html`<p>More cases were cleared than confirmed for four weeks. Review the limits before the next run.</p>`:nothing}
      <h3>Why cases were cleared</h3>${s.reasons.length?s.reasons.map(reason=>html`<p>${reason}</p>`):html`<p>No reasons recorded yet.</p>`}
      ${edit(r)} ${r.state==='on'?button('Turn off',()=>off(ctx,r),'s'):nothing}`)}
    </div>`})
}
async function addFile(ctx){
  const answer=await dialog({title:'Add a file for checks',yes:'Add file',body:html`
    <p>Use a CSV or XLSX with a subject and a day (YYYY-MM-DD). The optional fields are ref, amount in major currency units, place, status, distance and accuracy. Other columns are ignored.</p>
    <p>Use reference codes in place of personal details. ${ctx.demo?'Use made-up data only. The selected fields are saved in this browser.':''}</p>
    ${input('name','File label')}<label class="field">File<input type="file" name="file" accept=".csv,.xlsx,.tsv" required></label>
    ${select('refresh','Expected update',['once','daily','weekly'])}`,submit:async d=>{
      const data=await readSheet(d.get('file'))
      sheetData(data)
      const file=crypto.randomUUID()
      ctx.files.set(file,data)
      try{return await perform(ctx,'checks.add_file',{file,name:d.get('name'),refresh:d.get('refresh')})}
      finally{ctx.files.delete(file);ctx.files.delete(file+':server')}
    }})
  if(answer?.ok)ctx.refresh()
}
export async function filesPage(ctx){
  const res=await ctx.act('checks.list_files')
  if(!res.ok)return denied(ctx,'checks.list_files',res.say)
  const q=ctx.route.query,rows=res.result
  const r=rows.find(r=>r.id===q.get('pick'))??rows.at(-1)
  const template=()=>download('checks.csv',csv([['day','subject','ref','status','amount','place','distance','accuracy'],[datePlus(ctx),'Team A','A-12','paid','24.50','Main office','','']]))
  return shell(ctx,{title:'Data files',hint:rows.length+' sources',actions:[button('Example file',template),button('Add a file',()=>addFile(ctx),'p')],body:html`
    <div class="workspace">${grid({rows,query:q,selected:r?.id,caption:'Data sources',open:r=>filters({pick:r.id}),columns:[
      col('name','Source',r=>cap(r.name)),num('count','Rows',number),col('refresh','Expected update',r=>r.refresh||'Live'),col('last','Last one',r=>r.last?date(r.last):'Live'),
      col('state','State',r=>badge(r.state)),col('columns','Columns in use',r=>r.columns.length)]})}
    ${r?panel(cap(r.name),html`<p>${r.historical?'Example from an earlier import. Add a current file to use these records.':'Checks can only use these fields.'}</p>
      ${r.columns.map(k=>line(k,badge('Available')))}${r.hidden?line('Hidden columns',r.hidden):nothing}
      <p>Passwords, bank account details and private notes are outside the live sources. Checks stop after 10 seconds or 10,000 rows.</p>
      ${jump('/checks/new?template='+({visits:3,parcels:0,pay:2,plan:4}[r.id]??5),'Make a check','bt p')}`):nothing}</div>`})
}

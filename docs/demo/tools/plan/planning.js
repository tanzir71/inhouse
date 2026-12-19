import {html,button,jump,badge,notify,panel,line,metrics,nothing} from '../../ui/view.js'
import {shell,denied} from '../../ui/shell.js'
import {dialog} from '../../ui/dialog.js'
import {grid} from '../../ui/table.js'
import {tools,ask,input,select,note,search,col,num,includes,tabs,datePlus,empty} from '../../ui/forms.js'
import {money,cents,number} from '../../core/money.js'
import {go,filters} from '../../router.js'
import {readSheet} from '../../core/files.js'
import {bars} from './orders.js'
export const place=ctx=>ctx.firm.default_place??'cebu'
export async function opening(ctx,sales=false){
  const result=await dialog({title:sales?'Add weekly sales':'Add opening stock',body:html`<p>Choose a CSV or XLSX with ${sales?'item code, week starting, cases sold and days out of stock':'item code and cases'} in that order, with headings. Up to 500 rows.</p>
    <label class="field">File<input type="file" name="file" required accept=".csv,.xlsx"></label>`,yes:'Import',submit:async d=>{
      const rows=await readSheet(d.get('file'))
      const lines=rows.slice(1).map(r=>sales?{item:r[0],week:r[1],cases:Number(r[2]),days_out:Number(r[3]||0)}:{item:r[0],cases:Number(r[1])})
      return ctx.act(sales?'plan.set_sales':'plan.set_stock',{place:place(ctx),lines},{once:crypto.randomUUID()})
    }})
  if(result?.ok){notify(result.result.added+' rows added');ctx.refresh()}
}
export async function suppliers(ctx){
  const q=ctx.route.query,res=await ctx.act('plan.list_suppliers',{late:q.has('late'),text:q.get('q')||''})
  if(!res.ok)return denied(ctx,'plan.list_suppliers',res.say)
  const rows=res.result
  const edit=r=>ask(ctx,r?'Edit supplier':'Add a supplier',html`${input('name','Name',r?.name)}${input('email','Order email',r?.email,'email',false)}
    ${input('phone','Mobile with country code',r?.phone,'tel',false)}${input('days','Days to arrive',r?.days??7,'number',true,{min:0,step:1})}
    ${input('smallest_order','Smallest order, '+ctx.firm.currency,(r?.smallest_order??0)/100,'number',true,{min:0,step:.01})}`,'Save supplier','plan.change_supplier',
    d=>({...Object.fromEntries([...d].filter(([,v])=>v)),days:Number(d.get('days')),smallest_order:cents(d.get('smallest_order')),...r?{supplier:r.id}:{}}))
  const make=r=>ask(ctx,'Order from '+r.name,input('budget','Available',ctx.demo?1100000:'','number'),'Make a draft','plan.draft_orders',d=>({supplier:r.id,budget:cents(d.get('budget'))}),x=>go('/plan/orders/'+x.orders[0].id))
  return shell(ctx,{title:'Suppliers',hint:rows.length+' suppliers',actions:[jump('/plan/orders/all','Purchase orders','bt'),button('Add a supplier',()=>edit(),'p')],body:html`
    ${tools(search(q,'Supplier name'),...tabs(q,'late',[[null,'All suppliers'],['1','Late orders']]))}
    ${grid({columns:[col('name','Supplier'),col('products','Products',null,2),num('days','Takes',n=>n+' days'),num('late','Late in last 12',number),num('smallest_order','Smallest order',n=>money(n)),col('change','Price',null,2),num('coming','On the way',n=>money(n)),col('actions','',r=>html`${button('Edit',()=>edit(r),'s')} ${button('Make order',()=>make(r),'s')}`)],rows,query:q,caption:'Suppliers',open:edit,roomy:true})}`})
}
export async function rules(ctx){
  const [req,vendors]=await Promise.all([ctx.act('plan.rules'),ctx.act('plan.list_suppliers')])
  if(!req.ok)return denied(ctx,'plan.rules',req.say)
  const edit=r=>ask(ctx,r?'Change rule':'Add a rule',html`<p>The last rule that matches the item wins. Leave the category empty to cover every item.</p>
    ${input('kind','Category',r?.match?.kind,'text',false)}${input('keep','Days to keep',r?.keep_days??14,'number',true,{min:1,step:1})}${input('spare','Extra days',r?.spare_days??'','number',false,{min:0,step:1})}
    ${select('round','Round to',['case','pallet','none'],r?.round)}${select('supplier','Supplier',[['','Use item supplier'],...(vendors.result??[]).map(s=>[s.id,s.name])],r?.supplier)}`,
    'Save rule','plan.change_rule',d=>({...r?{rule:r.id}:{},match:d.get('kind')?{kind:d.get('kind')}:{},round:d.get('round'),keep_days:+d.get('keep'),...d.get('spare')?{spare_days:+d.get('spare')}:{},...d.get('supplier')?{supplier:d.get('supplier')}:{}}))
  const columns=[col('name','For'),num('keep_days','Keep',n=>n+' days'),num('spare_days','Spare',n=>n+' days'),col('round','Round to'),col('supplier','From',r=>vendors.result?.find(s=>s.id===r.supplier)?.name||'Item supplier'),col('change','',r=>button('Edit',()=>edit(r),'s'))]
  return shell(ctx,{title:'Rules',hint:'The last matching rule wins',actions:[jump('/plan/reorder','Reorder','bt'),button('Add rule',()=>edit(),'p')],body:grid({rows:req.result,columns,caption:'Reorder rules',query:ctx.route.query,open:edit,sort:false,roomy:true})})
}
export async function demand(ctx){
  const all=await ctx.act('plan.stock')
  if(!all.ok)return denied(ctx,'plan.stock',all.say)
  const rows=all.result.rows,q=ctx.route.query,id=q.get('item')??rows[0]?.id
  if(!id)return shell(ctx,{title:'Demand',body:empty('Add items first','Choose an item, then add its sales history.',jump('/plan/reorder','Reorder','bt p'))})
  const res=await ctx.act('plan.demand',{item:id,weeks:4})
  if(!res.ok)return denied(ctx,'plan.demand',res.say)
  const r=res.result
  const event=()=>ask(ctx,'Add an event',html`${input('name','Name')}${input('from','From',datePlus(ctx,1),'date')}${input('to','Through',datePlus(ctx,7),'date')}${input('effect_percent','Change in sales, %',10,'number')}${select('scope','For',[[id,r.name],['all','Everything']])}`,
    'Save event','plan.add_event',d=>({name:d.get('name'),from:d.get('from'),to:d.get('to'),effect_percent:+d.get('effect_percent'),items:d.get('scope')==='all'?[]:[id]}))
  const use=async()=>{
    const d=new FormData(document.getElementById('forecast'))
    const weeks=Object.fromEntries([...d].map(([k,v])=>[k,Number(v)]))
    await ask(ctx,'Use these numbers for '+r.name,note('Why change the forecast?'),'Use these numbers','plan.set_demand',a=>({item:id,weeks,why:a.get('why')}),'/plan/reorder')
  }
  const max=Math.max(1,...r.forecast.map(w=>w.high),...r.history.map(w=>w.cases))
  return shell(ctx,{title:'Demand',hint:r.name,actions:[button('Add weekly sales',()=>opening(ctx,true)),button('Add an event',event),button('Use these numbers',use,'p')],body:html`
    <div class="workspace"><div class="visit-list">${rows.map(t=>html`<a class=${t.id===id?'on':''} href=${'#/plan/demand?item='+encodeURIComponent(t.id)}>${t.name}</a>`)}</div>
    <section class="scroll" aria-label="Demand history and forecast" tabindex="0"><div class="bh"><h2 class="h">Cases a week</h2><span class="sp"></span>Last 12 weeks · Next 4 weeks</div>
    <div class="forecast">${[...r.history.slice(-12),...r.forecast].map(w=>html`<div title=${w.week} class=${w.base!=null?'future':''}><b>${w.cases}</b>
      <div style=${'height:'+Math.max(1,w.cases*100/max)+'%'}></div>${w.high?html`<span style=${'bottom:'+w.low*100/max+'%;height:'+(w.high-w.low)*100/max+'%'}></span>`:nothing}<small>${w.week.slice(5)}</small></div>`)}</div>
    <form id="forecast"><table><thead><tr>${['Week of','Last four weeks','Last year','Events','Likely range','Your cases'].map(h=>html`<th>${h}</th>`)}</tr></thead><tbody>
    ${r.forecast.map(w=>html`<tr><td data-label="Week of">${w.week}</td><td data-label="Last four weeks">${w.base}</td><td data-label="Last year">${w.season}</td><td data-label="Events">${w.adjustment}</td><td data-label="Likely range">${w.low} to ${w.high}</td><td data-label="Your cases"><input type="number" min="0" step="1" name=${w.week} aria-label=${'Cases for '+w.week} .value=${String(w.cases)}></td></tr>`)}</tbody></table></form>
    <div class="pad">${r.events.map(e=>line(e.name,e.from+' to '+e.to+' · '+e.effect_percent+'%'))}${r.why?line('Last change',r.why):nothing}</div></section></div>`})
}

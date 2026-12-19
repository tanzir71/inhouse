import {ask,note} from '../../ui/forms.js'
import {stages} from './fields.js'
import {movement} from '../../ui/charts.js'
import {html,nothing,button,notify,badge,line,jump,download,csv} from '../../ui/view.js'
import {shell,denied} from '../../ui/shell.js'
import {dialog} from '../../ui/dialog.js'
import {grid} from '../../ui/table.js'
import {go} from '../../router.js'
import {cents,money,sum} from '../../core/money.js'
import {cashCount} from '../../rules/cash.js'

const denominations=[1000,500,200,100,50]
function counted(form){
  const data=new FormData(form)
  const notes=Object.fromEntries(denominations.map(n=>[n,Number(data.get(String(n)))]))
  return {notes,coins:cents(data.get('coins')||0)}
}
export function noteFields(due,example=false){
  const starting=example?{1000:18,500:9,200:2,coins:45}:{}
  function update(event){
    const form=event.target.form
    if(!form.checkValidity())return
    const input=counted(form)
    const value=cashCount({...input,cash_due:due})
    for(const n of denominations)form.querySelector('[data-note="'+n+'"]').textContent=money(input.notes[n]*n*100)
    form.querySelector('[data-note="coins"]').textContent=money(input.coins,true)
    form.querySelector('output').textContent='Cash counted '+money(value.counted,true)+(value.gap?' · Gap '+money(value.gap,true):' · Matches')
  }
  return html`<div class="notes"><h2 class="h">Count your notes</h2>
  ${[...denominations,'coins'].map(n=>html`<label><span>${n==='coins'?'Coins':n.toLocaleString('en-US')}</span>
    <input type="number" name=${n} min="0" step=${n==='coins'?'0.01':'1'} inputmode="decimal" .value=${String(starting[n]??0)} @input=${update}>
    <span data-note=${n}>${((starting[n]??0)*(n==='coins'?1:n)).toLocaleString('en-US')}</span></label>`)}
    <output>Cash counted ${example?'22,945':'0'}</output></div>`
}
export const countInput=(run,form)=>({run,...counted(form)})
async function deposit(ctx,bags){
  const open=bags.filter(b=>b.state!=='in_bank')
  const ok=await dialog({title:'Bank cash',body:html`<p>Record the cash on a bank slip. This does not send money.</p>
    ${open.map(b=>html`<label class="kv"><span><input type="checkbox" name="bags" value=${b.id}> ${b.run}</span> ${ctx.firm.currency} ${money(b.counted)}</label>`)}
    <label class="field">Bank slip<input name="slip" required></label>`,yes:'Record bank slip',submit:data=>{
      const selected=data.getAll('bags')
      if(!selected.length)throw Error('Choose at least one run.')
      return ctx.act('parcels.bank_cash',{bags:selected,slip:data.get('slip')},{confirm:true})
    }})
  if(ok)ctx.refresh()
}
export async function cashPage(ctx){
  const response=await ctx.act('parcels.list_cash')
  if(!response.ok)return denied(ctx,'parcels.list_cash',response.say)
  const {runs,bags,gaps}=response.result
  const runId=ctx.route.key==='parcels/cash'?null:ctx.route.params.run
  if(runId){
    const run=runs.find(r=>r.id===runId)
    if(!run)return denied(ctx,'parcels.list_cash','The run was closed or is not at this hub.')
    const save=async event=>{
      event.preventDefault()
      const form=event.currentTarget
      if(run.hub_count==null){
        const reply=await ctx.act('parcels.count_cash',countInput(runId,form),{once:crypto.randomUUID()})
        if(!reply.ok){notify(reply.say);return}
        if(!reply.result.balanced){notify('The counts differ. Add the reason before closing.');await ctx.refresh();return}
      }
      const reason=form.elements.why_short?.value
      const answer=await ctx.act('parcels.close_cash',{run:runId,...reason?{why_short:reason}:{}},{confirm:true,once:crypto.randomUUID()})
      if(!answer.ok){notify(answer.say);return}
      notify('Cash recorded for '+runId)
      go('/parcels/cash')
    }
    return shell(ctx,{title:'Count '+runId,hint:run.rider_name,selected:'/parcels/cash',
      actions:[jump('/parcels/cash','Back to cash','bt'),button('Print a slip',()=>window.print(),'','print')],
      body:html`<div class="workspace cash-count"><section class="scroll">
      <div class="bh"><b>What came back</b></div>
      <table><thead><tr><th>Stop</th><th>Customer</th><th>Collect</th><th>Paid by</th></tr></thead><tbody>
      ${run.stops.map(s=>html`<tr><td>${s.street??s.address}</td><td>${s.recipient}</td><td>${money(s.cash)}</td><td>${s.paid_by?.replaceAll('_',' ')??stages[s.status]??s.status}</td></tr>`)}</tbody></table>
      <div class="pad">${line('Cash due',ctx.firm.currency+' '+money(run.cash_due))}${line('Mobile and card',money(run.mobile))}${line('Returned',money(run.came_back))}</div>
      </section><form class="detail pad" @submit=${save}>
      ${run.hub_count==null?noteFields(run.cash_due):html`${line('Hub counted',money(run.hub_count))}<label class="field">Why the counts differ<textarea name="why_short"></textarea></label>`}
      <button class="bt p" type="submit">Take the cash, close ${run.id}</button></form></div>`})
  }
  const columns=[{key:'run',label:'Run'},{key:'rider',label:'Rider'},{key:'hub',label:'Hub',priority:3},
    {key:'cash_due',label:'Should be',numeric:true,render:r=>money(r.cash_due)},
    {key:'counted',label:'Counted',numeric:true,render:r=>money(r.counted)},
    {key:'gap',label:'Gap',numeric:true,render:r=>money(r.gap)},
    {key:'by',label:'Counted by',priority:3},{key:'state',label:'State',render:r=>badge(r.note??r.state.replaceAll('_',' '),r.gap?'ho':'ok')}]
  const settle=g=>ask(ctx,'Resolve difference for '+g.run,html`${line(g.person,money(g.amount))}<p>${g.why}</p>
    <p>Record the receipt or ledger correction here. Both counts and any existing pay run stay unchanged.</p>
    ${note('How was it settled? Include the reference.','how')}`,'Record settlement','parcels.settle_gap',d=>({gap:g.id,how:d.get('how')}))
  const back=runs.filter(r=>r.state==='back')
  const choose=()=>dialog({title:'Count a run',body:close=>html`${back.map(r=>html`<button type="button" class="menu-item" @click=${()=>{close();go('/parcels/cash/runs/'+r.id)}}>${r.id} · ${r.rider_name}</button>`)}
    ${!back.length?'No runs are back yet.':nothing}`})
  return shell(ctx,{title:'Cash',hint:ctx.firm.currency+' '+money(sum(bags.filter(b=>b.state!=='in_bank'),'counted'))+' not in the bank yet',
    actions:[button('Bank slips',()=>deposit(ctx,bags)),button('Count a run',choose,'p')],
    body:html`${movement('Cash by location, '+ctx.firm.currency,[
      ['With riders',sum(runs.filter(r=>r.state==='out'),r=>r.cash_due??0)],
      ['At the hub',sum(bags.filter(b=>b.state!=='in_bank'),'counted')],
      ['In the bank',sum(bags.filter(b=>b.state==='in_bank'),'counted')]
    ])}<div class="workspace cash-overview"><div class="column">${grid({columns,rows:bags,query:ctx.route.query,caption:'Cash handed in'})}</div>
      <div class="run-stops scroll"><div class="bh"><b>Cash due by run</b></div><div class="pad">${runs.map(r=>line(r.id+' · '+r.rider_name,money(r.cash_due)))}</div>
      <div class="bh"><b>Gaps</b></div><div class="pad">${gaps.map(g=>line(g.run+' · '+g.person,button(money(g.amount)+' · Resolve',()=>settle(g),'s')))}</div></div></div>`})
}

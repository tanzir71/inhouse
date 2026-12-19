import {cachedPage,savePage} from '../../core/outbox.js'
import {receivingLines} from '../../rules/receiving.js'
import {firstDay} from '../shared/empty.js'
import {html,button,badge,jump,notify,panel,metrics,line,download,csv,nothing} from '../../ui/view.js'
import {shell,denied} from '../../ui/shell.js'
import {grid} from '../../ui/table.js'
import {dialog} from '../../ui/dialog.js'
import {ask,input,select,note,tools,col,num,search,includes,empty,flag} from '../../ui/forms.js'
import {sum,money,cents,number} from '../../core/money.js'
import {go,filters} from '../../router.js'
const root='/plan/reorder'
const path=r=>'/plan/orders/'+encodeURIComponent(r.id)
const value=n=>money(n,n%100!==0)
const units=(ctx,n)=>ctx.firm.currency+' '+value(n)
const over=(ctx,r)=>r.total>ctx.contracts.roles.two_people_over['plan.send_orders']
export const bars=history=>html`<span class="sale-bars">${history.map(n=>html`<span style=${'height:'+Math.round(n*100/Math.max(1,...history))+'%'} title=${String(n)}></span>`)}</span>`
async function addItem(ctx){
  const reply=await ctx.act('plan.list_suppliers')
  if(!reply.ok)return notify(reply.say)
  if(!reply.result.length)return go('/plan/suppliers')
  await ask(ctx,'Add an item',html`${input('name','Item name')}${input('code','Code')}${input('kind','Category')}${select('supplier','Supplier',reply.result.map(r=>[r.id,r.name]))}
    ${input('cost','Cost of a case','','number')}${input('price','Selling price per piece','','number')}${input('per_case','Pieces per case',1,'number')}${input('per_pallet','Cases per pallet',1,'number')}`,
    'Save item','plan.save_item',d=>({...Object.fromEntries(d),cost:cents(d.get('cost')),price:cents(d.get('price')),per_case:Number(d.get('per_case')),per_pallet:Number(d.get('per_pallet'))}))
}
function why(ctx,r){
  return panel('Why '+number(r.buy)+' cases?',html`<h3>${r.name}</h3><p>${r.why}</p>
    ${line('Sold a day',r.a_day)}${line('Until it arrives',r.days_to_arrive+' days')}${line('Until the next look',r.days_until_next_look+' days')}
    <p class="buy-sum">${r.a_day} × (${r.days_to_arrive} + ${r.days_until_next_look}) = ${r.need}</p>
    ${line('Needed',r.need)}${line('Spare','+ '+r.spare)}${line('In stock','− '+r.in_stock)}${line('On the way','− '+r.coming)}
    ${line('Round up to',r.round_to===1?'A case':r.round_to+' cases')}${line('Buy',html`<b>${r.buy} cases</b>`)}
    ${line('Cost per case',value(r.unit_cost))}${line('Total',html`<b>${units(ctx,r.cost)}</b>`)}${line('Rule',r.rule)}
    ${jump('/plan/demand?item='+encodeURIComponent(r.item),'See expected sales','bt')} ${jump('/plan/rules','Rules','bt')}`,()=>filters({item:'none'}))
}
async function draft(ctx,selected,budget){
  const answer=await dialog({title:'Make supplier orders',yes:'Make drafts',body:html`${input('budget','Available this week',budget/100,'number',true,{min:0,step:.01})}
    <p>${selected.length} items, ${units(ctx,sum(selected,'cost'))}. Items with the most to lose come first. Keep supplier minimums.</p>`,
    submit:d=>ctx.act('plan.draft_orders',{items:selected.map(r=>r.id),budget:cents(d.get('budget'))},{once:crypto.randomUUID()})})
  if(answer?.ok){
    const {orders,left}=answer.result
    if(left.length)await dialog({title:'Outside this order',body:left.map(l=>line(l.name,l.reason)),yes:'See drafts'})
    go(path(orders[0]))
  }
}
export async function reorder(ctx){
  const q=ctx.route.query,req=await ctx.act('plan.runs_out',{days:90,page:Number(q.get('batch'))||1})
  if(!req.ok)return denied(ctx,'plan.runs_out',req.say)
  const rows=req.result
  const actions=[jump('/plan/rules','Rules','bt'),button('Add an item',()=>addItem(ctx))]
  if(!rows.length||ctx.route.key==='plan/first-day')return shell(ctx,{title:'What to buy',selected:root,actions,body:firstDay(ctx,{title:"Plan your first order",description:"Start with a supplier and item. Then add your stock and weekly sales.",
    options:[
      ["Add a supplier","Set the usual lead time and minimum order.","Add a supplier","/plan/suppliers"],
      ["How much is on hand?","Enter what each warehouse has today.","Choose a stock file","/plan/stock"],
      ["What sells each week?","Use previous sales to estimate demand.","Choose a sales file","/plan/demand"]
    ],fill:()=>ctx.tryData(root)})})
  const checked=new Set(q.has('picked')?q.get('picked').split(','):rows.filter(r=>r.preferred).map(r=>r.id))
  const picked=rows.filter(r=>checked.has(r.id)&&r.buy>0)
  const count=new Set(picked.map(r=>r.supplier)).size,total=sum(picked,'cost')
  const budget=ctx.demo?110000000:total
  const change=(ids,on)=>{
    for(const id of ids)on?checked.add(id):checked.delete(id)
    filters({picked:[...checked].join(',')||'-'})
  }
  const data=rows.filter(r=>includes(r,q.get('q')))
  const row=q.has('item')?data.find(r=>r.id===q.get('item')):data[0]
  let explanation
  if(row){
    const result=await ctx.act('plan.explain',{item:row.id,place:row.place})
    if(result.ok)explanation=why(ctx,result.result)
  }
  const make='Make '+count+(count===1?' order, ':' orders, ')+units(ctx,total)
  const days=n=>n==null?'No sales':n+' days'
  const columns=[col('name','Item'),col('supplier_name','Supplier'),num('in_stock','In stock',number),num('coming','Coming',number),num('a_day','A day',number),
    num('days','Lasts',n=>n<=5?badge(days(n),'ho'):days(n)),num('days_to_arrive','Arrives in',days,4),col('history','12 weeks',r=>bars(r.history),4),
    num('buy','Buy',(n,r)=>button(number(n),()=>filters({item:r.id}),'s')),num('cost','Cost, '+ctx.firm.currency,value),col('why','Why',null,4)]
  return shell(ctx,{title:'What to buy this week',hint:ctx.demo?'Mandaue warehouse':ctx.firm.name,actions:[...actions,button(make,()=>draft(ctx,picked,budget),'p','',!picked.length)],body:html`
    ${tools(search(q,'Item or supplier'),jump('/plan/orders/all','Purchase orders','bt s'),html`<span class="sp"></span>`,picked.length+' items',badge(units(ctx,budget-total)+' left',budget>=total?'ok':'ho'))}
    <div class="workspace ordering"><div class="column">${grid({rows:data,columns,query:q,caption:'Reorder',selected:row?.id,open:r=>filters({item:r.id}),select:change,checked:[...checked],roomy:true})}</div>${explanation}</div>`})
}
function amend(ctx,l){
  return ask(ctx,'Change '+l.name,html`${line('Suggested',l.suggested+' cases')}${input('cases','How many to order',l.cases,'number',true,{min:0,step:1})}${note()}`,'Change order','plan.change_line',d=>({line:l.id,cases:+d.get('cases'),why:d.get('why')}))
}
function file(ctx,r){
  download(r.id+'.csv',csv([['Order',r.id],['Supplier',r.supplier_name],['Due',r.due],['Item','Code','Cases','Price per case','Total, '+ctx.firm.currency],...r.lines.map(l=>[l.name,l.item,l.cases,l.cost/100,l.cost*l.cases/100])]))
}
async function send(ctx,orders){
  const answer=await dialog({title:'Send supplier orders?',body:html`${orders.map(r=>line(r.supplier_name,units(ctx,r.total)+(over(ctx,r)?' · Needs another yes':'')))}
    ${select('by','Send by',ctx.demo?['email','whatsapp','file']:['file','email','whatsapp'])}<p>${ctx.demo?'Made-up orders. No supplier will be contacted.':'Download a file to send yourself, or use a connected sender.'}</p>`,yes:'Send',submit:async d=>{
      const results=[]
      for(const r of orders){
        const by=d.get('by')
        const res=await ctx.act('plan.send_orders',{orders:[r.id],by},{confirm:true,once:'purchase-'+r.id+'-'+r.version+'-'+by,seen_version:r.version})
        if(res.ok&&by==='file')file(ctx,r)
        results.push({r,request:res.request,say:res.ok?flag(res.result[0].state):res.say})
      }
      return results
    }})
  if(answer){
    await ctx.refresh()
    await dialog({title:'Supplier orders',body:answer.map(a=>line(a.r.supplier_name,a.request?jump('/access/approvals?request='+a.request,'Waiting for approval','bt'):a.say)),yes:'Done'})
  }
}
async function showEvidence(ctx,id){
  const photo=await (ctx.demo?cachedPage('photo:'+id):ctx.readFile(id)).catch(()=>null)
  if(!photo)return notify('The delivery photo is unavailable.')
  const url=URL.createObjectURL(photo)
  try{await dialog({title:'Delivery photo',body:html`<img src=${url} alt="Goods at receiving" style="max-width:100%">`})}
  finally{URL.revokeObjectURL(url)}
}
function receipt(ctx,r){
  const rows=receivingLines(r.lines)
  if(!rows.length)return nothing
  const exportLines=()=>download(r.id+'-receipt.csv',csv([
    ['Order','Item','Ordered','Counted','Short','Extra','Damaged','Sent back','Accepted','Amount, '+ctx.firm.currency,'Best before','Notes'],
    ...rows.map(l=>[r.id,l.name,l.cases,l.received,l.short,l.extra,l.damaged,l.returned,l.accepted,l.owed/100,l.best_before,l.notes])]))
  return html`<h2>${r.receipt?'Received '+r.receipt:'Delivery in progress'}</h2>
    ${rows.map(l=>html`${line(l.name,l.accepted+' good · '+value(l.owed))}<p>${l.received} counted · ${l.short} short · ${l.extra} extra · ${l.damaged||0} damaged · ${l.returned} sent back${l.best_before?' · Best before '+l.best_before:''} ${l.notes}</p>`)}
    ${line(r.state==='received'?'Supplier owed':'Value before sending back',units(ctx,sum(rows,'owed')))}
    ${button('Download receipt',exportLines,'s')} ${r.photo?button('Delivery photo',()=>showEvidence(ctx,r.photo),'s'):nothing}`
}
export async function purchase(ctx){
  const res=await ctx.act('plan.list_orders')
  if(!res.ok)return denied(ctx,'plan.list_orders',res.say)
  const all=res.result,q=ctx.route.query
  const current=all.find(r=>r.id===ctx.route.params.id)
  if(!current)return shell(ctx,{title:'Purchase orders',selected:root,actions:[jump(root,'Reorder','bt p')],body:grid({rows:all,columns:[col('id','Order'),col('supplier_name','Supplier'),col('due','Due'),num('total','Amount',value),col('state','State',r=>flag(r.state))],query:q,caption:'Purchase orders',open:r=>go(path(r))})})
  if(ctx.route.key==='plan/receive'&&['sent','confirmed','part_received'].includes(current.state))return receiving(ctx,current)
  const group=all.filter(r=>r.batch===current.batch)
  const total=sum(group,'total'),budget=current.budget
  const ready=group.filter(r=>['draft','not_sent'].includes(r.state)),second=ready.filter(r=>over(ctx,r)).length
  const r=current,mayEdit=ready.includes(r),failed=ctx.route.key==='plan/error-order-not-sent'||r.state==='not_sent'
  if(failed&&mayEdit&&ctx.route.seeing)ctx.afterShow=async()=>{
    const retry=await dialog({title:'One order didn’t go out',yes:'Try again',back:'Keep the draft',body:html`
      <p>The supplier hasn’t received this order. The draft and its number are safe.</p>
      ${line(r.supplier_name,units(ctx,r.total))}${line('Order',r.id)}${line('Bring by',r.due)}
      <p>Check the address before sending again. You can also download the order and send it yourself.</p>
      ${button('Download as a file',()=>file(ctx,r))}`})
    if(retry)await send(ctx,[r])
  }
  const columns=[col('name','Item'),num('cases','Cases',number),num('cost','Each, '+ctx.firm.currency,value),col('amount','Total',l=>value(l.cost*l.cases)),col('action','',l=>mayEdit?button('Change',()=>amend(ctx,l),'s'):flag(l.why))]
  const label=second?'Send '+(ready.length-second)+' now, '+second+' after a yes':'Send '+ready.length+' orders'
  return shell(ctx,{title:'Supplier orders',selected:root,hint:units(ctx,total)+' of '+value(budget),actions:[jump(root,'Back to the list','bt'),button('Download',()=>file(ctx,r)),ready.length?button(label,()=>send(ctx,ready),'p'):nothing],body:html`
    ${failed?tools(badge('Order not sent','ho'),'The draft is saved. Check the supplier’s address or download the file.',button('Try again',()=>send(ctx,[r]),'s')):nothing}
    <div class="workspace"><div class="visit-list"><div class="bh"><b>Orders · ${group.length}</b></div>${group.map(o=>html`<a href=${'#'+path(o)} class=${o===r?'on':''}><div><b>${o.supplier_name}</b> ${value(o.total)}
      <small>${o.lines.length} items, ${sum(o.lines,'cases')} cases</small><small>${o.due}</small>${badge(o.state==='draft'&&over(ctx,o)?'Needs another yes':flag(o.state),over(ctx,o)?'ho':'ok')}</div></a>`)}
      <div class="pad">${line('Money left',value(budget-total))}${jump('/plan/orders/all','All orders','bt')}</div></div>
    <section class="scroll po-area"><article class="po-paper"><div class="bh"><h2>Purchase order ${r.id}</h2><span class="sp"></span>${r.day}</div>
      <div class="field-grid"><div><b>${ctx.firm.name}</b><p>${ctx.firm.city}</p></div><div>To <b>${r.supplier_name}</b><p>Bring by ${r.due}</p></div></div>
      ${grid({columns,rows:r.lines,caption:r.id,page:false,sort:false})}
      <div class="pad">${line('Total',html`<b>${units(ctx,r.total)}</b>`)}${r.lines.filter(l=>l.why).map(l=>line(l.name,l.why))}
      ${receipt(ctx,r)}
      ${['sent','confirmed','part_received'].includes(r.state)?jump(path(r)+'/receive','Receive order','bt p'):mayEdit?button('Send this order',()=>send(ctx,[r])):badge(flag(r.state))}</div>
    </article></section></div>`})
}
function receiving(ctx,r){
  const counts=r.lines.map((l,i)=>({...l,received:l.received??(r.preview&&i===0?228:l.cases),damaged:l.damaged??(r.preview&&i===1?8:0)}))
  const summary=()=>{
    if(counts.some(l=>!Number.isSafeInteger(l.received)||!Number.isSafeInteger(l.damaged)||l.damaged<0||l.damaged>l.received))return 'Check the counts. Damaged cases must be part of the delivery.'
    const goods=receivingLines(counts)
    const total=key=>number(goods.reduce((n,l)=>n+l[key],0))
    return `${total('cases')} ordered · ${total('accepted')} good · ${total('damaged')} damaged · ${total('short')} short · ${total('extra')} extra`
  }
  const update=e=>{
    const match=/^(qty|damage)(\d+)$/.exec(e.target.name)
    if(!match)return
    counts[+match[2]][match[1]==='qty'?'received':'damaged']=e.target.valueAsNumber
    e.currentTarget.querySelector('output').textContent=summary()
  }
  const save=async take=>{
    const form=document.getElementById('receive')
    if(!form.reportValidity())return
    const data=new FormData(form)
    const lines=r.lines.map((l,i)=>({id:l.id,received:+data.get('qty'+i),damaged:+data.get('damage'+i),best_before:data.get('date'+i),notes:data.get('note'+i)}))
    const image=data.get('photo')
    let photo
    if(image?.size){
      photo=crypto.randomUUID()
      await savePage('photo:'+photo,image)
    }
    const res=await ctx.act('plan.receive',{order:r.id,lines,...photo?{photo}:{}},{once:crypto.randomUUID(),seen_version:r.version})
    if(!res.ok)return notify(res.say)
    if(!take){notify('Counts saved. Stock is unchanged.');go(root);return}
    const goods=receivingLines(res.result.lines)
    await ask(ctx,'Take the delivery in?',html`${line('Short',sum(goods,'short'))}${line('Extra',sum(goods,'extra'))}
      ${line('Damaged',sum(goods,'damaged'))}${line('Good cases',sum(goods,'accepted'))}
      ${line('Value before sending back',units(ctx,sum(goods,'owed')))}<p>Damaged cases stay out of stock. Select any whole lines to send back.</p>${lines.map((l,i)=>html`<label class="option"><input type="checkbox" name="back" value=${l.id}> Send back ${r.lines[i].name} · ${l.received-l.damaged} good cases</label>`)}`,'Take it in','plan.take_in',d=>({order:r.id,send_back:d.getAll('back')}),'/plan/stock')
    await ctx.refresh()
  }
  return shell(ctx,{title:'Receive '+r.id,hint:r.supplier_name+' · '+r.due,selected:root,actions:[jump(root,'Back','bt'),button('Finish later',()=>save(false)),button('Take it in',()=>save(true),'p')],body:html`
    <form id="receive" class="scroll" @input=${update}><output class="receiving-totals" aria-live="polite">${summary()}</output><label class="field">${r.photo?'Replace delivery photo':'Delivery photo (optional)'}<input name="photo" type="file" accept="image/jpeg,image/png,image/webp" capture="environment"></label>
    ${r.photo?button('View saved photo',()=>showEvidence(ctx,r.photo),'s'):nothing}${r.lines.map((l,i)=>html`<div class="bh"><b>${l.name}</b><span class="sp"></span>${l.cases} ordered</div><div class="field-grid">
      ${input('qty'+i,'Counted',counts[i].received,'number',true,{min:0,step:1})}${input('damage'+i,'Damaged',counts[i].damaged,'number',true,{min:0,step:1})}
      ${input('date'+i,'Best before',l.best_before,'date',false)}${input('note'+i,'What we saw',l.notes,'text',false)}</div>`)}</form>`})
}

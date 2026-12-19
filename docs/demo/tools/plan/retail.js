import {html,button,badge,jump,notify,panel,line,metrics,iconButton,nothing} from '../../ui/view.js'
import {shell,denied} from '../../ui/shell.js'
import {grid} from '../../ui/table.js'
import {tools,ask,input,check,select,col,num,flag,datePlus,search,includes,note} from '../../ui/forms.js'
import {go,filters} from '../../router.js'
import {money,sum,number,cents} from '../../core/money.js'
import {cachedPage,savePage,forgetPage,enqueue,waiting,drain} from '../../core/outbox.js'
import {camera} from '../../ui/camera.js'
import {links} from './inventory.js'
const shopRoot='/plan/shops'
const show=n=>money(n,n%100!==0)
export async function shopOrders(ctx){
  const q=ctx.route.query,day=q.get('day')||datePlus(ctx,ctx.demo?3:1)
  const result=await ctx.act('plan.list_shop_orders',{day})
  if(!result.ok)return denied(ctx,'plan.list_shop_orders',result.say)
  const rows=result.result.filter(r=>includes(r,q.get('q')))
  const chosen=new Set(q.has('selected')?q.get('selected').split(','):rows.filter(r=>['accepted','changed','draft'].includes(r.state)).map(r=>r.id))
  const draft=rows.filter(o=>chosen.has(o.id)&&o.state==='draft'),accepted=rows.filter(o=>chosen.has(o.id)&&['accepted','changed'].includes(o.state))
  const r=rows.find(o=>o.id===q.get('pick'))??rows[0]
  const history=()=>ask(ctx,'Record earlier purchases',html`
    <p>Enter one line per item per day. A quantity of zero records a refusal. This leaves stock and accounts unchanged.</p>
    ${input('shop','Shop ID',q.get('shop')||r?.shop||'')}${input('limit','Credit limit, '+ctx.firm.currency,'','number',true,{min:0,step:.01})}
    ${note('Date (YYYY-MM-DD), item code, pieces','lines')}`,'Save purchases','plan.import_shop_orders',d=>({
      shop:d.get('shop').trim(),limit:cents(d.get('limit')),lines:d.get('lines').trim().split(/\r?\n/).map(t=>{
        const [day,item,qty]=t.trim().split(/[,\t ]+/)
        return {day,item,qty:Number(qty)}
      })}),r=>notify(r.count+' earlier orders saved.'))
  const suggest=async()=>{
    const test=await ctx.act('plan.suggest_shops',{day,dry_run:true})
    if(!test.ok)return notify(test.say)
    if(!test.result.length)return notify('No more shops have an order history and available credit for this day.')
    await ask(ctx,'Suggest orders for '+test.result.length+' shops',html`<p>Based on the last eight orders and available credit. Scarce stock is shared by usual sales.</p>
      ${line('Total',show(sum(test.result,'total')))}${test.result.slice(0,8).map(o=>line(o.name,show(o.total)))}`,'Make drafts','plan.suggest_shops',{day,dry_run:false},()=>{filters({selected:null});ctx.refresh()})
  }
  const send=()=>ask(ctx,'Send '+draft.length+' suggestions?',html`<p>Each shop gets a private link to change, accept or decline its own order.</p>${line('Total',show(sum(draft,'total')))}`,'Make and send links','plan.send_suggestions',{suggestions:draft.map(o=>o.id)},async r=>{await links(ctx,'Shop links',r,'o');ctx.refresh()})
  const accept=()=>ask(ctx,'Make '+accepted.length+' deliveries?',html`<p>Orders will go to Parcels. Reduce stock and record what each shop owes in Pay.</p>${line('Amount',show(sum(accepted,'total')))}`,'Send to Parcels','plan.accept_orders',{orders:accepted.map(o=>o.id)},r=>{
    if(ctx.demo)sessionStorage.setItem('inhouse-person','rosa')
    notify(r.parcels.length+' deliveries created.')
    go('/parcels/orders'+(r.parcels.length===1?'/'+encodeURIComponent(r.parcels[0]):''))
  })
  const columns=[col('name','Shop'),col('area','Area'),num('suggested','Suggested',show),num('total','Order, '+ctx.firm.currency,show),col('state','Answer',r=>badge(flag(r.state))),col('channel','By')]
  return shell(ctx,{title:'Shop orders',hint:rows.length+' shops',actions:[jump('/plan/demand','Promotions','bt'),button('Suggest orders',suggest),button('Send '+draft.length,send,'p','',!draft.length)],body:html`
    ${tools(html`<input type="date" aria-label="Delivery day" .value=${day} @change=${e=>filters({day:e.target.value,selected:null,page:null})}>`,search(q,'Find a shop'),button(q.has('shop')?'Record purchases for selected shop':'Earlier purchases',history,q.has('shop')?'p s':'s'),ctx.demo?jump('/o/example-order','Open shop phone','bt s'):nothing,html`<span class="sp"></span>`,button('Accept '+accepted.length+' and send to Parcels',accept,'s p','',!accepted.length))}
    <div class="workspace"><div class="column">${grid({rows,columns,query:q,caption:'Shop orders',open:o=>filters({pick:o.id}),selected:r?.id,checked:[...chosen],
      select:(ids,on)=>{for(const id of ids)on?chosen.add(id):chosen.delete(id);filters({selected:[...chosen].join(',')||'-'})}})}</div>
    ${r?panel(r.name,html`${r.lines.map(l=>html`${line(l.qty+' × '+l.name,show(l.price*l.qty))}<p class="mu">${l.reason}</p>`)}
      ${r.discount?line('Coffee discount','−'+show(r.discount)):nothing}${line('Total',show(r.total))}${r.parcel?line('Delivery',button(r.parcel,()=>{if(ctx.demo)sessionStorage.setItem('inhouse-person','rosa');go('/parcels/orders/'+encodeURIComponent(r.parcel))},'s')):nothing}`):nothing}</div>`})
}
const phone=(title,body,actions,back)=>html`<div class="phone-stage"><main class="ph rider" data-tool="plan"><div class="hd">${back?iconButton('left','Back',()=>go(back)):nothing}<h1>${title}</h1></div>
  <div class="bd">${body}</div>${actions?html`<div class="visit-bottom">${actions}</div>`:nothing}</main></div>`
function stepper(label,name,qty,after,max=10000){
  function alter(n){
    const field=document.getElementById('qty-'+name)
    field.value=Math.min(max,Math.max(0,Number(field.value)+n))
    after()
  }
  return html`<div class="visit-count"><label for=${'qty-'+name}>${label}</label>${button('−',()=>alter(-1))}
    <input id=${'qty-'+name} name=${name} type="number" min="0" max=${max} step="1" inputmode="numeric" required .value=${String(qty)} @input=${after}>${button('+',()=>alter(1))}</div>`
}
export async function shopPhone(ctx){
  const base='/o/'+encodeURIComponent(ctx.route.params.token)
  const res=await ctx.act('plan.open_shop_order').catch(()=>null)
  if(!res?.ok)return phone('Order unavailable',res?.say||'Reconnect to open this private order.')
  const r=res.result,status=ctx.route.key.endsWith('coming'),locked=!['sent','no_answer'].includes(r.state)
  if(status||locked){
    const items=r.lines.filter(l=>l.qty)
    const steps=['Order received','Delivery planned','On the way','Delivered']
    const index=({accepted:0,changed:0,confirmed:1,on_the_way:2,delivered:3})[r.state]
    const title=steps[index]??({said_no:'Order declined',returned:'Returned to the depot',cancelled:'Order cancelled'}[r.state]??'Waiting for your answer')
    return phone(title,html`
      <h2>${r.id}</h2><p>${r.name} · ${r.day}</p>
      ${index!=null?html`<ol class="shop-progress" aria-label="Delivery progress">
        ${steps.map((text,i)=>html`<li aria-current=${i===index?'step':nothing} class=${i<index?'done':''}>${text}</li>`)}
      </ol>`:nothing}
      <div class="order-summary">
        ${line(items.length+(items.length===1?' item':' items'),show(r.total+(r.discount??0)))}
        ${r.discount?line('Discount','−'+show(r.discount)):nothing}
        ${line('Total',ctx.firm.currency+' '+show(r.total))}
        ${r.parcel?line('Delivery',r.parcel):nothing}
      </div>
      <details class="shop-lines"><summary>View items</summary>${items.map(l=>line(l.qty+' × '+l.name,show(l.qty*l.price)))}</details>`,
      !locked?button('Check order',()=>go(base),'p'):index!=null&&index<3?button('Refresh delivery status',()=>ctx.refresh(),'p'):nothing,status?base:null)
  }
  function current(){
    const form=document.getElementById('order-shop'),data=new FormData(form)
    const lines=r.lines.map((l,i)=>({...l,qty:Number(data.get('l'+i))}))
    const discount=lines.some(l=>l.item==='CF-010'&&l.qty>=10)?r.discount:0
    return {lines,total:lines.reduce((s,l)=>s+l.price*l.qty,0)-discount,discount}
  }
  function update(){
    const {total,discount}=current()
    document.getElementById('due').textContent=ctx.firm.currency+' '+show(total)
    const label=document.getElementById('discount')
    if(label)label.textContent='−'+show(discount)
  }
  async function answer(yes){
    if(yes&&!document.getElementById('order-shop').reportValidity())return
    const lines=current().lines.map(({item,qty})=>({item,qty}))
    const reply=await ctx.act('plan.answer_order',{yes,lines:yes?lines:[]},{once:crypto.randomUUID()})
    if(!reply.ok)return notify(reply.say)
    go(base+'/status')
  }
  return phone('Order for '+r.day,html`<h2>${r.name}</h2><p>Your usual order. Change anything before sending it.</p>
    <form id="order-shop">${r.lines.map((l,i)=>stepper(html`<b>${l.name}</b><small class="unit-price">${money(l.price,true)} each</small>`,'l'+i,l.qty,update))}</form>
    ${r.discount?line('Coffee discount',html`<span id="discount">−${show(r.discount)}</span>`):nothing}
    ${line('Pay on delivery',html`<b id="due">${ctx.firm.currency} ${show(r.total)}</b>`)}<p>${r.owes?'You also owe '+ctx.firm.currency+' '+show(r.owes)+'.':''}</p>`,
    [button('No, thanks',()=>answer(false)),button('Yes, send it',()=>answer(true),'p')])
}
export async function counter(ctx){
  const key='count:'+ctx.route.params.token
  let r=await cachedPage(key)
  if(navigator.onLine){
    const sent=await drain(ctx,key)
    if(sent.say)notify(sent.say)
    const res=await ctx.act('plan.open_count').catch(()=>null)
    if(res?.ok){r=res.result;await savePage(key,r)}
    else if(['not_found','not_allowed','too_late'].includes(res?.code)){await forgetPage(key);return phone('Count closed',res.say)}
  }
  if(!r)return phone('No connection','Open this count once with a signal to save it here.')
  const jobs=await waiting(key)
  const pending=r.lines.filter(l=>!jobs.some(j=>j.input.lines.some(item=>item.id===l.id)))
  const shelf=pending[0]?.shelf,list=pending.filter(r=>r.shelf===shelf)
  const next=pending.find(r=>r.shelf!==shelf)
  if(!list.length)return phone('Count saved',html`<h2>${jobs.length?jobs.length+' waiting':'All shelves sent'}</h2><p>${jobs.length?'Reopen this link with a signal to finish sending.':'A different person will check any gaps.'}</p>`,jobs.length?button('Send now',ctx.refresh,'p'):nothing)
  let photo
  async function image(e){
    try{
      const blob=await camera()
      if(!blob)return
      photo=crypto.randomUUID()
      await savePage('photo:'+photo,blob)
      notify('Photo saved on this phone.')
    }catch{notify('Allow this page to use the camera and try again.')}
  }
  async function save(){
    const form=document.getElementById('counter')
    if(!form.reportValidity())return
    const d=new FormData(form)
    const lines=list.map((l,i)=>({id:l.id,cases:+d.get('cases'+i),loose:+d.get('loose'+i),damaged:d.has('damage'+i),best_before:d.get('date'+i)}))
    await enqueue(key,'plan.save_count',{count:r.id,shelf,lines,...photo?{photo}:{}})
    ctx.refresh()
  }
  return phone('Shelf '+shelf,html`<h2>${r.place} · ${r.name}</h2><p>${jobs.length} waiting to send</p>
    <form id="counter">${list.map((l,i)=>html`<h2>${l.name}</h2><p>${l.item} · ${l.per_case} in a case</p>
      ${stepper('Full cases','cases'+i,ctx.demo&&shelf==='C3'?298:0,()=>{})}
      ${stepper('Loose pieces','loose'+i,ctx.demo&&shelf==='C3'?24:0,()=>{},l.per_case-1)}
      ${check('damage'+i,'Some are damaged')}${input('date'+i,'Best before','','date',false)}`)}</form>
    ${button('Take a photo',image)}<p>The books are hidden. Count what’s here. Someone else checks any difference.</p>`,
    button(next?'Save, go to '+next.shelf:'Save count',save,'p'))
}

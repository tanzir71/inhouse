import {html,render,nothing,button,jump,badge,notify,line,download,csv} from '../ui/view.js'
import {shell,denied} from '../ui/shell.js'
import {dialog,confirmAction} from '../ui/dialog.js'
import {orderKey,orderProblem,priceOfParcel,arrival} from '../rules/price.js'
import {number,divide,sum} from '../core/money.js'
import {readSheet,parseDelimited} from '../core/files.js'
import {areas,parseOrder,guessColumns} from '../tools/parcels/fields.js'
import {printLabels} from '../tools/parcels/labels.js'
import {go} from '../router.js'

const fields=['their_number','recipient','phone','address','area','contents','kg','cash']
const headings=['Your no.','Customer','Phone','Address','Area','Inside','Kg','To collect']
const empty=()=>fields.map(()=>'')
const cells=p=>fields.map(k=>String(k==='kg'?p.weight_g/1000:k==='cash'?p.paid?'Paid':p.cash/100:p[k]??''))
function convert(row){
  const p=parseOrder(row,fields)
  if(!row[6])p.weight_g=0
  if(!row[7])p.cash=-1
  if(/^paid$/i.test(row[7])){p.cash=0;p.paid=true}
  return p
}
function inspect(rows,known,card,plan){
  const used=new Set(known.map(p=>orderKey(p.their_number)))
  return rows.map((row,i)=>{
    if(!row.some(Boolean))return {blank:true,i}
    const p=convert(row),key=orderKey(p.their_number)
    const duplicate=used.has(key)&&!!key
    const error=orderProblem(p,areas)??(!p.recipient?'recipient':p.address.length<4?'address':null)
    if(duplicate||error)return {p,i,duplicate,error:duplicate?'their_number':error==='weight_g'?'kg':error}
    used.add(key)
    const fee=priceOfParcel({...p,plan,zone:areas[p.area]},card)
    return {i,p,ready:true,price:divide(fee.total,100),cash:divide(p.cash,100)}
  })
}
function withHeaders(matrix){
  const mapping=guessColumns(matrix[0]??[])
  if(matrix[0]?.[0]==='Your no.')mapping[0]='their_number'
  if(matrix[0]?.[7]==='To collect')mapping[7]='cash'
  if(mapping.filter(Boolean).length<3)return matrix
  return matrix.slice(1).map(data=>fields.map(k=>data[mapping.indexOf(k)]??''))
}
export async function addOrders(ctx){
  const result=await ctx.act('parcels.list_orders')
  if(!result.ok)return denied(ctx,'parcels.list_orders',result.say)
  const phone=ctx.route.key.endsWith('phone-add')
  const shop=ctx.user.merchant
  const key=['inhouse-sheet',ctx.firm.id,shop,ctx.user.id,phone,ctx.demo?'demo':'server'].join('.')
  const preview=ctx.route.seeing&&/connection-dropped|confirm-placed/.test(ctx.route.key)
  const sample=ctx.demo&&shop==='mwezi'?ctx.merchantSample.map(cells):[]
  const fromStorage=()=>{try{return JSON.parse(localStorage.getItem(key))}catch{return null}}
  let rows=preview?sample:fromStorage()??(!phone&&sample.length?sample:[empty()])
  let known=result.result.rows,focus=[0,0],pending=false,history=[],placed=[],batch,interrupted=false,storage=true
  let pickup=arrival(ctx.now,1),slot='am',book=!phone
  const host=document.createElement('div')
  host.className='sheet-host'
  const edits=()=>{
    history.push(structuredClone(rows))
    if(history.length>30)history.shift()
  }
  const save=()=>{
    if(preview)return
    try{localStorage.setItem(key,JSON.stringify(rows))}catch{storage=false}
  }
  const locate=(i,j)=>{
    const input=host.querySelector('[data-cell="'+i+'-'+j+'"]')
    if(input){input.focus();input.select()}
  }
  const undo=()=>{if(!pending&&history.length){rows=history.pop();save();paint();locate(...focus)}}
  const fill=(all=false)=>{
    const [i,j]=focus
    if(!rows[i]||pending)return
    edits()
    const value=rows[i][j]||rows[i-1]?.[j]||''
    for(let k=all?0:i;k<rows.length;k++)rows[k][j]=value
    save();paint();locate(...focus)
  }
  function paste(matrix,i,j,replace=false){
    if(pending)return
    if(i+matrix.length>500||matrix.some(row=>j+row.length>fields.length)){notify('Paste up to 500 rows in the eight columns shown.');return}
    edits()
    if(replace)rows=[]
    matrix.forEach((row,n)=>{
      rows[i+n]??=empty()
      row.forEach((cell,m)=>rows[i+n][j+m]=cell.trim())
    })
    if(!rows.length)rows=[empty()]
    save();paint();locate(i,j)
  }
  async function upload(){
    const picker=document.createElement('input')
    picker.type='file';picker.accept='.csv,.tsv,.xlsx'
    picker.onchange=async()=>{
      if(!picker.files.length)return
      try{paste(withHeaders(await readSheet(picker.files[0])),0,0,true)}catch(error){notify(error.message)}
    }
    picker.click()
  }
  async function start(){
    if(pending||!await confirmAction('Start a fresh sheet?','Orders already placed stay with the courier. You can undo clearing this sheet.','Start again'))return
    edits();rows=[empty()];placed=[];interrupted=false;save();paint()
  }
  function move(event,i,j){
    const command=event.ctrlKey||event.metaKey
    if(command&&['z','d'].includes(event.key.toLowerCase())){
      event.preventDefault()
      event.key.toLowerCase()==='z'?undo():fill()
      return
    }
    const to={ArrowLeft:[i,j-1],ArrowRight:[i,j+1],ArrowDown:[i+1,j],ArrowUp:[i-1,j],Enter:[i+1,j]}[event.key]
    if(!to||event.altKey||event.shiftKey)return
    event.preventDefault()
    if(to[0]===rows.length&&rows.length<500){rows.push(empty());paint()}
    locate(...to)
  }
  function input(row,i,j,issue){
    const invalid=issue.error===fields[j]
    return html`<input aria-label=${headings[j]+' row '+(i+1)} aria-invalid=${invalid?'true':'false'} ?disabled=${pending}
      data-cell=${i+'-'+j} .value=${row[j]} list=${j===4?'delivery-areas':nothing} autocomplete="off" inputmode=${j===6||j===7?'decimal':j===2?'tel':'text'}
      @focus=${()=>{focus=[i,j]}} @keydown=${e=>move(e,i,j)} @paste=${e=>{
        const text=e.clipboardData.getData('text/plain')
        if(!/[\t\n]/.test(text))return
        e.preventDefault()
        try{paste(withHeaders(parseDelimited(text,'\t')),i,j)}catch(error){notify(error.message)}
      }} @input=${e=>{edits();rows[i][j]=e.target.value;save();paint()}}>`
  }
  function complete(){
    const ids=placed.map(p=>p.id)
    return html`<div class="sheet-result" role="status"><div><b>${ids.length} orders placed</b><p>${interrupted?'The connection dropped. Only the orders still on this sheet will be sent.':'The remaining rows stay on this sheet.'}</p></div>
      ${button('Print labels',()=>printLabels(ctx,ids))}${preview?badge('Separate example'):jump('/m/orders?picked='+ids.join(','),'Open orders','bt')}
      ${batch?button('Undo sheet',async()=>{
        if(!await confirmAction('Undo these orders?','You have an hour, as long as no parcel has moved.','Undo orders'))return
        const reply=await ctx.act('parcels.undo_import',{import:batch},{confirm:true})
        if(!reply.ok){notify(reply.say);return}
        rows=known.filter(p=>p.import===batch).map(cells).concat(rows.filter(row=>row.some(Boolean)))
        known=known.filter(p=>p.import!==batch)
        placed=placed.filter(p=>!ids.includes(p.id));batch=null;save();paint()
      }):nothing}</div>`
  }
  async function submit(ready,cut=false,example=false){
    if(!ready.length||pending)return
    const sending=cut?ready.slice(0,14):ready
    const input={orders:sending.map(r=>r.p),...(book?{pickup:{day:pickup,slot}}:{})}
    if(!example&&!cut&&!await confirmAction('Place '+sending.length+' orders?',html`The courier will see these orders now. ${book?'Pickup on '+pickup+'.':''} You can undo the sheet for one hour if none has moved.`,'Place orders'))return
    pending=true;paint()
    try{
      const reply=await ctx.act('parcels.add_order',input,{once:crypto.randomUUID()})
      if(!reply.ok){notify(reply.say);return}
      const result=reply.result
      const accepted=new Set(result.added.map(r=>r.their_number))
      const remove=new Set(sending.filter(r=>accepted.has(orderKey(r.p.their_number))).map(r=>r.i))
      rows=rows.filter((r,i)=>!remove.has(i))
      if(!rows.length)rows=[empty()]
      batch=result.import
      placed=result.added
      history=[]
      interrupted=cut
      save()
      const refreshed=await ctx.act('parcels.list_orders')
      if(refreshed.ok)known=refreshed.result.rows
      if(!placed.length)notify('No new orders placed. Check the rows marked below.')
      if(phone&&placed.length)go('/m/orders/'+placed[0].id)
    }catch{interrupted=true;notify('Connection dropped. Your sheet is saved. Retry to add only missing orders.')}
    finally{pending=false;paint()}
  }
  function paint(){
    const issues=inspect(rows,known,ctx.contracts.card,known[0]?.plan??'small_shop')
    const ready=issues.filter(r=>r.ready),fix=issues.filter(r=>r.error&&!r.duplicate),duplicates=issues.filter(r=>r.duplicate)
    const cash=sum(ready,'cash'),cost=sum(ready,'price')
    const jumpTo=issue=>locate(issue.i,fields.indexOf(issue.error))
    const totals=html`<div class="sheet-bill">
      <h2>${ready.length} ready to place</h2>
      ${line('Cash to collect','KES '+number(cash))}${line('Delivery, weight and cash fee','−'+number(cost))}
      ${line('You get, if all are delivered',html`<b>KES ${number(cash-cost)}</b>`)}
      <label class="sheet-book"><input type="checkbox" .checked=${book} @change=${e=>{book=e.target.checked;paint()}}> Book a pickup</label>
      ${book?html`<div class="sheet-book"><input type="date" aria-label="Pickup date" min=${ctx.now.slice(0,10)} .value=${pickup} @change=${e=>{pickup=e.target.value;paint()}}>
        <select aria-label="Pickup window" @change=${e=>slot=e.target.value}><option value="am">9 am to noon</option><option value="noon">Noon to 3 pm</option><option value="pm">3 to 6:30 pm</option></select></div>
        <small>City deliveries from ${pickup?arrival(pickup,1):'the next working day'}</small>`:nothing}
      ${button(pending?'Placing…':phone?'Place order':interrupted?'Send the remaining '+ready.length:'Place '+ready.length+' orders',()=>submit(ready),'p','',pending||!ready.length)}
      ${ctx.demo&&!phone&&ready.length>14?button('Try losing the connection at 14',()=>submit(ready,true),'n','',pending):nothing}
    </div>`
    render(html`<datalist id="delivery-areas">${Object.keys(areas).map(area=>html`<option value=${area}></option>`)}</datalist>
    ${placed.length?complete():nothing}
    ${phone?html`<div class="merchant-scroll"><div class="shop-card single-order">${headings.map((name,j)=>html`<label class="field">${name}${input(rows[0],0,j,issues[0])}</label>`)}${totals}</div></div>`:html`
    <div class="fl">${button('Undo',undo,'','',!history.length)}${button('Fill down',()=>fill())}${button('Same for all',()=>fill(true))}
      <span>Type, or paste straight from Excel.</span><span class="sp"></span>${storage?'Saved on this computer as you go':'Storage unavailable. Keep this tab open.'}</div>
    <div class="sheet-layout"><div class="sheet-scroll"><table class="merchant-sheet" aria-label="Orders to place"><thead><tr><th></th>${headings.map(h=>html`<th>${h}</th>`)}<th>Price</th><th></th></tr></thead>
      <tbody>${rows.map((row,i)=>html`<tr class=${issues[i].duplicate?'duplicate':''}><td>${i+1}</td>${row.map((_,j)=>html`<td>${input(row,i,j,issues[i])}</td>`)}
        <td class="r">${issues[i].duplicate?'Here':issues[i].price??''}</td><td>${button('×',()=>{edits();rows.splice(i,1);if(!rows.length)rows.push(empty());save();paint()},'n','',pending)}</td></tr>`)}
        <tr><td>${rows.length+1}</td><td colspan="10">${button('Next row',()=>{rows.push(empty());paint();locate(rows.length-1,0)},'n','plus',rows.length>=500||pending)}</td></tr>
      </tbody></table></div>
    <aside class="sheet-check"><h2>${rows.filter(row=>row.some(Boolean)).length} rows</h2>
      ${badge(ready.length+' ready','ok')} ${badge(fix.length+' to fix','no')} ${badge(duplicates.length+' already here','ho')}
      <div class="parcel-dots" aria-hidden="true">${issues.map(r=>html`<i data-state=${r.ready?'ready':r.duplicate?'duplicate':r.blank?'blank':'error'}></i>`)}</div>
      ${fix.concat(duplicates).map(issue=>html`<button @click=${()=>jumpTo(issue)}><b>Row ${issue.i+1} · ${issue.p.their_number}</b>
        <small>${issue.duplicate?'This order number is already here.':'Check '+headings[fields.indexOf(issue.error)].toLowerCase()+'.'}</small></button>`)}
      ${totals}</aside></div>`}`,host)
  }
  if(preview){
    const ready=inspect(rows,known,ctx.contracts.card,'small_shop').filter(r=>r.ready)
    const count=ctx.route.key.endsWith('connection-dropped')?14:21
    const already=known.filter(p=>sample.some(r=>r[0]===p.their_number)&&p.their_number!=='MW-2214')
    if(already.length<count&&ready.length)await submit(ready.slice(0,count-already.length),count===14,true)
    else{
      placed=already
      batch=already[0]?.import
      rows=rows.filter(r=>!placed.some(p=>p.their_number===r[0]))
    }
    interrupted=count===14&&already.length<=14
    const remaining=inspect(rows,known,ctx.contracts.card,'small_shop').filter(r=>r.ready)
    if(placed.length)ctx.afterShow=async()=>{
      const retry=interrupted&&remaining.length
      const ids=placed.map(p=>p.id)
      const proceed=await dialog({title:retry?'The connection dropped. '+ids.length+' of '+(ids.length+remaining.length)+' are placed':ids.length+' orders placed',
        yes:retry?'Send the other '+remaining.length:'Fix the other rows',back:retry?'Keep them for later':'Close',body:html`
        <p>${retry?'Nothing was lost. Only the rows still waiting will be sent. The courier can already see the others.':'Your courier can see these orders. You can now print their labels and tell your customers.'}</p>
        ${retry?html`<div class="order-progress" aria-hidden="true">${[...placed,...remaining].map((_,i)=>html`<i class=${i<placed.length?'sent':''}></i>`)}</div>
          ${remaining.map(({p})=>line(p.their_number+' · '+p.recipient,'KES '+number(p.cash/100)))}`:
          html`${line('Print '+ids.length+' labels',button('Print labels',()=>printLabels(ctx,ids),'s'))}
          ${line('Order numbers',button('Copy numbers',async()=>{await navigator.clipboard.writeText(ids.join('\n'));notify('Order numbers copied.')},'s'))}
          ${line('Pickup',pickup+' · 9 am to noon')}<p>Review the remaining rows on this sheet. An order already with the courier will stay out of the next batch.</p>`}
        <p>You can undo this sheet for an hour if no parcel has moved.</p>`})
      if(proceed&&retry)await submit(remaining,false,true)
      else if(proceed)locate(0,0)
    }
  }
  paint()
  return shell(ctx,{title:phone?'Add an order':'Add orders',selected:'/m/add',hint:phone?ctx.shopName:'Up to 500 rows',
    actions:phone?jump('/m/add','Paste a sheet','bt'):[button('Our sheet to fill in',()=>download('orders.csv',csv([headings]))),button('Upload a file',upload),button('Start again',start)],body:host})
}

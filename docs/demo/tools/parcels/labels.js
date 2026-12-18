import {html,nothing,button,notify,jump,line} from '../../ui/view.js'
import {dialog} from '../../ui/dialog.js'
import {shell,denied} from '../../ui/shell.js'
import {grid} from '../../ui/table.js'
import {filters,go} from '../../router.js'
import {money} from '../../core/money.js'
import {svg} from '../../vendor/lit-html.js'

const formats={thermal_100x150:'100 × 150 mm',thermal_50x30:'50 × 30 mm',a4_8:'Eight on A4'}
const symbols='0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%*'
// Code 39. A set bit means a wide element. Even indexes are dark bars.
const patterns=[0x034,0x121,0x061,0x160,0x031,0x130,0x070,0x025,0x124,0x064,
  0x109,0x049,0x148,0x019,0x118,0x058,0x00d,0x10c,0x04c,0x01c,
  0x103,0x043,0x142,0x013,0x112,0x052,0x007,0x106,0x046,0x016,
  0x181,0x0c1,0x1c0,0x091,0x190,0x0d0,0x085,0x184,0x0c4,0x0a8,0x0a2,0x08a,0x02a,0x094]
export function barcode(id){
  let x=12
  const bars=[]
  for(const char of '*'+id+'*'){
    const mask=patterns[symbols.indexOf(char)]
    if(!mask)throw Error('This number cannot be printed as a barcode.')
    for(let i=0;i<9;i++){
      const width=(mask&(1<<(8-i)))?3:1
      if(i%2===0)bars.push(svg`<rect x=${x} y="0" width=${width} height="40" fill="#000"/>`)
      x+=width
    }
    x++
  }
  return html`<svg class="barcode" viewBox=${'0 0 '+(x+11)+' 40'} preserveAspectRatio="none" role="img" aria-label=${'Barcode for '+id}>${bars}</svg>`
}
function sticker(ctx,row,options){
  return html`<article class="sticker">
    <div class="label-heading"><b>${ctx.firm.name}</b><span>1 of 1</span></div>
    <div class="shelf"><strong>${row.shelf??row.area.slice(0,3).toUpperCase()}</strong><span>${row.area}</span></div>
    <b>${row.recipient}</b><div>${row.address}</div><div class="extra">${row.landmark??row.note}</div>
    ${options.phone?html`<div class="extra">${row.phone}</div>`:nothing}
    ${options.contents?html`<div class="extra">${row.contents}</div>`:nothing}
    <div class="label-money">${row.cash&&!row.paid?'Take in cash KES '+money(row.cash):'Paid'} <span class="extra">${row.weight_g/1000} kg</span></div>
    ${barcode(row.id)}<b class="label-id">${row.id}</b><div class="extra">${row.merchant_name}</div>
  </article>`
}
export async function printLabels(ctx,ids,format='thermal_100x150',options={phone:true}){
  const result=await ctx.act('parcels.print_labels',{parcels:ids,label:format},{once:crypto.randomUUID()})
  if(!result.ok){notify(result.say);return}
  const {render}=await import('../../vendor/lit-html.js')
  const print=document.createElement('div')
  print.className='print-labels '+format
  render(html`${result.result.parcels.map(row=>sticker(ctx,row,options))}`,print)
  document.body.append(print)
  document.body.classList.add('printing-labels')
  window.addEventListener('afterprint',()=>{print.remove();document.body.classList.remove('printing-labels')},{once:true})
  await document.fonts.ready
  window.print()
}
export async function labelsPage(ctx){
  const reply=await ctx.act('parcels.list_orders')
  if(!reply.ok)return denied(ctx,'parcels.list_orders',reply.say)
  const {rows}=reply.result,q=ctx.route.query
  const ids=q.has('ids')?q.get('ids').split(',').filter(Boolean):rows.slice(0,14).map(r=>r.id)
  const selection=rows.filter(r=>ids.includes(r.id))
  const current=rows.find(r=>r.id===q.get('parcel'))??selection[0]??rows[0]
  if(!current)return shell(ctx,{title:'Labels and scans',body:jump('/parcels/orders','Add an order first')})
  const format=Object.hasOwn(formats,q.get('size'))?q.get('size'):'thermal_100x150'
  const options={phone:q.get('phone')!=='no',contents:q.get('contents')==='yes'}
  function select(values,checked){
    const picked=new Set(ids)
    for(const id of values)checked?picked.add(id):picked.delete(id)
    filters({ids:[...picked].join(',')||'none'})
  }
  const columns=[{key:'id',label:'Parcel'},{key:'recipient',label:'To'},{key:'area',label:'Area'},{key:'shelf',label:'Shelf',priority:3},{key:'merchant_name',label:'Shop',priority:2}]
  return shell(ctx,{title:'Labels and scans',hint:'Kilimani',actions:[
    button('Find a parcel by scan',async()=>{
      const id=await dialog({title:'Scan the parcel number',body:html`<input name="id" required autofocus aria-label="Parcel">`,
        submit:d=>{const id=d.get('id').toUpperCase().trim();if(!rows.some(p=>p.id===id))throw Error('Parcel not found.');return id},yes:'Find parcel'})
      if(id)filters({parcel:id})
    }),button('Test print',()=>printLabels(ctx,[current.id],format,options),'','print'),
    button('Print '+selection.length+' labels',()=>printLabels(ctx,selection.map(p=>p.id),format,options),'p','',!selection.length)],
    body:html`<div class="workspace label-page"><div class="scroll pad"><div class="bh"><b>On the label</b>
    <label class="f">Size<select @change=${e=>filters({size:e.target.value})}>${Object.entries(formats).map(([key,title])=>html`<option value=${key} ?selected=${format===key}>${title}</option>`)}</select></label></div>
    <div class=${'preview-label '+format}>${sticker(ctx,current,options)}</div>
    ${['phone','contents'].map(key=>html`<label class="kv">${key==='phone'?'Phone number':'What’s inside'}<input type="checkbox" .checked=${options[key]} @change=${e=>filters({[key]:e.target.checked?'yes':'no'})}></label>`)}
    <p class="mu">Print at actual size. Turn off page headers and footers.</p></div>
    <section class="column"><div class="bh"><b>Waiting to print</b> ${selection.length}</div>
    ${grid({caption:'Labels and scans',columns,rows,query:q,checked:ids,select,selected:current.id,open:r=>filters({parcel:r.id})})}</section></div>`})
}

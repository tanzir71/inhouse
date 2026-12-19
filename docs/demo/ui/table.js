import {html,nothing,glyph,button} from './view.js'
import {filters} from '../router.js'

const collator=new Intl.Collator('en',{numeric:true,sensitivity:'base'})
const read=(col,row)=>col.value?col.value(row):row[col.key]
export function grid({columns,rows,caption,open,selected,query=new URLSearchParams(),size=25,roomy=false,footer=nothing,sort=true,page=true,select,checked=[]}){
  const key=query.get('sort'),direction=query.get('order')==='desc'?-1:1
  const col=columns.find(c=>c.key===key)
  const data=sort&&col?[...rows].sort((a,b)=>{
    const x=read(col,a),y=read(col,b)
    return direction*(typeof x==='number'&&typeof y==='number'?x-y:collator.compare(x??'',y??''))
  }):rows
  const max=Math.max(1,Math.ceil(data.length/size))
  const current=page?Math.min(max,Math.max(1,parseInt(query.get('page'),10)||1)):1
  const start=(current-1)*size, visible=page?data.slice(start,start+size):data
  const sortBy=c=>filters({sort:c.key,order:c===col&&direction===1?'desc':null,page:null})
  function move(event,row){
    if(event.target!==event.currentTarget)return
    if(event.key==='Enter'&&open){event.preventDefault();open(row);return}
    if(event.key===' '&&select){event.preventDefault();select([row.id],!checked.includes(row.id));return}
    const tr=event.currentTarget
    const next={ArrowDown:tr.nextElementSibling,ArrowUp:tr.previousElementSibling,Home:tr.parentNode.firstElementChild,End:tr.parentNode.lastElementChild}[event.key]
    if(next){event.preventDefault();tr.tabIndex=-1;next.tabIndex=0;next.focus()}
  }
  return html`<div class="records"><div class="scroll">
  <table class=${roomy?'t2 interactive':'interactive'} aria-label=${caption}><thead><tr>
  ${select?html`<th class="pick"><input type="checkbox" aria-label="Select this page" .checked=${!!visible.length&&visible.every(r=>checked.includes(r.id))} @change=${e=>select(visible.map(r=>r.id),e.target.checked)}></th>`:nothing}
  ${columns.map(c=>html`<th scope="col" class=${c.numeric?'r':''} data-priority=${c.priority??1} aria-sort=${col===c?(direction===1?'ascending':'descending'):nothing}>
  ${sort&&c.label&&c.sort!==false?html`<button data-sort=${c.key} @click=${()=>sortBy(c)}>${c.label} ${col===c?glyph(direction===1?'up':'down',11):nothing}</button>`:c.label}</th>`)}
  </tr></thead><tbody>${visible.map((r,i)=>html`<tr data-record=${r.id} aria-current=${r.id===selected?'true':nothing} tabindex=${i===0?0:-1} class=${r.id===selected||checked.includes(r.id)?'sel':''}
  @keydown=${e=>move(e,r)} @click=${e=>{if(open&&!e.target.closest('button,a,input,select,label,textarea'))open(r)}} data-opens=${!!open}>
  ${select?html`<td class="pick"><input type="checkbox" aria-label=${'Select '+r.id} .checked=${checked.includes(r.id)} @change=${e=>select([r.id],e.target.checked)}></td>`:nothing}
  ${columns.map(c=>html`<td class=${c.numeric?'r':''} data-priority=${c.priority??1}>${c.render?c.render(r):read(c,r)}</td>`)}
  </tr>`)}</tbody></table>
  ${!data.length?html`<p class="empty">No matching rows. Try another search.</p>`:nothing}
  </div>${footer}${page?html`<div class="pg"><span>${data.length?start+1:0} to ${start+visible.length} of ${data.length.toLocaleString('en-US')}</span>
  <span>${size} a page</span><span class="sp"></span>
  ${button('Previous',()=>filters({page:current-1}),'s','left',current===1)}${button('Next',()=>filters({page:current+1}),'s','right',current===max)}</div>`:nothing}</div>`
}

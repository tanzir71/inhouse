import {html,button,nothing,line,notify,glyph} from '../../ui/view.js'
import {shell,denied} from '../../ui/shell.js'
import {dialog} from '../../ui/dialog.js'
import {go} from '../../router.js'
import {money,sum} from '../../core/money.js'
import {parseDelimited,readSheet} from '../../core/files.js'
import {columnNames,guessColumns,areas} from './fields.js'

export async function pickSheet(ctx,paste=false){
  const result=await dialog({title:paste?'Paste orders':'Choose an order file',body:html`
    <p>${ctx.demo?'Use made-up orders only. Your changes stay in this browser.':'Choose a CSV or XLSX file with a header row.'}</p>
    ${paste?html`<label class="field">Copy rows with the column names<textarea name="text" rows="10" required autofocus></textarea></label>`:
      html`<label class="field">Up to 10 MB and 50,000 rows<input type="file" name="file" required accept=".csv,.xlsx,.tsv"></label>`}`,
    yes:'Match columns',submit:async data=>{
      const file=data.get('file')
      const cells=file?await readSheet(file):parseDelimited(data.get('text'))
      if(cells.length<2)throw Error('Include the column names and at least one order.')
      return {cells,name:file?.name??'Pasted orders'}
    }})
  if(!result)return
  const id=crypto.randomUUID()
  ctx.files.set(id,result.cells)
  ctx.files.set(id+':name',result.name)
  go('/parcels/import?file='+id)
}

export async function importPage(ctx){
  const file=ctx.route.query.get('file')??'sample'
  const cells=ctx.files.get(file)
  if(!cells)return shell(ctx,{title:'Bring in orders',body:html`<div class="empty-page"><p>Choose the file again. It was only kept in this tab.</p>${button('Choose a file',()=>pickSheet(ctx),'p')}</div>`})
  const headers=cells[0]
  const merchants=await ctx.act('parcels.list_merchants')
  const shops=merchants.ok?merchants.result:[]
  const merchant=ctx.route.query.get('shop')??ctx.user?.merchant??(ctx.demo?'mwezi':shops[0]?.id)
  if(!merchant)return shell(ctx,{title:'Bring in orders',body:html`<div class="empty-page">Add a merchant before bringing in orders. ${button('Open merchants',()=>go('/parcels/merchants'))}</div>`})
  const saved='mapping:'+merchant+':'+JSON.stringify(headers)
  const mapping=ctx.files.get(file+':columns')??JSON.parse(localStorage.getItem(saved)??'null')??guessColumns(headers)
  const reply=await ctx.act('parcels.read_file',{file,columns:{...mapping,merchant}})
  if(!reply.ok)return denied(ctx,'parcels.read_file',reply.say)
  const mapped=reply.result
  const ready=mapped.filter(r=>!r.duplicate&&!r.issue)
  const problems=mapped.filter(r=>r.issue&&!r.duplicate)
  const existing=mapped.filter(r=>r.duplicate)
  const set=(i,v)=>{mapping[i]=v;ctx.files.set(file+':columns',mapping);ctx.refresh()}
  async function correct(record){
    const index=mapped.indexOf(record)
    const row=cells[index+1]
    const field=record.issue==='weight_g'?'kg':record.issue
    const col=mapping.indexOf(field)
    if(col<0){notify('Match the '+columnNames[field][0]+' column first.');return}
    const changed=await dialog({title:'Row '+(index+1),body:html`<label class="field">${columnNames[field][0]}
      ${field==='area'?html`<select name="value" required>${Object.keys(areas).map(place=>html`<option>${place}</option>`)}</select>`:
      html`<input name="value" required autofocus .value=${row[col]}>`}</label>`,yes:'Apply correction',submit:data=>{
        row[col]=data.get('value')
        return true
      }})
    if(changed)ctx.refresh()
  }
  async function commit(event){
    const trigger=event.currentTarget
    trigger.disabled=true
    let total=0
    try{
      for(let i=0;i<ready.length;i+=500){
        const orders=ready.slice(i,i+500)
        const out=await ctx.act('parcels.add_order',{orders,file_id:file},{once:crypto.randomUUID()})
        if(!out.ok){notify(total+' added. '+out.say);return}
        total+=out.result.added.length
      }
      notify(total+' orders added. '+problems.length+' left to fix.')
      go('/parcels/orders')
    }finally{trigger.disabled=false}
  }
  const shopName=shops.find(m=>m.id===merchant)?.name??'Mwezi Cosmetics'
  const count=mapped.length
  const few=mapped.slice(0,3)
  const paid=mapping.indexOf('paid')
  return shell(ctx,{title:'Bring in orders',selected:'/parcels/orders',
    hint:(ctx.files.get(file+':name')??'mwezi-18-dec.xlsx')+', '+count+' rows, from '+shopName,
    actions:[button('Choose another file',()=>pickSheet(ctx)),button('Remember these columns',()=>{localStorage.setItem(saved,JSON.stringify(mapping));notify('Columns saved for '+shopName+'.')})],
    body:html`<nav class="fl steps-bar"><a href="#/parcels/orders" aria-label="Back to orders">${glyph('left')}</a>
      ${button('File',()=>pickSheet(ctx),'n s')}<b>2 &nbsp; Columns</b><span>3 &nbsp; Check</span><span>4 &nbsp; Labels</span><span class="sp"></span>
      ${shops.length?html`<label>From <select @change=${e=>go('/parcels/import?file='+encodeURIComponent(file)+'&shop='+encodeURIComponent(e.target.value))}>
      ${shops.map(s=>html`<option value=${s.id} ?selected=${merchant===s.id}>${s.name}</option>`)}</select></label>`:nothing}
      <span class="mu">Nothing is added until the last step</span></nav>
    <div class="workspace parcel-import">
    <div class="scroll">
      <div class="bh"><b>In the file</b><small>first row</small><span class="sp"></span><b>In Parcels</b><small>${mapping.filter(Boolean).length} of ${headers.length} matched</small></div>
      <div class="mapping">${headers.map((name,i)=>html`<label><span>${name}</span><small>${cells[1]?.[i]}</small><i></i>
      <select aria-label=${'Match '+name} @change=${e=>set(i,e.target.value)}><option value="">Left out</option>
      ${Object.entries(columnNames).map(([k,v])=>html`<option value=${k} ?selected=${mapping[i]===k}>${v[0]}</option>`)}</select></label>`)}</div>
      ${paid>=0&&!ctx.files.get(file+':paid')?html`<div class="decision"><div>“${headers[paid]}” has Y and N. Does N mean we should collect the cash?</div>
      ${button('No, it’s something else',()=>set(paid,''),'s')}${button('Yes, collect it',()=>{ctx.files.set(file+':paid',true);ctx.refresh()},'s p')}</div>`:nothing}
      <div class="bh"><b>How they read</b><small>${few.length} of ${count}</small></div>
      <div class="preview-table" tabindex="0" role="region" aria-label="Imported parcels"><table><thead><tr>${['Number','Recipient','Phone','Area','Inside','Collect'].map(k=>html`<th>${k}</th>`)}</tr></thead><tbody>
      ${few.map(r=>html`<tr><td>${r.their_number}</td><td>${r.recipient}</td><td>${r.phone}</td><td>${r.area}</td><td>${r.contents}</td><td>${money(r.cash)}</td></tr>`)}</tbody></table></div>
    </div>
    <div class="review column"><div class="scroll">
      <h2>${ready.length} of ${count} rows are ready</h2><div class="row-chart" aria-hidden="true">${mapped.slice(0,500).map(r=>html`<i class=${r.duplicate?'dup':r.issue?'problem':''}></i>`)}</div>
      <p class="legend"><span>Ready, ${ready.length}</span><span class="bad">Needs you, ${problems.length}</span><span>Already here, ${existing.length}</span></p>
      <div class="bh"><b>Needs you</b><small>${problems.length} rows</small></div>
      ${problems.slice(0,50).map(r=>html`<button type="button" class="issue" @click=${()=>correct(r)}><small>Row ${mapped.indexOf(r)+1}</small><b>${r.issue}</b>
      <span>${r.issue==='cash'?money(r.cash):r[r.issue]}</span><small>${({phone:'Check the number',address:'Which building?',cash:'Check the amount',area:'Outside your map'})[r.issue]??'Correct this row'}</small>${glyph('right',11)}</button>`)}
      <div class="bh"><b>Already here</b><small>${existing.length} rows, skipped</small></div>
      ${existing.slice(0,50).map(r=>line(r.their_number,r.recipient))}
    </div><div class="import-summary">${line('Cash to collect','KES '+money(sum(ready,'cash')))}${line('Delivery charges','KES '+money(sum(ready,'price')))}
    ${line('Pick up from',shopName)}<small>You can undo this for 1 hour</small>
    <div class="dialog-actions">${problems.length?button('Fix the '+problems.length+' first',()=>correct(problems[0])):nothing}
      ${button('Add '+ready.length+' orders',commit,'p','',!ready.length)}</div></div></div></div>`})
}

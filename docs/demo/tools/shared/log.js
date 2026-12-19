import {check,select as choose} from '../../ui/forms.js'
import {activity} from '../../ui/charts.js'
import {html,nothing,button,avatar,badge,cap,panel,download,csv,notify} from '../../ui/view.js'
import {grid} from '../../ui/table.js'
import {shell,denied} from '../../ui/shell.js'
import {dialog} from '../../ui/dialog.js'
import {filters,go} from '../../router.js'
import {timeAt} from '../../core/clock.js'

export async function logPage(ctx){
  const query=ctx.route.query
  const term=query.get('q')??''
  const response=await ctx.act('access.log',{page:Number(query.get('batch'))||1})
  if(!response.ok)return denied(ctx,'access.log',response.say)
  const entries=response.result.rows
  const conflicts=response.result.conflicts??[]
  async function resolve(){
    const id=conflicts.length===1?conflicts[0].id:await dialog({title:'Offline work to review',body:close=>html`
      ${conflicts.map(c=>html`<button type="button" class="menu-item" @click=${()=>close(c.id)}>
        ${ctx.action(c.action)?.title} · ${c.phone.parcel||c.phone.shop||c.phone.shelf} · ${timeAt(c.at,ctx.firm.zone)}</button>`)}`})
    const item=conflicts.find(c=>c.id===id)
    if(!item)return
    const {parcel,count,shop}=item.phone
    const path=parcel?'/parcels/orders/'+encodeURIComponent(parcel):count?'/plan/counts?pick='+encodeURIComponent(count):'/visits/shops?pick='+encodeURIComponent(shop)+'&shop='+encodeURIComponent(shop)
    const answer=await dialog({title:'Review offline work',yes:'Record decision',body:html`
      <p>${ctx.action(item.action)?.title} · ${item.at}</p>
      <a class="bt s" href=${'#'+path} target="_blank" rel="noopener">Open current record</a>
      <h3>On the server</h3><pre class="rule-sql">${JSON.stringify(item.saved,null,2)}</pre>
      <h3>Saved on the phone</h3><pre class="rule-sql">${JSON.stringify(item.phone,null,2)}</pre>
      <p>Open the record to make any correction first. Both versions stay in the log.</p>
      ${choose('decision','What did you do?',['Kept the current record','Corrected the original record','Requested a new visit or count'])}
      <label class="field">How did you resolve the difference?<textarea required name="why"></textarea></label>
      ${check('done','I reviewed both versions and finished any changes.',false,true)}`,
      submit:d=>ctx.act('access.resolve_conflict',{conflict:item.id,why:d.get('decision')+'. '+d.get('why')},{confirm:true,once:crypto.randomUUID()})})
    if(answer?.ok)ctx.refresh()
  }
  const who=query.get('who'),tool=query.get('tool'),outcome=query.get('result')
  const matches=entries.filter(e=>(!term||(e.says+' '+e.author+' '+e.action).toLowerCase().includes(term.toLowerCase()))&&
    (!who||e.author===who)&&(!tool||e.action.startsWith(tool+'.'))&&(!outcome||e.result===outcome))
  const current=matches.find(e=>String(e.id)===query.get('entry'))??matches[0]
  const close=()=>filters({entry:null})
  const undo=async e=>{
    const result=await dialog({title:'Undo this change?',body:html`<p>${e.says}</p><label class="field">Why<textarea name="why" required></textarea></label>`,yes:'Undo change',
      submit:data=>ctx.act('access.undo',{entry:String(e.id),why:data.get('why')},{confirm:true})})
    if(result?.ok){notify('Change undone.');ctx.refresh()}
  }
  const select=(name,label,values)=>html`<label class="f">${label}
    <select .value=${query.get(name)??''} @change=${e=>filters({[name]:e.target.value,page:null,entry:null})}>
    <option value="">All</option>${[...new Set(values)].map(v=>html`<option value=${v} ?selected=${query.get(name)===v}>${cap(v)}</option>`)}
    </select></label>`
  const time=e=>timeAt(e.at,ctx.firm.zone)
  const columns=[
    {key:'at',label:'Time',render:time,priority:2},
    {key:'author',label:'Who',render:e=>html`<span class="person">${avatar(e.author)}${e.author}</span>`},
    {key:'says',label:'What'},
    {key:'action',label:'Tool',priority:3,render:e=>cap(e.action.split('.')[0])},
    {key:'place',label:'Place',priority:4,render:e=>e.place??'All places'},
    {key:'result',label:'Ended as',priority:2,render:e=>badge(cap(e.result.replaceAll('_',' ')),e.result==='done'?'ok':e.result==='waiting'?'ho':'id')}
  ]
  const exportRows=()=>download('log.csv',csv([columns.map(c=>c.label),...matches.map(e=>columns.map(c=>e[c.key]))]))
  const saveSearch=async()=>{
    const address=location.href
    try{await navigator.clipboard.writeText(address);notify('Search link copied.')}
    catch{dialog({title:'Save this search',body:html`<input readonly .value=${address} @focus=${e=>e.target.select()}>`,yes:'Close'})}
  }
  return shell(ctx,{title:'Log',hint:'Everything done in '+ctx.words.brand+', by anyone',selected:'/log',
    actions:[conflicts.length?button('Review offline work · '+conflicts.length,resolve,'p'):nothing,button('Export',exportRows),button('Save this search',saveSearch)],
    body:html`<div class="workspace"><div class="column log-view">
      <div class="log-totals"><strong>${response.result.total.toLocaleString('en-US')}</strong> things done <span class="sp"></span>People &nbsp; Assistants and apps</div>
      ${activity(matches)}
      <form class="fl" @submit=${e=>{e.preventDefault();filters({q:e.target.elements.q.value,entry:null,page:null})}}>
      <input type="search" aria-label="Search the log" name="q" placeholder="Parcel, person or words" .value=${term}>
      ${select('who','Who',entries.map(e=>e.author))}${select('tool','Tool',entries.map(e=>e.action.split('.')[0]))}
      ${select('result','Ended as',entries.map(e=>e.result))}</form>
      ${grid({caption:'Log',columns,rows:matches,query,selected:current?.id,size:16,open:r=>filters({entry:r.id})})}
      ${response.result.total>50?html`<div class="pg">${button('Newer',()=>filters({batch:Number(query.get('batch'))-1,page:null}),'s','left',Number(query.get('batch'))<2)}
      ${button('Older',()=>filters({batch:(Number(query.get('batch'))||1)+1,page:null}),'s','right',(Number(query.get('batch'))||1)*50>=response.result.total)}</div>`:nothing}</div>
      ${current&&(query.has('entry')||innerWidth>=1200)?panel(current.author,html`<p>${current.says}</p><p class="mu">${time(current)} · ${current.place??ctx.firm.city}</p>
        <p>${current.why}</p>${current.says.match(/TC-\d{5}/)?button('Open the parcel',()=>go('/parcels/orders/'+current.says.match(/TC-\d{5}/)[0])):nothing}
        ${current.undo_until>ctx.now&&!current.undone_by?button('Undo',()=>undo(current)):nothing}`,query.has('entry')?close:null):nothing}
    </div>`})
}

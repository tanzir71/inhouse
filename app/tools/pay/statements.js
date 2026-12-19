import {html,button,badge,metrics,csv,download,line,panel,jump,notify,nothing} from '../../ui/view.js'
import {grid} from '../../ui/table.js'
import {ask,input,note,tools,select,check,col,num,flag,tabs,empty} from '../../ui/forms.js'
import {shell,denied} from '../../ui/shell.js'
import {readSheet} from '../../core/files.js'
import {number,sum} from '../../core/money.js'
import {fields,suggestColumns,compare} from './matching.js'
import {go,filters} from '../../router.js'
import {dialog} from '../../ui/dialog.js'

const path='/pay/match'
const kinds=['orders','statement']
const keys=ctx=>Object.fromEntries(kinds.map(k=>[k,'pay-'+ctx.user.id+'-'+k]))
const keyFor=ctx=>'matched-'+ctx.user.id
function view(ctx,title,hint,actions,body){
  return shell(ctx,{title,selected:path,hint,actions,body})
}
function preview(rows,start=0){
  return html`<div class="sheet-preview scroll" tabindex="0" role="region" aria-label="Spreadsheet preview"><table><thead><tr><th></th>${rows[start].map((_,i)=>html`<th>${i<26?String.fromCharCode(65+i):i+1}</th>`)}</tr></thead><tbody>
    ${rows.slice(start,start+7).map((r,i)=>html`<tr><td>${i+start+1}</td>${r.map(v=>html`<td>${v}</td>`)}</tr>`)}</tbody></table></div>`
}
async function collection(ctx){
  const keysFor=keys(ctx),files=ctx.files
  const reply=await ctx.act('pay.list_statements')
  if(!reply.ok)return denied(ctx,'pay.list_statements',reply.say)
  const available=reply.result
  const personal=files.get(keyFor(ctx))
  if(personal)available.unshift(...(await personal('pay.list_statements')).result)
  const useSample=async()=>{
    const sample=await (await fetch('data/noor.json')).json()
    for(const k of kinds){files.set(keysFor[k],sample[k]);files.set(keysFor[k]+':name',k==='orders'?'Noor Home · November.csv':'Swiftline Courier · November.csv')}
    files.set(keysFor.orders+':example',true)
  }
  if(ctx.demo&&!kinds.some(k=>files.has(keysFor[k]))&&ctx.firm.id==='noor')await useSample()
  const bad=ctx.route.key.endsWith('error-unreadable-file')
  async function load(k,file){
    if(!file)return
    try{
      const rows=await readSheet(file)
      if(rows.length<2)throw Error('Include column names and at least one order.')
      files.set(keysFor[k],rows);files.set(keysFor[k]+':name',file.name)
      files.delete(keysFor.orders+':example')
      if(bad)go(path)
      else ctx.refresh()
    }catch(e){
      files.delete(keysFor[k])
      files.delete(keysFor.orders+':example')
      notify(e.message+' The other file is safe.')
      ctx.refresh()
    }
  }
  const next=()=>go(path+'/new/columns')
  const ready=kinds.every(k=>files.get(keysFor[k]))
  const cards=kinds.map((k,i)=>{
    const id=keysFor[k],rows=bad&&i===1?null:files.get(id)
    return html`<section class="pay-sheet" @dragover=${e=>e.preventDefault()} @drop=${e=>{e.preventDefault();load(k,e.dataTransfer.files[0])}}>
    <div class="bh"><b>${i+1}. ${i?'Their statement':'Your orders'}</b><span class="sp"></span>${rows?badge(number(rows.length-1)+' rows'):nothing}</div>
    <div class="action-strip">${rows?files.get(id+':name'):'Drop a CSV or Excel file here'}<span class="sp"></span>
    ${rows?button('Download',()=>download(k+'.csv',csv(rows)),'s'):nothing}<label class="bt s">${rows?'Replace':'Choose file'}<input class="pay-file" type="file" accept=".csv,.xlsx,.tsv" @change=${e=>load(k,e.target.files[0])}></label></div>
    ${rows?preview(rows):empty(bad&&i?'This is a photo':'Choose a spreadsheet',bad&&i?'Your orders are safe. Download a CSV or XLSX from the courier and try again.':'Keep the column names in the first rows.')}
    </section>`
  })
  const columns=[col('title','Statement'),col('at','Added',r=>r.at.slice(0,10)),num('count','Orders',number),num('due','Should pay',number),num('paid','They paid',number),col('state','Stage',r=>badge(flag(r.state)))]
  const open=r=>go(path+'/'+r.id+'/'+(r.claim?'claim':'gaps'))
  return view(ctx,'Match a statement','Your orders against what the courier paid',[
    ctx.demo?button('Use the Noor Home files',async()=>{await useSample();go(path);ctx.refresh()}):nothing,
    button('Next, columns',next,'p','',!ready||bad)],html`<div class="scroll"><div class="action-strip">
      ${ctx.demo?'Files you choose stay in this tab. Reload to clear them.':'Review the sheets here before saving to your company server.'}
      <span class="sp"></span>${button('Clear files',()=>{for(const id of Object.values(keysFor)){files.set(id,null);files.delete(id+':example');files.delete(id+':name');files.delete(id+':server')}files.delete(keyFor(ctx));ctx.refresh()},'s')}
    </div><div class="pay-sheets">${cards}</div><div class="bh"><h2 class="h">Earlier statements</h2></div>
    ${available.length?grid({columns,rows:available,caption:'Statements',open,page:false,query:ctx.route.query}):html`<p class="empty">Matched statements will appear here.</p>`}</div>`)
}
async function mapColumns(ctx){
  const refs=keys(ctx)
  if(ctx.demo&&ctx.route.seeing){
    const sample=await (await fetch('data/noor.json')).json()
    refs.orders='example-orders';refs.statement='example-statement'
    for(const k of kinds)ctx.files.set(refs[k],sample[k])
    ctx.files.set(refs.orders+':example',true)
  }
  if(!kinds.every(k=>ctx.files.get(refs[k])))return view(ctx,'Match a statement','',[],empty('Choose both files again','The earlier files have left this tab.',jump(path,'Choose files','bt p')))
  const example=ctx.files.get(refs.orders+':example')
  const last=ctx.files.get('columns-'+ctx.user.id)??{}
  const start=k=>ctx.route.query.get(k)??suggestColumns(k,ctx.files.get(refs[k])).start
  const blocks=kinds.map((k,i)=>{
    const rows=ctx.files.get(refs[k]),n=Math.max(0,Math.min(Number(start(k))||0,rows.length-2))
    const guess=suggestColumns(k,[rows[n]])
    const options=[['','Leave out'],...rows[n].map((h,j)=>[j,(h||'Column '+(j+1))+' · '+(rows[n+1][j]??'')])]
    return html`<section class="pay-sheet"><div class="bh"><b>${i?'Their statement':'Your orders'}</b><span class="sp"></span><label>Names in row
      <select @change=${e=>filters({[k]:e.target.value})}>${rows.slice(0,15).map((_,j)=>html`<option value=${j} ?selected=${j===n}>${j+1}</option>`)}</select></label></div>
      <div class="field-grid">${Object.entries(fields[k]).map(([key,[label]])=>select(k+'-'+key,label,options,guess[key]??last[k]?.[key]??''))}</div>${preview(rows,n)}</section>`
  })
  async function submit(e){
    e.preventDefault()
    const form=e.currentTarget,d=new FormData(form)
    const columns={title:d.get('title'),fee:d.get('fee'),return_fee:d.get('return_fee')}
    for(const k of kinds){
      columns[k]={start:Number(start(k))}
      for(const key of Object.keys(fields[k]))if(d.get(k+'-'+key)!=='')columns[k][key]=Number(d.get(k+'-'+key))
    }
    const args={...refs,columns}
    try{
      compare(ctx.files,args)
      const act=ctx.demo&&!example?ctx.privateMatch():ctx.act
      const reply=await act('pay.match',args,{once:crypto.randomUUID()})
      if(!reply.ok)throw Error(reply.say)
      ctx.files.set('columns-'+ctx.user.id,columns)
      go(path+'/'+reply.result.id+'/gaps')
    }catch(error){form.querySelector('[role=alert]').textContent=error.reply?.say??error.message}
  }
  return view(ctx,'Match a statement','Choose the columns',[jump(path,'Back','bt'),button(ctx.demo?'Find the gaps':'Save and find the gaps',()=>document.getElementById('mapping').requestSubmit(),'p')],html`<form id="mapping" class="scroll" @submit=${submit}>
  <div class="field-grid">${input('title','Statement',example?'November, Swiftline Courier':'Statement')}${input('fee','Delivery fee',last.fee??250,'number',true,{min:0,step:1})}${input('return_fee','Return fee',last.return_fee??125,'number',true,{min:0,step:1})}</div>
  ${tools('Use whole currency units. The cash fee is 1%. Match by order number, then phone and cash.')}<p role="alert" class="bad"></p>
  <div class="pay-sheets">${blocks}</div></form>`)
}
const answers=[['looking','Looking into it'],['will_pay','Will pay'],['says_no','Says no'],['let_go','Let go']]
const exportRows=(rows,title)=>download('claim.csv',csv([[title],['Order','City','Date','Cash','Should pay','Paid','Gap','Payout','Reason','Answer','Note'],...rows.map(r=>[r.order,r.city,r.date,r.cash,r.should_pay,r.they_paid,r.gap,r.payout,r.says,flag(r.answer),r.note])]))
async function report(ctx){
  const id=ctx.route.params.id,query=ctx.route.query
  const privateAct=ctx.files.get(keyFor(ctx))
  if(privateAct&&(await privateAct('pay.list_statements')).result?.some(r=>r.id===id))ctx={...ctx,act:privateAct}
  const reply=await ctx.act('pay.gaps',{statement:id})
  if(!reply.ok)return view(ctx,'Match a statement','',[],empty('This statement is unavailable',reply.say,jump(path,'Back to files','bt p')))
  const data=reply.result,claim=ctx.route.key==='pay/claim',closed=data.state==='closed'
  const all=data.lines.filter(l=>claim&&data.claim?l.claim===data.claim:!l.ignored&&!l.claim)
  const reason=query.get('reason')
  const rows=all.filter(r=>!reason||r[claim?'answer':'reason']===reason)
  const row=rows.find(r=>r.id===query.get('line'))??rows[0]
  const chosen=query.has('pick')?query.get('pick').split(','):all.filter(r=>r.gap>0).map(r=>r.id)
  const checked=all.filter(r=>chosen.includes(r.id))
  const choose=(ids,on)=>filters({pick:[...new Set(on?[...chosen,...ids]:chosen.filter(id=>!ids.includes(id)))].join(',')||'-'})
  const downloadClaim=()=>exportRows(claim?all:checked,data.title)
  const total=sum(claim?all:checked,'gap'),symbol=ctx.firm.currency+' '
  const message=data.message||'Please check the attached '+checked.length+' orders. The difference is '+symbol+number(total)+'. Please confirm when it will be paid.'
  async function send(){
    await ask(ctx,'Prepare a claim',html`<p>Download the file, then attach it to your email. You send it from your own account.</p>${note('Message','message',message)}`,'Make claim and download','pay.send_claim',d=>({statement:id,lines:checked.map(r=>r.id),message:d.get('message')}),()=>{
      downloadClaim()
      go(path+'/'+id+'/claim');ctx.refresh()
    })
  }
  const answer=()=>ask(ctx,'Their answer for '+row.order,html`${select('answer','Answer',answers,row.answer)}${note('What they said','note',row.note||'',false)}`,'Save answer','pay.answer_claim',d=>({line:row.id,...Object.fromEntries(d)}))
  const ignore=()=>ask(ctx,'Leave out '+row.order,html`${line(row.says,number(row.gap))}${note()}${check('always','Always leave out this reason for '+ctx.firm.name)}`,'Leave out','pay.ignore_gap',d=>({line:row.id,why:d.get('why'),always:d.has('always')}))
  const close=()=>ask(ctx,'Close the claim','Unanswered lines move to a new statement. You can still read the answers here.','Close claim','pay.close_claim',{claim:data.claim},r=>{notify(r.moved+' lines carried forward');ctx.refresh()})
  const actions=claim&&data.claim?[button('Download',downloadClaim),html`<a class="bt" href=${'mailto:?subject='+encodeURIComponent(data.title)+'&body='+encodeURIComponent(message)}>Write to them again</a>`,button('Close the claim',close,'p','',closed)]:
    [jump(path,'Files','bt'),button('Download the claim',downloadClaim,'','',!checked.length),button('Make claim',send,'p','',!checked.length||closed)]
  const columns=[col('order','Order'),col('city','City',null,2),col('date','Delivered',null,2),num('cash','Cash',number,2),num('should_pay','Should pay',number),num('they_paid','They paid',number),
    col('paid','Paid, of what’s due',r=>html`<progress max=${Math.max(1,r.should_pay)} value=${Math.max(0,r.they_paid)}></progress>`,2),
    num('gap','Gap',n=>html`<b>${number(n)}</b>`),col('payout','Payout',r=>r.payout||'None',2),col('says','What looks wrong')]
  const answerText=r=>answers.find(a=>a[0]===r.answer)?.[1]??'Waiting'
  const info=row&&query.get('line')!=='hide'?panel(row.order,html`<p>${row.says}</p>
    ${line('Cash taken',number(row.cash))}${row.fee_used!=null?html`${line('Delivery fee','−'+number(row.fee_used))}${line('Cash fee · 1%','−'+number(row.cash_fee))}${row.returned?line('Return fee','−'+number(row.return_fee)):nothing}`:nothing}
    ${line('Should pay',number(row.should_pay))}${line('Paid · '+row.line_count+' lines',number(row.they_paid))}${line('Gap',html`<b>${symbol}${number(row.gap)}</b>`)}
    ${claim&&data.claim?html`${line('Their answer',answerText(row))}<p>${row.note}</p>${button('Record answer',answer,'p','',closed)}`:button('Not a mistake',ignore)}
  `,()=>filters({line:'hide'})):nothing
  return view(ctx,claim?'Claim · '+data.title:data.title,data.payouts+' payouts, '+number(data.count)+' orders',actions,html`
    ${metrics([['Should pay',symbol+number(data.due)],['They paid',number(data.paid)],['Gaps',all.length],['Difference',symbol+number(sum(all,'gap'))],[claim?'Will pay':'Selected',symbol+number(claim?sum(all.filter(r=>r.answer==='will_pay'),'gap'):total)]])}
    ${tools(...tabs(query,'reason',[[null,'All'],...claim?answers:[['never_paid','Never paid'],['charged_twice','Charged twice'],['return_fee','Return fee'],['paid_less','Other gaps'],['in_theirs_only','Theirs only']]]),html`<span class="sp"></span>`,data.claim&&!claim?jump(path+'/'+id+'/claim','See claim','bt s'):jump(path,'Statements','bt s'))}
    <div class="workspace"><div class="column">${grid({rows,columns:claim?[columns[0],columns.at(-1),columns[7],col('answer','Their answer',answerText),columns[8],col('note','Next')]:columns,query,selected:row?.id,open:r=>filters({line:r.id}),caption:'Statement differences',select:claim?null:choose,checked:claim?[]:chosen})}</div>${info}</div>`)
}
export const statements=ctx=>ctx.route.key==='pay/columns'?mapColumns(ctx):['pay/claim','pay/match'].includes(ctx.route.key)?report(ctx):collection(ctx)

import {html,button,notify,jump,badge,download,csv,line,panel,nothing} from '../../ui/view.js'
import {shell,denied} from '../../ui/shell.js'
import {grid} from '../../ui/table.js'
import {dialog} from '../../ui/dialog.js'
import {tools,search,ask,select,input,note,check,includes,col,num,flag,tabs,empty} from '../../ui/forms.js'
import {filters,go} from '../../router.js'
import {money,number} from '../../core/money.js'
import {place,opening} from './planning.js'
export async function links(ctx,title,links,path){
  if(!links?.length)return
  await dialog({title,yes:'Done',body:html`<p>${ctx.demo?'Open a made-up link here.':'Share each private link only with its intended person.'}</p>${links.map(l=>html`
    <div class="kv">${jump('/'+path+'/'+encodeURIComponent(l.link),l.name,'bt')}${button('Copy link',async()=>{await navigator.clipboard.writeText(location.href.split('#')[0]+'#/'+path+'/'+l.link);notify('Link copied.')},'s')}</div>`)}`})
}
async function start(ctx,data){
  const request=data?{result:data}:await ctx.act('plan.stock')
  if(!request.result)return notify(request.say)
  const {places,people}=request.result
  await ask(ctx,'Start a stock count',html`${select('place','Where',places.map(p=>[p.id,p.name]),place(ctx))}
    ${note('Shelf labels, one per line','shelves','',false)}<h3>Who will count?</h3>${people.map(p=>html`<label class="option"><input type="checkbox" name="who" value=${p.id} ?checked=${p.id===ctx.user.id}>${p.name}</label>`)}
    <p>The phone shows the shelf and item. A different person checks any differences.</p>`,'Start count','plan.start_count',d=>({place:d.get('place'),shelves:d.get('shelves').split('\n').map(v=>v.trim()).filter(Boolean),who:d.getAll('who')}),async r=>{
      await links(ctx,'Count links',r.links,'c');go('/plan/counts?pick='+r.id);ctx.refresh()
    })
}
export async function inventory(ctx){
  const q=ctx.route.query,req=await ctx.act('plan.stock',{page:Number(q.get('batch'))||1})
  if(!req.ok)return denied(ctx,'plan.stock',req.say)
  const {places,rows}=req.result,options=places.map(p=>[p.id,p.name])
  const move=item=>ask(ctx,'Move stock',html`${select('item','Item',rows.map(r=>[r.id,r.name]),item?.id)}${select('from_place','From',options,places[1]?.id)}
    ${select('to_place','To',options,places[0]?.id)}${input('cases','Full cases',ctx.demo?48:1,'number',true,{min:1,step:1})}`,
    'Move cases','plan.move_stock',d=>({...Object.fromEntries(d),cases:+d.get('cases')}))
  const columns=[col('name','Item'),...places.map(p=>({key:p.id,label:p.name,numeric:true,value:r=>r.amounts[p.id]??0,render:r=>{
    const n=r.amounts[p.id]??0
    return html`<span class="stock-cell" style=${'--fill:'+Math.min(100,Math.round(100*n/Math.max(1,r.total)))+'%'}>${number(n)}</span>`
  }})),num('coming','Coming',number),num('total','All',number)]
  return shell(ctx,{title:'Stock by place',hint:places.length+' places',actions:[button('Start a count',()=>start(ctx,req.result)),button('Bring in a stock file',()=>opening(ctx)),button('Move stock',()=>move(),'p','',!rows.length||places.length<2)],body:html`
    ${tools(search(q,'Item or code'),jump('/plan/counts','Counts and differences','bt s'))}
    ${grid({columns,rows:rows.filter(t=>includes(t,q.get('q'))),open:r=>move(r),query:q,caption:'Stock in cases',roomy:true})}`})
}
function off(ctx,rows){
  return ask(ctx,'Write off missing stock?',html`<p>These cases will leave the books. The count history stays.</p>${rows.map(l=>line(l.name,l.gap+' cases'))}
    ${select('why','Why',['not_found','damaged','expired','stolen'])}${note('What was checked','note')}`,
    'Write off','plan.write_off',d=>({lines:rows.map(r=>r.id),...Object.fromEntries(d)}))
}
async function settle(ctx,l){
  await ask(ctx,'Settle '+l.name,html`${line('Books',l.books)}${line('First count',l.first)}${line('Second count',l.second??'Waiting')}
    ${select('how','What happened?',l.second==null?['count_again']:['found','count_again','moved'])}${note('Details','note')}`,
    'Save','plan.settle_count',d=>({line:l.id,...Object.fromEntries(d)}),async result=>{
      if(result.link)await links(ctx,'Count again',[result],'c')
      ctx.refresh()
    })
}
export async function counts(ctx){
  const q=ctx.route.query,req=await ctx.act('plan.list_counts',q.has('state')?{state:q.get('state')}:{})
  if(!req.ok)return denied(ctx,'plan.list_counts',req.say)
  const rows=req.result,r=rows.find(c=>c.id===(q.get('pick')??ctx.route.params.id))??rows[0]
  const open=()=>start(ctx)
  if(!r)return shell(ctx,{title:'Stock counts',body:empty('No counts here','Choose a place and a person to start.',[button('Start a count',open,'p'),jump('/plan/counts','All counts','bt')])})
  const gaps=r.lines.filter(l=>l.gap&&!l.how),short=gaps.filter(l=>l.gap<0&&l.second!=null)
  const sheets=()=>download(r.code+'.csv',csv([['Shelf','Item','Full cases','Loose pieces'],...r.lines.map(l=>[l.shelf,l.name,'',''])]))
  if(ctx.route.key==='plan/confirm-write-off'&&short.length)ctx.afterShow=()=>off(ctx,short)
  const details=html`<div class="pad"><h2 class="h">${r.name} · ${r.lines.filter(l=>l.first!=null).length} of ${r.lines.length} counted</h2>
    <div class="shelves">${r.shelves.map(s=>{
      const list=r.lines.filter(l=>l.shelf===s)
      const tone=list.some(l=>l.gap&&!l.how)?'gap':list.length&&list.every(l=>l.first!=null)?'saved':''
      return html`<button class=${tone} @click=${()=>dialog({title:'Shelf '+s,body:list.map(l=>line(l.name,l.first??'Waiting'))})}>${s}</button>`
    })}</div><p>Green shelves agree. Orange shelves need a check.</p></div>`
  const columns=[col('name','Count'),col('location','Where'),col('at','When',r=>r.at.slice(0,10)),col('lines','Counted',r=>r.lines.filter(l=>l.first!=null).length+' of '+r.lines.length),col('state','State',r=>badge(flag(r.state)))]
  return shell(ctx,{title:'Stock counts',selected:'/plan/counts',actions:[button('Print sheets',sheets),button('Start a count',open,'p')],body:html`
    ${tools(...tabs(q,'state',[[null,'All'],['counting','Open'],['gaps','To settle'],['settled','Closed']]),ctx.demo?jump('/c/example-count','Open counter phone','bt s'):nothing)}
    <div class="workspace"><div class="scroll">${details}${grid({rows,columns,caption:'Counts',query:q,page:false,selected:r.id,open:r=>filters({pick:r.id})})}</div>
    ${panel('Differences',html`${gaps.length?gaps.map(l=>html`<section>${line(l.name,number(l.gap))}${line('Books',l.books)}${line('Counted',l.second??l.first)}<p>${l.note}</p>${button('Settle',()=>settle(ctx,l),'s')}</section>`):html`<p>No differences to settle.</p>`}${short.length?button('Review write-off',()=>off(ctx,short),'p'):nothing}`)}</div>`})
}

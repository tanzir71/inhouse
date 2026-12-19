import {unique,stock,move,bad} from './buy.js'
import {after,day} from '../../core/clock.js'
import {missing,refuse} from '../../core/schema.js'
const named=(ctx,table,id)=>ctx.state.tables[table].find(s=>s.id===id&&s.company===ctx.who.company&&!s.closed)??missing()
const countRows=(ctx,id)=>ctx.rows('count_line').filter(l=>l.count===id)
function balances(ctx){
  const places=ctx.rows('place').filter(p=>!ctx.input.place||p.id===ctx.input.place).map(r=>({id:r.id,name:r.id==='cebu'?'Mandaue warehouse':r.name}))
  const rows=ctx.rows('item').filter(r=>!ctx.input.item||r.id===ctx.input.item).slice((ctx.input.page-1)*100,ctx.input.page*100).map(r=>{
    const amounts=Object.fromEntries(places.map(p=>[p.id,stock(ctx,r.id,p.id)?.cases??0]))
    return {id:r.id,code:r.code,name:r.name,amounts,per_case:r.per_case,total:Object.values(amounts).reduce((s,n)=>s+n,0),coming:r.coming??0}
  })
  return {places,rows,people:ctx.rows('person').filter(p=>p.active&&p.grants.some(g=>['warehouse','owner','buyer'].includes(g.role))).map(p=>({id:p.id,name:p.name}))}
}
function transfer(ctx){
  const {from_place,to_place,cases,item}=ctx.input
  if(from_place===to_place)bad('Choose different places.')
  move(ctx,item,from_place,-cases,'moved',to_place)
  return move(ctx,item,to_place,cases,'moved',from_place)
}
function start(ctx){
  const {place,shelves=[],who}=ctx.input
  const location=ctx.get('place',place)
  unique(who)
  const items=ctx.rows('stock').filter(s=>s.place===place)
  if(!items.length)bad('Add opening stock here first.')
  const labels=shelves.length?unique(shelves):items.map((_,i)=>'A'+(i+1))
  const r=ctx.put('stock_count',{name:'Count · '+location.name,code:'C-'+(710+ctx.rows('stock_count').length),place,shelves:labels,who,at:ctx.at,state:'counting'})
  items.forEach((s,i)=>{
    const item=ctx.get('item',s.item)
    ctx.put('count_line',{count:r.id,place,shelf:labels[i%labels.length],item:item.id,name:item.name,per_case:item.per_case,books:s.cases,book_loose:s.loose??0,first:null})
  })
  const links=who.map(id=>{
    const p=ctx.get('person',id)
    if(!p.active||!p.grants.some(g=>['warehouse','owner','buyer'].includes(g.role)))missing()
    const link=crypto.randomUUID()
    ctx.put('links',{id:link,kind:'count',record:r.id,person_id:id,until:after(ctx.at,3*day)})
    return {name:p.name,link}
  })
  return {id:r.id,links}
}
function open(ctx){
  if(ctx.who.link?.kind!=='count')missing()
  const record=ctx.get('stock_count',ctx.who.link.record)
  if(!record.who.includes(ctx.who.id))missing()
  const rows=countRows(ctx,record.id).filter(r=>r.first==null||r.gap&&r.second==null&&r.by!==ctx.who.id&&!r.how)
  return {id:record.id,name:record.name,code:record.code,place:named(ctx,'place',record.place).name,lines:rows.map(({id,item,shelf,name,per_case})=>({id,item,shelf,name,per_case}))}
}
function update(ctx,r){
  const list=countRows(ctx,r.id)
  const state=list.some(l=>l.first==null)?'counting':list.some(l=>l.gap&&!l.how)?'gaps':'settled'
  ctx.put('stock_count',{id:r.id,state})
  return {id:r.id,state}
}
function save(ctx){
  const {count,shelf,lines}=ctx.input,r=ctx.get('stock_count',count)
  if(!r.who.includes(ctx.who.id))missing()
  if(r.state==='settled')refuse('conflict','This count has closed.',{theirs:r})
  unique(lines.map(l=>l.id))
  for(const l of lines){
    const line=ctx.get('count_line',l.id)
    if(line.count!==count||line.shelf!==shelf)missing()
    if(line.second!=null||line.how||line.first!=null&&(!line.gap||line.by===ctx.who.id))refuse('conflict','A count for this shelf was already saved.',{theirs:r})
    if(!Number.isSafeInteger(l.cases)||l.cases<0||!Number.isSafeInteger(l.loose??0)||l.loose<0||l.loose>=line.per_case)bad('Enter whole cases and fewer loose pieces than a full case.')
    const qty=l.cases+(l.loose??0)/line.per_case
    const gap=qty-line.books-(line.book_loose??0)/line.per_case
    ctx.put('count_line',{id:l.id,...line.first==null?{first:qty,by:ctx.who.id}:{second:qty,second_by:ctx.who.id},gap,how:gap?null:'agrees',damaged:!!l.damaged,best_before:l.best_before,photo:ctx.input.photo})
  }
  update(ctx,r)
  return {saved:shelf}
}
function decide(ctx){
  const {line,how,note}=ctx.input,l=ctx.get('count_line',line),c=ctx.get('stock_count',l.count)
  if(l.how||!l.gap)bad('Choose an open difference.')
  if(how==='count_again'){
    ctx.put('count_line',{id:l.id,second:null,how:null,note})
    const person=ctx.rows('person').find(p=>p.id!==l.by&&p.active&&p.grants.some(g=>['owner','warehouse','buyer'].includes(g.role)))
    if(!person)bad('Add another counter first.')
    const link=crypto.randomUUID()
    ctx.put('links',{id:link,kind:'count',record:c.id,person_id:person.id,until:after(ctx.at,day)})
    ctx.put('stock_count',{id:c.id,who:[...new Set([...c.who,person.id])]})
    return {link,name:person.name}
  }
  if(l.second==null||!note?.trim())bad('A different person must count again. Give a reason when settling.')
  if(l.gap>0&&how==='found')move(ctx,l.item,c.place,0,'counted',c.id,Math.round(l.gap*l.per_case))
  ctx.put('count_line',{id:l.id,how,note})
  return update(ctx,c)
}
function write(ctx){
  const affected=new Set()
  for(const id of unique(ctx.input.lines)){
    const l=ctx.get('count_line',id),c=ctx.get('stock_count',l.count)
    if(l.how||l.gap>=0||l.second==null||l.by===l.second_by)bad('A different counter must confirm each shortage.')
    move(ctx,l.item,c.place,0,'written_off',c.id,Math.round(l.gap*l.per_case))
    ctx.put('count_line',{id,how:ctx.input.why,note:ctx.input.note})
    affected.add(c.id)
  }
  for(const id of affected)update(ctx,ctx.get('stock_count',id))
  return {written_off:ctx.input.lines.length}
}
export const stockActions={
  'plan.stock':{run:balances},'plan.move_stock':{run:transfer},'plan.start_count':{run:start},'plan.open_count':{run:open},
  'plan.list_counts':{run:ctx=>ctx.rows('stock_count').filter(r=>(!ctx.input.state||r.state===ctx.input.state)&&(!ctx.input.place||ctx.input.place===r.place))
    .map(r=>({...r,location:named(ctx,'place',r.place).name,lines:countRows(ctx,r.id)}))},
  'plan.save_count':{run:save},'plan.settle_count':{run:decide},
  'plan.write_off':{amount:ctx=>unique(ctx.input.lines).reduce((s,id)=>{const r=ctx.get('count_line',id);return s+Math.round(Math.abs(r.gap)*ctx.get('item',r.item).cost)},0),run:write}
}

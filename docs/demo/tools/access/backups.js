import {missing,refuse} from '../../core/schema.js'

const count=data=>Object.fromEntries(Object.entries(data).map(([key,rows])=>[key,rows.length]))
function snapshot(ctx,note){
  const data={}
  for(const [table,rows] of Object.entries(ctx.state.tables)){
    if(['session','links','assistant','app_key','shop_key','backup'].includes(table))continue
    data[table]=structuredClone(rows.filter(row=>row.company===ctx.who.company))
  }
  const counts=count(data)
  const record=ctx.put('backup',{at:ctx.at,note,counts,bytes:new Blob([JSON.stringify(data)]).size,opened:1})
  const snapshots=ctx.state.snapshots??={}
  snapshots[record.id]=data
  return {backup:record.id,counts,bytes:record.bytes}
}
function restore(ctx){
  const row=ctx.get('backup',ctx.input.backup)
  const data=ctx.state.snapshots?.[row.id]??missing()
  const copy=structuredClone(data)
  const before=snapshot(ctx,'Before restoring '+row.id)
  const recovered=ctx.state.recovered??={}
  recovered[ctx.who.company]={id:row.id,tables:copy}
  return {restored:row.id,before:before.backup,counts:count(copy)}
}
export const backups={
  'access.backup':{run:ctx=>snapshot(ctx,ctx.input.note||'')},
  'access.list_backups':{run:ctx=>{
    const copy=ctx.state.recovered?.[ctx.who.company]
    return {rows:ctx.rows('backup').slice(-50).reverse(),schedule:{enabled:false},recovery:true,
      restored:copy?{id:copy.id,counts:count(copy.tables)}:null}
  }},
  'access.restore':{run:restore},
  'access.schedule_backups':{run:()=>refuse('bad_input','Nightly copies need a server worker.')}
}

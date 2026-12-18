import {after,hour,day} from './clock.js'
const neverUndo=new Set(['pay.hold_line','pay.came_back','pay.payout_file','pay.close_month','parcels.message_customers','parcels.send_runs','access.undo'])
export function appendLog(state,who,action,reply,options={},changes=[],says){
  const when=state.now
  const window=['access.change_role','access.set_limits'].includes(action.name)?7*day:hour
  const reversible=reply.ok&&action.undo&&changes.length&&!neverUndo.has(action.name)
  const until=reversible?after(when,window):null
  const via=options.via||'page'
  const author=via==='browser_tool'?'Browser assistant, for '+who.name:who?.assistant?who.assistant.name+', for '+who.name:who?.name||'Visitor'
  const result=reply.ok?(options.dry_run?'preview':'done'):reply.code
  const description=says||action.title||action.name
  const entry={id:++state.sequence,at:when,author,person:who?.id,company:who?.company,merchant:who?.merchant,
    via,action:action.name,result,why:options.why||'',changes,undo_until:until,
    says:author+' · '+description+(result==='done'?'':' ('+result.replaceAll('_',' ')+')')}
  state.log.push(entry)
  return {...reply,log:entry.id,undo_until:until}
}

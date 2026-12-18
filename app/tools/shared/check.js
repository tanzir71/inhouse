import {html,button,badge,download} from '../../ui/view.js'
import {shell,denied} from '../../ui/shell.js'
export async function systemCheck(ctx){
  const reply=await ctx.act('access.system_check')
  if(!reply.ok)return denied(ctx,'access.system_check',reply.say)
  const {demo,checks}=reply.result
  const passed=checks.filter(([,success])=>success===true).length
  return shell(ctx,{title:'System check',hint:demo?'Browser demo, made-up data':'Installation checks',tool:'access',selected:'/system-check',
    actions:[!demo?button('Try example data',()=>ctx.tryData('/parcels/orders')):'',button('Download report',()=>download('system-check.json',JSON.stringify(reply.result,null,2),'application/json')),button('Run again',ctx.refresh,'p','sync')],
    body:html`<div class="scroll"><div class="check-results">
      <h2>Passed ${passed} of ${checks.length}</h2>
      <p>${demo?'These checks cover the made-up firm in this browser. They cannot check your server.':'Resolve any failures before entering real records.'}</p>
      ${checks.map(([title,pass,help])=>html`<div class="kv"><div><b>${title}</b><small>${help}</small></div>${pass==null?badge('Left for a person','ho'):pass?badge('Passed','ok'):badge('Failed','no')}</div>`)}
      </div></div>`})
}

import {ask,input,check,empty} from '../../ui/forms.js'
import {dialog} from '../../ui/dialog.js'
import {html,button,badge,download,jump,line,nothing} from '../../ui/view.js'
import {shell,denied} from '../../ui/shell.js'
export async function systemCheck(ctx){
  if(ctx.route.query.has('backups'))return copies(ctx)
  const reply=await ctx.act('access.system_check')
  if(!reply.ok)return denied(ctx,'access.system_check',reply.say)
  const {demo,checks}=reply.result
  const passed=checks.filter(([,success])=>success===true).length
  return shell(ctx,{title:'System check',hint:demo?'Browser demo, made-up data':'Installation checks',tool:'access',selected:'/system-check',
    actions:[jump('/system-check?backups=1','Backups','bt'),!demo?button('Try example data',()=>ctx.tryData('/parcels/orders')):'',button('Download report',()=>download('system-check.json',JSON.stringify(reply.result,null,2),'application/json')),button('Run again',ctx.refresh,'p','sync')],
    body:html`<div class="scroll"><div class="check-results">
      <h2>Passed ${passed} of ${checks.length}</h2>
      <p>${demo?'These checks cover the made-up firm in this browser. They cannot check your server.':'Resolve any failures before entering real records.'}</p>
      ${checks.map(([title,pass,help])=>html`<div class="kv"><div><b>${title}</b><small>${help}</small></div>${pass==null?badge('Left for a person','ho'):pass?badge('Passed','ok'):badge('Failed','no')}</div>`)}
      </div></div>`})
}

const counts=values=>html`<details><summary>${Object.keys(values).length} tables · ${Object.values(values).reduce((a,n)=>a+Number(n),0).toLocaleString()} records</summary>
  ${Object.entries(values).map(([table,n])=>line(table,String(n)))}</details>`
async function copies(ctx){
  const reply=await ctx.act('access.list_backups')
  if(!reply.ok)return denied(ctx,'access.list_backups',reply.say)
  const {rows,schedule,recovery,restored}=reply.result
  const create=()=>ask(ctx,'Back up now',html`<p>${ctx.demo?'Keep a copy of made-up records here in this browser. Files and sign-in details are excluded.':'Save the database and files in private storage, then open and count the copy.'}</p>
    ${input('note','Note (optional)','','text',false)}`,'Create copy','access.backup',d=>({note:d.get('note')}))
  const scheduleCopy=()=>ask(ctx,'Nightly backups',html`<p>${schedule.enabled?'Stop making new nightly copies. Existing copies will stay in storage.':'The worker will save a copy once each local day, starting on its next run. Arrange off-site storage and remove old copies as needed.'}</p>`,
    schedule.enabled?'Turn off':'Turn on','access.schedule_backups',{enabled:!schedule.enabled})
  const recover=r=>ask(ctx,'Restore a separate copy?',html`${line('Backup',r.id)}${counts(r.counts)}
    <p>${ctx.demo?'Create a separate, counted copy of the sample records in this browser.':'Use the configured empty recovery database. Sessions, scheduled backups and outgoing messages in the restored copy will be stopped.'} Your current data stays in place and will be backed up first.</p>
    ${check('ready','I checked the backup and destination.',false,true)}`,'Restore copy','access.restore',{backup:r.id},async result=>{
      await ctx.refresh()
      await dialog({title:'Separate copy restored',body:html`${line('Restored',result.restored)}${line('Current data saved as',result.before)}
        ${result.directory?line('Private folder',result.directory):nothing}${counts(result.counts)}`})
    })
  return shell(ctx,{title:'Backups',tool:'access',selected:'/system-check',hint:ctx.demo?'Sample records on this device':'Private installation',
    actions:[jump('/system-check','System check','bt'),button('Back up now',create,'p')],
    body:html`<div class="scroll"><div class="check-results">
      ${ctx.demo?html`<p>The demo keeps sample records on this device until reset. Nightly backups and file recovery require an installation.</p>
        ${restored?html`<h2>Restored copy · ${restored.id}</h2>${counts(restored.counts)}`:nothing}`:
        html`${line('Nightly backups',button(schedule.enabled?'On · turn off':'Off · turn on',scheduleCopy,'s'))}
        ${schedule.last?line('Last nightly copy',schedule.last):nothing}${schedule.error?html`<p role="alert">${schedule.error}</p>`:nothing}
        <p>Store another copy off-site. Keep recovery keys separately. ${recovery?'':'Set INHOUSE_RESTORE_DATABASE_URL to a separate, empty, migrated database to enable recovery.'}</p>`}
      <h2>Recent copies</h2>${!rows.length?empty('No copies yet','Create a backup to see record counts here.'):nothing}
      ${rows.map(r=>html`<section class="pad">${line(r.at.slice(0,19).replace('T',' ')+' UTC',badge(r.opened?'Counted':'Saved',r.opened?'ok':'ho'))}
        <p>${r.note} · ${r.id} · ${Math.ceil(r.bytes/1024).toLocaleString()} KB</p>${counts(r.counts)}
        ${button('Restore separate copy',()=>recover(r),'s','',!recovery)}</section>`)}
    </div></div>`})
}

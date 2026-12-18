import {html,button,jump,line,nothing} from '../../ui/view.js'
import {go,filters} from '../../router.js'
export function setupExample(ctx){
  const q=ctx.route.query
  const ready=!q.has('start'),small=q.has('small')
  const group=small?'Parcels and Access':'Parcels, Pay and Access'
  const steps=[
    ['Install '+group,'A private PostgreSQL database','Restore a verified backup'],
    ['Add the example firm','Made-up records in this browser','Clear examples'],
    ['Match the order columns','Read only the header row','Change the mapping'],
    ['Choose who can approve cash','Roles for the team','Undo within 7 days'],
    ['Run the system check','Read the report','No changes']
  ]
  return html`<main class="setup-example" data-tool="access">
    <section><div class="bar"><h1>Your assistant</h1><span>Example setup</span><span class="sp"></span>Tandem Couriers</div>
    <div class="setup-chat"><p class="setup-me">We’re a courier with 3 hubs in Nairobi. Orders are in Excel and cash is settled on WhatsApp. Start with ${group}.</p>
    <p>Here’s the plan. This walkthrough uses made-up data. It won’t install software or send messages.</p>
    <table><thead><tr><th>Step</th><th>What will change</th><th>How to undo it</th></tr></thead><tbody>
    ${steps.map(([step,what,how])=>html`<tr><td>${step}</td><td>${what}</td><td>${how}</td></tr>`)}
    </tbody></table><div class="action-strip">
    ${button('Use this plan',()=>filters({start:null}),'p','',ready)}
    ${button(small?'Include Pay':'Leave Pay out',()=>filters({small:small?null:1,start:1}))}
    ${button(q.has('commands')?'Hide commands':'Show the commands first',()=>filters({commands:q.has('commands')?null:1}))}</div>
    ${q.has('commands')?html`<pre class="rule-sql">node out/enterprise/main.js plan --json
node out/enterprise/main.js check --json</pre>`:nothing}
    ${ready?html`<p class="setup-me">Yes, go ahead.</p>
      <h2>Review the example</h2>
      ${line('Example company','Tandem Couriers')}${line('Order file','64 orders')}
      <p>Check the column names before importing. Open the file to choose where each column goes. The preview shows which orders need fixing.</p>
      ${jump('/see/parcels/import','Review the file','bt p')} ${jump('/system-check','Open the demo checks','bt')}`:nothing}</div>
    </section><aside><div class="bar"><b>Your setup</b><span class="sp"></span>${small?2:3} tools</div>
    <div class="pad">${['Parcels','Access',...(small?[]:['Pay'])].map(tool=>line(tool,ready?'In this plan':'Proposed'))}
      <h2>Where it lives</h2><p>This example stays in the browser. A private installation keeps its records in PostgreSQL on your own infrastructure.</p>
      <h2>Left for a person</h2><ul><li>Change the starter password</li><li>Choose a separate approver</li><li>Keep a backup on another disk</li></ul>
      <div class="action-strip">${button('Clear the plan',()=>filters({start:1,small:null,commands:null}))}
      ${button('Open the demo',()=>go('/parcels/orders'),'p')}</div>
    </div></aside></main>`
}

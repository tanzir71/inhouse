import {html,button,nothing,notify} from '../../ui/view.js'
import {after,day} from '../../core/clock.js'
import {go} from '../../router.js'
export function accessDenied(ctx,action,reason){
  async function ask(event){
    event.preventDefault()
    const why=new FormData(event.currentTarget).get('why')
    const reply=await ctx.act('access.ask',{action,until:after(ctx.now,day),why})
    notify(reply.ok?'Request sent. See your log for the next step.':reply.say)
  }
  return html`<div class="empty-page">
    <h2>You can’t open this page</h2>
    <p>You’re signed in as ${ctx.user.name}, ${ctx.roleName(ctx.user.role).toLowerCase()}. ${reason}</p>
    ${action?html`<form @submit=${ask}><h3>Need it for your work?</h3>
      <label class="field">Why<textarea name="why" required rows="3"></textarea></label>
      <div class="kv"><span>Until</span>Tomorrow at this time</div>
      <button type="submit" class="bt p">Ask for access</button></form>`:nothing}
    ${button('Go back',()=>history.back(),'','left')}
  </div>`
}
const starters={
  parcels:['Parcel','From','To','Address','Collect','Status'],
  visits:['Area','Planned','Visited','Missed','Covered','Orders'],
  plan:['Item','Supplier','In stock','Coming','Buy','Cost'],
  pay:['Pay run','People','Total','Made by','Approved by','State'],
  checks:['Person','Flagged by','Opened','Days open','At stake','State'],
  access:['Name','Role','Places','Last here','Added by','State']
}
export function firstDay(ctx,{title,description,options,fill=()=>ctx.tryData()}){
  const fields=starters[ctx.tool]
  return html`<div class="first-day"><div class="first-content">
    <header><h2>${title}</h2><p>${description}</p></header>
    <div class="first-options">${options.map(([name,help,label,click],i)=>html`<section><b>${name}</b><p>${help}</p>
      ${button(label,typeof click==='string'?()=>go(click):click,i?'':'p')}</section>`)}</div>
    <div class="first-table" aria-hidden="true">
      ${fields.map(label=>html`<b>${label}</b>`)}
      ${Array.from({length:fields.length*14},(_,i)=>html`<span><i style=${'width:'+(23+(i*31)%49)+'%'}></i></span>`)}
    </div>
  </div>
  <aside><h3>Getting going</h3>${options.map(([name,help,label,click],i)=>html`<button @click=${typeof click==='string'?()=>go(click):click}><span>${i+1}</span>${name}</button>`)}
    <h3>Want to try it first?</h3>
    <p>Explore a made-up company. Clear the examples when you’re done.</p>
    ${button(ctx.tool==='parcels'?'Fill it with made-up data':'Use made-up data',fill)}
    <h3>What happens to my work?</h3>
    <p>${ctx.demo?'Changes stay in this browser. Use the menu under your name to start over.':'The example runs in this browser. It keeps trial records separate from your company.'}</p>
  </aside></div>`
}

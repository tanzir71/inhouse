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
export function firstDay(ctx,{title,description,options,fill}){
  return html`<div class="empty-page"><h2>${title}</h2><p>${description}</p>
    ${options.map(([name,help,label,click],i)=>html`<div class="option"><div><b>${name}</b><p>${help}</p></div>${button(label,click,i?'':'p')}</div>`)}
    <div class="ghost" aria-hidden="true">${Array.from({length:4},()=>html`<span></span>`)}</div>
    <p>Try this with made-up data. You can remove it at any time.</p>
    ${button('Fill it with made-up data',fill)}
  </div>`
}

import {html,render,iconButton,button,nothing} from './view.js'
export function dialog({title,body,yes,back='Cancel',submit,tool,compact=false,side=false}){
  const el=document.createElement('dialog')
  el.dataset.tool=tool??document.querySelector('#app [data-tool]')?.dataset.tool??'shared'
  el.className=compact?'popup':side?'modal sheet-side':'modal'
  el.setAttribute('aria-label',title)
  let resolve
  const answer=new Promise(done=>{resolve=done})
  let result
  const close=value=>{result=value;el.close()}
  async function send(e){
    e.preventDefault()
    const form=e.currentTarget
    const confirm=form.querySelector('[type="submit"]')
    const problem=form.querySelector('[role="alert"]')
    if(confirm)confirm.disabled=true
    try{
      const reply=submit?await submit(new FormData(form),form):true
      if(reply?.ok===false){problem.textContent=reply.say;return}
      if(reply!==false)close(reply)
    }catch(err){problem.textContent=err.message}
    finally{if(confirm)confirm.disabled=false}
  }
  el.addEventListener('close',()=>{el.remove();resolve(result)},{once:true})
  el.addEventListener('click',e=>{
    if(e.target!==el)return
    const r=el.getBoundingClientRect()
    if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)close()
  })
  document.body.append(el)
  render(html`<form @submit=${send}><div class="bh"><h2 class="h">${title}</h2><span class="sp"></span>${iconButton('x','Close',()=>close())}</div>
  <div class="dialog-body">${typeof body==='function'?body(close):body}<p role="alert" class="bad"></p></div>
  ${yes?html`<div class="dialog-actions">${button(back,()=>close())}<button type="submit" class="bt p">${yes}</button></div>`:nothing}</form>`,el)
  el.showModal()
  return answer
}
export const confirmAction=(title,message,yes)=>dialog({title,body:html`<p>${message}</p>`,yes})

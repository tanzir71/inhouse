import {html,button,nothing,notify} from './view.js'
import {dialog} from './dialog.js'
import {go,filters} from '../router.js'
import {money} from '../core/money.js'
export const col=(key,label,render,priority=1)=>({key,label,render,priority})
export const num=(key,label,format=money,priority=1)=>({...col(key,label,r=>r[key]==null?'':format(r[key],r),priority),numeric:true})
export const input=(name,text,value='',type='text',required=true,attrs={})=>html`<label class="field">${text}<input name=${name} type=${type} .value=${String(value??'')} ?required=${required} min=${attrs.min??nothing} max=${attrs.max??nothing} step=${attrs.step??(type==='number'?'any':nothing)} autocomplete="off"></label>`
export const select=(name,text,options,current)=>html`<label class="field">${text}<select name=${name}>${options.map(opt=>{
  const [value,label]=Array.isArray(opt)?opt:[opt,String(opt).replaceAll('_',' ')]
  return html`<option value=${value} ?selected=${String(value)===String(current)}>${label}</option>`
})}</select></label>`
export const note=(label='Why',name='why',value='',required=true)=>html`<label class="field">${label}<textarea rows="3" name=${name} ?required=${required} .value=${value}></textarea></label>`
export const check=(name,label,checked=false,required=false)=>html`<label class="option"><input type="checkbox" name=${name} ?required=${required} .checked=${checked}> ${label}</label>`
export const datePlus=(ctx,days=0)=>new Date(Date.parse(ctx.now)+86400000*days).toISOString().slice(0,10)
export const flag=text=>String(text??'').replaceAll('_',' ')
export const tools=(...children)=>html`<div class="action-strip">${children}</div>`
export function search(query,placeholder='Search'){
  return html`<input type="search" aria-label=${placeholder} placeholder=${placeholder} .value=${query.get('q')||''} @change=${e=>filters({q:e.target.value,page:null})}>`
}
export const includes=(row,q)=>!q||Object.values(row).some(v=>String(v??'').toLowerCase().includes(q.toLowerCase()))
export async function perform(ctx,name,args,opts={}){
  const answer=await ctx.act(name,args,{once:crypto.randomUUID(),...opts})
  if(answer.code==='waiting'){
    notify(answer.say+' Open Approvals to see the request.')
    return {...answer,ok:true,waiting:true}
  }
  return answer
}
export async function ask(ctx,title,body,yes,action,makeInput,done,options={}){
  const reply=await dialog({title,body,yes,submit:data=>perform(ctx,action,typeof makeInput==='function'?makeInput(data):makeInput,{confirm:true,...options})})
  if(reply?.ok&&!reply.waiting){
    if(typeof done==='function')await done(reply.result)
    else if(typeof done==='string')go(done)
    else await ctx.refresh()
  }
  return reply
}
export function empty(title,message,actions){
  return html`<div class="start-task"><h2>${title}</h2><p>${message}</p><div>${actions}</div></div>`
}
export function tabs(query,key,options){
  return options.map(([value,label])=>button(label,()=>filters({[key]:value,page:null}),query.get(key)===value?'s p':'s'))
}

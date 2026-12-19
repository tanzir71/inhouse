import {html,nothing,cap,brand,glyph,menuIcon,button,avatar,iconButton,notify} from './view.js'
import {dialog,confirmAction} from './dialog.js'
import {firstPage,go} from '../router.js'
import {accessDenied} from '../tools/shared/empty.js'

export function toolsMenu(ctx){
  return dialog({title:'Go to',compact:true,body:close=>html`
  ${Object.entries(ctx.words.tools).filter(([key])=>ctx.tools.includes(key)).map(([key,desc])=>html`
    <button type="button" data-tool=${key} class="menu-item" @click=${()=>{close();ctx.switchTool(key)}}>
      <span class="tool-mark">${brand()}</span><span>${cap(key)}<small>${desc}</small></span>
    </button>`)}
    ${ctx.demo&&!ctx.config.trial?html`<a class="menu-item" href="../guide/#try">Browse all examples, including phones</a>`:nothing}
    <div class="menu-foot">${avatar(ctx.user.name)}${ctx.user.name}<span class="sp"></span>
    ${button('Sign out',()=>{close();ctx.signOut()},'n')}</div>`})
}
export function peopleMenu(ctx){
  if(!ctx.demo)return dialog({title:ctx.user.name,body:close=>html`${ctx.config.passkeys?button('Your passkeys',async()=>{close();const {passkeySettings}=await import('../tools/access/passkeys.js');passkeySettings(ctx)}):nothing} ${button('Sign out',ctx.signOut)}`})
  const peers=ctx.directory.filter(p=>p.company===ctx.user.company)
  return dialog({title:'Try it as someone else',compact:true,body:close=>html`
    ${peers.map(p=>html`<button type="button" class="menu-item" @click=${()=>{close();ctx.as(p)}}>
    ${avatar(p.name)}<span>${p.name}<small>${ctx.roleName(p.role)}</small></span>
    <span class="sp"></span>${ctx.user.id===p.id?glyph('check'):nothing}</button>`)}
    <div class="menu-foot">${button('Start over',async()=>{
      close()
      if(await confirmAction('Start over?','This removes your changes to all three made-up firms on this browser.','Start over'))await ctx.reset()
    },'n','sync')}${button('Sign out',()=>{close();ctx.signOut()},'n')}</div>`})
}
function navigation(ctx,tool,selected,counts,compact=false){
  const links=ctx.words.nav[tool]??[]
  const merchant=tool==='merchant'
  const list=items=>items.map(([path,title])=>{
    const count=counts[path]
    return html`<a href=${'#'+(!ctx.demo&&path==='/access/people/farah'?'/access/people':path)} class=${path===selected?'on':''} title=${title} aria-label=${title+(count==null?'':' '+count)}
      aria-current=${path===selected?'page':nothing} @click=${e=>{if(compact)e.currentTarget.closest('dialog')?.close()}}>
      ${menuIcon(ctx.icons,path)}<span>${title}</span>${count!=null?html`<u> ${count}</u>`:nothing}</a>`
  })
  const company=ctx.firm
  const courier=company.courier??company
  return html`<nav aria-label="Workspace" data-tool=${tool} class="side">
  ${merchant?html`<div class="sw">${courier.logo?html`<img src=${courier.logo} alt="" width="24" height="24" style="object-fit:contain">`:avatar(courier.name)}${courier.name}</div>`:html`<button class="sw" type="button" title="Switch tool" @click=${e=>{if(compact)e.currentTarget.closest('dialog').close();toolsMenu(ctx)}}>${brand()}<span>${cap(tool)}</span><span class="sp"></span>${glyph('down',11)}</button>`}
  <div class="ws"><div><b>${merchant?ctx.shopName:company.name}</b>${company.city}, ${company.currency}</div></div>
  ${list(links)}
  ${merchant?nothing:html`<h6>Shared</h6>${list(ctx.words.nav.shared)}`}
  <div class="sp"></div>
  ${merchant?html`<div class="ws"><b>Need help?</b><br>${courier.phone||(ctx.demo?'Call Tandem · 0800 555 111':'Contact your courier')}</div>`:nothing}
  ${ctx.demo?html`<div class="made-up"><a href="../" aria-label="Made-up data · Inhouse website">${brand(12)}<span>Made-up data</span></a></div>`:nothing}
  <button type="button" class="ft" title=${ctx.user.name+', person menu'} @click=${e=>{if(compact)e.currentTarget.closest('dialog').close();peopleMenu(ctx)}}>
  ${avatar(ctx.user.name)}<span>${ctx.user.name}<small>${ctx.roleName(ctx.user.role)}</small></span><span class="sp"></span>${glyph('down',11)}</button></nav>`
}
export function shell(ctx,{title,hint,actions,body,selected,counts={},tool=ctx.tool}){
  const path=selected??ctx.route.path.split('?')[0]
  const drawer=()=>dialog({title:cap(tool),compact:true,body:navigation(ctx,tool,path,counts,true)})
  return html`<div class="app" data-tool=${tool} style=${tool==='merchant'&&ctx.firm.courier?.colour?'--deep:'+ctx.firm.courier.colour:nothing}><a class="skip-link" href="#main" @click=${e=>{e.preventDefault();document.getElementById("main").focus()}}>Skip to content</a>${navigation(ctx,tool,path,counts)}
  <main class="main" id="main" tabindex="-1"><div id="assistant"></div>
    ${ctx.examples?html`<div class="assistant-strip"><b>Made-up data in this browser</b><span class="sp"></span>${button(ctx.config.trial?'Clear examples and return':'Back to first day',ctx.endTrial,'s')}</div>`:nothing}
    <div class="offline" ?hidden=${navigator.onLine} role="status">No connection. Work saved on this device will be sent when you reconnect.</div>
    <div class="bar"><button type="button" aria-label="Open menu" class="open-menu" @click=${drawer}>${brand(16)}</button>
    <h1>${title}</h1>${hint?html`<span class="mu">${hint}</span>`:nothing}<span class="sp"></span>${actions??nothing}</div>
    ${body}
  </main>${tool==='merchant'?html`<nav class="shop-shortcuts" aria-label="Shop">
      ${ctx.words.nav.merchant.slice(0,4).map(([url,label])=>html`<a href=${'#'+url} aria-current=${path===url?'page':nothing}>${menuIcon(ctx.icons,url)}${label}</a>`)}
    </nav>`:nothing}</div>`
}
export const denied=(ctx,action,reason)=>shell(ctx,{title:'Access',body:accessDenied(ctx,action,reason)})
export function offline(){
  document.querySelectorAll('.offline').forEach(el=>{el.hidden=navigator.onLine})
}

import {html,render,nothing} from '../vendor/lit-html.js'
import {icon,mark} from './icons.mjs'
export {html,render,nothing}
export const cap=s=>s[0].toUpperCase()+s.slice(1)
export const initials=s=>s.split(' ').map(w=>w[0]).slice(0,2).join('').toUpperCase()
// Only trusted, bundled icon paths enter this function. All text is interpolated by lit.
function bundled(svg){
  const template=document.createElement('template')
  template.innerHTML=svg
  const node=template.content.firstElementChild
  node.setAttribute('aria-hidden','true')
  return node
}
export const glyph=(name,size=14)=>bundled(icon(name,size))
export const brand=(size=13)=>bundled(mark(size))
export const menuIcon=(icons,path)=>icons[path]?bundled(icons[path]):glyph('box')
export const avatar=(name,k='')=>html`<span aria-hidden="true" class=${'av '+k}>${initials(name)}</span>`
export function button(text,click,kind='',symbol='',disabled=false){
  return html`<button type="button" class=${'bt '+kind} @click=${click} ?disabled=${disabled}>${symbol?glyph(symbol,13):nothing}${text}</button>`
}
export const jump=(url,text,kind='')=>html`<a class=${kind} href=${'#'+url}>${text}</a>`
export const iconButton=(name,label,click)=>html`<button type="button" class="icon-btn" title=${label} aria-label=${label} @click=${click}>${glyph(name)}</button>`
export const line=(label,value)=>html`<div class="kv"><span>${label}</span><span>${value}</span></div>`
export const tag=(value,tone='')=>html`<span class=${'tag '+tone}>${value}</span>`
export const badge=(value,tone='id')=>html`<span class=${'st '+tone}>${value}</span>`
export const metrics=items=>html`<dl class="kp">${items.map(([label,value,note])=>html`<div><dt>${label}</dt><dd><b>${value}</b>${note?html`<span>${note}</span>`:nothing}</dd></div>`)}</dl>`
export const panel=(name,content,close)=>html`<aside class="detail" ?data-dismissible=${!!close} aria-label=${name}><div class="bh"><h2 class="h">${name}</h2><span class="sp"></span>${close?iconButton('x','Close',close):nothing}</div><div class="detail-body">${content}</div></aside>`
let timer
export function notify(text){
  const node=document.getElementById('notice')
  node.textContent=text
  clearTimeout(timer)
  timer=setTimeout(()=>{node.textContent=''},4500)
}
export function csv(rows){
  return rows.map(row=>row.map(value=>{
    let cell=String(value??'')
    if(/^[\s\p{Cc}\p{Cf}]*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20]/u.test(cell))cell="'"+cell
    return '"'+cell.replaceAll('"','""')+'"'
  }).join(',')).join('\r\n')
}
export function download(name,text,type='text/csv;charset=utf-8'){
  const url=URL.createObjectURL(new Blob([text],{type}))
  const a=document.createElement('a')
  a.download=name;a.href=url;a.click()
  setTimeout(()=>URL.revokeObjectURL(url),1500)
}

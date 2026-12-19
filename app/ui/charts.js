import {html,nothing} from './view.js'
import {money,number} from '../core/money.js'

export function bars(name,data,format=money){
  if(!data.length)return nothing
  const high=data.reduce((max,item)=>Math.max(max,Math.abs(item.value)),1)
  const showLabels=data.length<=15
  return html`<figure class="bar-series" aria-label=${name}>
    <figcaption>${name}</figcaption>
    <div class="bars">${data.map(({label,value,muted})=>{
      const summary=label+' · '+format(value)
      const ink=value<0?'negative':muted?'quiet':''
      return html`<div class=${ink} title=${summary} role="img" aria-label=${summary}>
        <i style=${'height:'+Math.abs(value)*100/high+'%'}></i>
      </div>`
    })}</div>
    ${showLabels?html`<div class="bar-names">${data.map(item=>html`<span>${item.label}</span>`)}</div>`:nothing}
  </figure>`
}
export function comparison(amount,max,format=money){
  const value=Math.min(100,Math.abs(amount)*100/Math.max(1,max))
  return html`<span class="amount-bar"><i aria-hidden="true" style=${'width:'+value+'%'} class=${amount<0?'negative':''}></i><span>${format(amount)}</span></span>`
}
export function movement(title,segments,format=money){
  const parts=segments.filter(s=>s[1]>0)
  if(!parts.length)return nothing
  return html`<figure class="flow-series">
    <figcaption>${title}</figcaption><div aria-hidden="true">${parts.map(([key,value])=>html`<i title=${key+' · '+format(value)} style=${'flex:'+value}></i>`)}</div>
    <dl>${parts.map(([key,value])=>html`<div><dt>${key}</dt><dd>${format(value)}</dd></div>`)}</dl></figure>`
}
export function activity(records){
  const byHour=new Map()
  for(const row of records){
    const key=row.at.slice(11,13)+':00'
    byHour.set(key,(byHour.get(key)??0)+1)
  }
  return bars('Entries on this page by hour, UTC',[...byHour.entries()].sort().map(([label,value])=>({label,value})),number)
}

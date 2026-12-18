import fs from 'node:fs'

export const read = file => fs.readFileSync(file,'utf8').trim()
export const json = file => JSON.parse(read(file))
export const status = json('site/status.json')
export const features = status.features
export const words = json('site/words.json')
export const tools = Object.keys(words.tools)
export const actions = json('contracts/actions.json').actions
export const repo = 'https://github.com/' + status.repo
export const slug = value => value.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')
export const cap = s => s[0].toUpperCase() + s.slice(1)
export const esc = text => String(text).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
export const each = (list, fn) => list.map(fn).join('')
export const logo = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24"><path fill="currentColor" d="M1 1h7v7h15v15h-7v-8H8v8H1z"/></svg>'
export const link = (url,text,cls='') => `<a href="${url}"${cls ? ` class="${cls}"` : ''}>${text}</a>`
export const toolLink = id => link(`~/${id}/`, cap(id))
export const caseLink = item => `~/use-cases/#${slug(item[0])}`
export const pair = ([k,v]) => `<div class="pair"><span>${k}</span><span>${v}</span></div>`
export const release = id => ({planned:'Planned',demo:'Demo',ready:'Ready, version '+status.version})[status.tools[id]]
export const title = (h,aside='') => `<div class="section-title"><h2>${h}</h2>${aside?`<div class="muted sm">${aside}</div>`:''}</div>`
export const intro = (h,desc) => `<div class="section-intro"><h2>${h}</h2><p class="muted">${desc}</p></div>`
export const columns = (sets) => `<div class="columns">${each(sets,([name,items])=>`<div class="rule"><h3>${name}</h3>${each(items,t=>`<p class="sm">${t}</p>`)}</div>`)}</div>`
export function table([headers,...rows],cls=''){
  return `<table class="${cls}"><thead><tr>${each(headers,h=>`<th scope="col">${h}</th>`)}</tr></thead><tbody>${each(rows,row=>`<tr>${each(row,(v,i)=>`<td data-label="${esc(headers[i])}">${v}</td>`)}</tr>`)}</tbody></table>`
}
export const setupText = (id,extra='') => words.setup_prompt.replace('Inhouse',status.name+(id?' '+cap(id):''))+(extra?'\n'+extra:'')
export const copyButton = (prompt,label='Copy the setup prompt',cls='button') => features.server ? `<button class="${cls}" data-copy="${esc(prompt)}">${label}</button>` : ''
const first = {parcels:'orders',pay:'match',visits:'coverage',plan:'reorder',checks:'flagged/first',access:'people/farah'}
export const available = id => features.demo && status.tools[id] && status.tools[id]!=='planned'
export const demoButton = (id='parcels',cls='button') => available(id) ? link(`~/demo/#/${id}/${first[id]}`,'Open the demo',cls) : ''
export const ctas = id => `<div class="ctas">${features.server ? copyButton(setupText(id)) : !available(id||'parcels') ? id ? link('#flow','See the whole flow','button') : link('~/parcels/','See how Parcels works','button') : ''}${demoButton(id,features.server?'button secondary':'button')}</div>`
export const setup = id => features.server ? `<section>${title('Set up '+cap(id))}<div class="prompt"><p>${esc(setupText(id))}</p>${copyButton(setupText(id),'Copy the prompt','button secondary')}</div></section>` : `<section class="release-note">Setup by your assistant comes with the first release. ${link('~/guide/','Read the setup guide','more')}</section>`

const used = new Set()
export function frame(tool,w,h,shots,cls='',eager=false){
  const pct = (x,denom) => (x/denom*100).toFixed(4)+'%'
  return `<div class="frame ${cls}" data-tool="${tool}" style="aspect-ratio:${w}/${h}">${each(shots,([key,x,y,width,height,radius,size,left,top])=>{
    const file = key.replaceAll('/','-')+'.webp'
    used.add(file)
    const group = key.split('/')[0]
    const summary = key.replaceAll('/',' ').replaceAll('-',' ')
    const interactive = (available(group) || (['track','merchant'].includes(group) && features.merchant_pages)) && (key!=='parcels/runs-assistant'||features.mcp||features.browser_tools)
    const tag = interactive ? 'a' : 'div'
    const alt=esc(cap(summary))
    const photo=`<img alt="${alt}" loading="${eager?'eager':'lazy'}" decoding="async" src="~/screens/${file}" style="width:${pct(size,width)};left:${pct(left,width)};top:${pct(top,height)}">`
    const content=eager?photo:`<template>${photo}</template><noscript>${photo}</noscript>`
    return `<${tag} class="shot" aria-label="${alt}" ${interactive ? `href="~/demo/#/see/${key}"` : ''} style="left:${pct(x,w)};top:${pct(y,h)};width:${pct(width,w)};height:${pct(height,h)};border-radius:${radius}">${content}</${tag}>`
  })}</div>`
}
export function writeScreens(write){
  for (const file of used) write('screens/'+file,fs.readFileSync('site/screens/'+file))
}
export function fullFrame(tool,key,height=520,pad=28,eager=false){
  const w = 1200-pad*2
  return frame(tool,1200,height,[[key,pad,pad,w,height-pad,'5px 5px 0 0',w,0,0]],'',eager)
}

import {read,json,tools,words,actions,each,esc,cap,slug,link,toolLink,features,release,title,intro,columns,table,pair,ctas,setup,setupText,copyButton,fullFrame,frame} from './common.mjs'
import {examplesFor} from './examples.mjs'
import {toolNav} from './layout.mjs'
const crops = json('site/frames.json')
const kinds = {r:'Reads',c:'Changes',y:'Needs a yes'}

function flow(id,t){
  return `<section id="flow">${title('The whole flow, and who does what')}
<div class="lanes">${read(`site/art/${id}-flow.html`)}</div>
<div class="route" data-tool="${id}"><ol>${each(t.flow,([lane,what,how])=>`<li><span>${t.lanes[lane]}</span><div><b>${what}</b><p>${how}</p></div></li>`)}</ol><p>${t.loop[2]}</p></div></section>`
}
function steps(id,t){
  return `<div class="steps">${each(t.steps,([name,who,body,record,error],i)=>{
    if (!features.offline && name==='No signal, no problem') name='Saving a visit'
    if (!features.offline) body=body.replace(' and works with no signal','').replace('Visits are saved on the phone and sent when it’s back. The phone always shows how many are waiting.','The design shows which visits still need to be sent.')
    if (!features.company_sign_in) body=body.replace(' or connect the sign-in you already use','')
    return `<section class="step" id="step-${i+1}"><div><span class="muted sm">${i+1}</span> <span class="tag">${who}</span>
    <h3>${name}</h3><p class="muted">${body}</p>
    <dl class="explain sm"><dt>Recorded</dt><dd>${record}</dd><dt>If it goes wrong</dt><dd>${error}</dd></dl></div>
    ${frame(id,868,344,crops[id][i])}</section>`
  })}</div>`
}
function merchants({title,text,intro:summary,parts}){
  const shots = [['merchant/orders',22,22,570,322,'5px 5px 0 0',864,-110.4,-26.4],['track/one',22,22,570,322,'5px 5px 0 0',806.4,-71.7,-39.2]]
  return `<section class="merchants">${intro(title,summary)}<div class="split">${each(parts,(p,i)=>`<div>${frame('parcels',592,344,[shots[i]])}
<h3>${p.title}</h3><p class="muted">${p.text.replace(' and in their language','')}</p>${each(p.lines,pair)}
${link('~/demo/#/see/'+(i?'track/one':'merchant/today'),i?'See her page':'See Mwezi’s page','more')}</div>`)}</div></section>`
}
function industries(id,t){
  const rows = t.industries.map(line=>features.server?[...line,copyButton(setupText(id,line.join('. ')),'Copy prompt','more')]:line)
  return `<section class="industries">${intro('Make it fit your work','The flow stays. The words, the steps and the rules are yours.')}
<div class="examples">${each(t.cards,([name,what,lines])=>`<div data-tool="${id}"><div class="example-title"><b>${what}</b><span>${name}</span></div>${each(lines,([label,value,changed])=>pair([label,changed?`<b>${value}</b>`:value]))}</div>`)}</div>
${table([['If you do','It works on','What changes','First rule to set',...features.server?['']:[]],...rows])}</section>`
}
function assistant(id,t){
  const [name,desc,properties,permission]=t.schema_shown
  const code = `{\n  "name": "${name}",\n  "description": "${desc}",\n  "inputSchema": {\n${properties.map(([k,v])=>`    "${k}": { ${v} }`).join(',\n')}\n  },\n  "needs": "${permission}"\n}`
  const summary = features.mcp?`Your assistant can use ${cap(id)} through the page, its schema or the server. It can do what you can do, no more, and it waits for your yes when money, messages or deleting are involved.`:`These examples show how a request maps to a ${cap(id)} action. Open an action to read what it needs and when a person has to say yes.`
  return `<section>${intro('Ask for it in your own words',summary)}
  <div class="split asks"><div><div class="key">${each(Object.entries(kinds),([k,v])=>`<span class="kind ${k}">${v}</span>`)}</div>
  ${each(t.ask_in_your_own_words,([k,q,action])=>link('~/schema/#'+action,`<span class="kind ${k}"><span class="sr">${kinds[k]}. </span>${q}</span><code>${action}</code>`,'question'))}
  </div><div><pre>${esc(code)}</pre><p class="muted sm">${link('~/schema/#'+name,'Read the full action schema','more')}</p></div></div></section>`
}
export function tool(id){
  const t = words.tools[id]
  const facts = t.facts.map(([name,value])=>[name,name==='Release'?release(id):(!features.company_sign_in?value.replace(', or your sign-in service',''):value)])
  return `${toolNav(id)}<div class="tool-lead">
  <div><h1>${t.headline}</h1><p>${t.intro}</p>${ctas(id)}</div>
  <div class="tool-facts">${each(facts,pair)}</div>
  ${fullFrame(id,t.hero_picture[0],520,28,true)}
  ${id==='parcels'?`<div class="map-mobile" aria-hidden="true">${read('site/art/parcels-map.svg')}</div>`:''}</div>
  ${flow(id,t)}${steps(id,t)}
  ${features.merchant_pages && t.merchants_and_customers?merchants(t.merchants_and_customers):''}
  ${industries(id,t)}${assistant(id,t)}
  <section>${columns([['Comes in',t.comes_in],['Goes out',t.goes_out],['What it doesn’t do',t.does_not_do]])}</section>
  ${examplesFor(id)}
  ${setup(id)}`
}
export function uses(){
  return `<div class="lead"><h1>Start from your kind of work</h1><div><p>${features.setups?'Eight ready-made setups. Each one picks the tools, renames the steps and sets the first rules.':'Eight kinds of work these tools fit. Each shows the tools to start with.'}</p></div></div>
${each(words.use_cases,([name,desc,ids,steps,settings,line])=>`<section class="step use" id="${slug(name)}">
<div><h2>${name}</h2><p class="muted sm">${desc}</p><div class="rule sm">Tools &nbsp; ${ids.map(toolLink).join(', ')}</div></div>
<div><div class="journey">${each(steps,([id,value])=>`<a href="~/${id}/" data-tool="${id}"><span class="sm">${cap(id)}</span><b>${value}</b></a>`)}</div>
${features.demo?examplesFor(ids[0]):''}
<dl class="settings sm">${each(settings,([k,v])=>`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>
${features.server?`<div class="line-prompt"><span>${line}</span>${copyButton(setupText('',line),'Copy prompt','more')}</div>`:''}</div></section>`)}
<section class="split other"><div><h2>Yours isn’t here?</h2><p class="muted">Most work comes down to the same five things. Start by naming each one where you work.</p></div>
${table(json('site/home.json').other)}</section>${features.setups&&features.server?`<section>${title('Draft my setup')}${copyButton('Read USECASES.md in github.com/tanzir71/inhouse. Ask me ten questions about my work, then draft a setup. Don’t install anything yet.','Copy the prompt')}</section>`:''}`
}

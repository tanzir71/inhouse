import {walkthroughs} from './examples.mjs'
import {read,cap,slug,each,actions,esc,link,tools,repo,features,status} from './common.mjs'
const sectionLinks = (items) => `<aside><nav aria-label="On this page">${each(items,([id,name])=>link('#'+id,name))}</nav></aside>`
function markdown(file){
  const sections = []
  let html = ''
  const format = s => esc(s).replace(/\[([^\]]+)\]\(SETUP\.md\)/g,'<a href="~/guide/">$1</a>').replace(/\[([^\]]+)\]\((https:\/\/[^)]+)\)/g,'<a href="$2">$1</a>').replace(/\x60([^\x60]+)\x60/g,'<code>$1</code>')
  let fence=false, list=false
  for (const line of read(file).split(/\r?\n/)){
    if (line.startsWith('\x60\x60\x60')){html+=fence?'</code></pre>':'<pre><code>';fence=!fence;continue}
    if (fence){html+=esc(line)+'\n';continue}
    if (list&&!line.startsWith('- ')){list=false;html+='</ul>'}
    if (line.startsWith('# ')||!line.trim())continue
    if (line.startsWith('## ')){
      const title = line.slice(3), id = slug(title)
      sections.push([id,title])
      html+=`<h2 id="${id}">${esc(title)}</h2>`
    } else if(line.startsWith('### '))html+='<h3>'+format(line.slice(4))+'</h3>'
    else if(line.startsWith('- ')){
      if(!list){list=true;html+='<ul>'}
      html+='<li>'+format(line.slice(2))+'</li>'
    }else html+='<p>'+format(line)+'</p>'
  }
  if(list)html+='</ul>'
  if(file==='SETUP.md'&&features.demo){
    sections.unshift(['try','Try the tools'])
    html=walkthroughs()+html
  }
  return [sections,html]
}
function schema(){
  const list = each(tools,id=>`<section class="action-group" id="${id}"><h2>${cap(id)}</h2>${each(actions.filter(a=>a.name.startsWith(id+'.')),a=>{
    const fields=Object.keys(a.input.properties)
    return `<article id="${a.name}" data-action>
    <h3>${link('#'+a.name,esc(a.title))}</h3><code>${a.name}</code><p>${esc(a.description)}</p>
    <dl>${each([['Action',{read:'Reads',change:'Changes',needs_yes:'Needs a yes'}[a.kind]],['Permission',a.needs],['Scope',a.places.replaceAll('_',' ')],['Person must confirm',a.asks_a_person?'Yes':'No'],['Undo',a.undo || 'Unavailable']],([k,v])=>`<dt>${k}</dt><dd>${esc(v)}</dd>`)}</dl>
    ${fields.length?`<details><summary>Inputs (${fields.length})</summary><pre>${esc(JSON.stringify(a.input,null,2))}</pre></details>`:'<p>No inputs.</p>'}</article>`
  })}</section>`)
  return [tools.map(t=>[t,cap(t)]),`<p>Each entry gives the action name, permission and inputs. The list describes the intended interface. See the release status on each tool’s page.</p>
  <p>${link(repo+'/blob/main/contracts/actions.json','Read the JSON file')}</p>
  <div class="search"><label for="filter-actions">Find an action</label><input type="search" id="filter-actions" placeholder="Try orders or approve"><span id="matches" role="status">${actions.length} actions</span></div>${list}`]
}
const doc = (title,[sections,content])=>`<div class="guide">${sectionLinks(sections)}<div><h1>${title}</h1>${content}</div></div>`
export function guides(publish){
  for(const [path,name,file,description] of [
    ['guide/','Setup guide','SETUP.md','What to prepare and how to set up a copy of Inhouse.'],
    ['guide/assistants/','For assistants','ASSISTANTS.md','How permissions, human approvals and assistant tools work.'],
    ['guide/system-check/','System check','SYSTEM-CHECK.md','How to tell if a self-hosted installation is ready.'],
    ['security/','Security','SECURITY.md','Report a problem privately and read the project’s security requirements.'],
    ['changes/','Change log','CHANGELOG.md','What changed in Inhouse.'],
    ['schema/','Action schema','','Find an action, its permission, inputs and approval rules.']
  ]) publish(path,name,description,doc(name,file?markdown(file):schema()))
  publish('404.html','Page missing','Return to the home page.',doc('That page isn’t here',[[],`<p>${link('~/','Go to the home page','more')}</p>`]))
}

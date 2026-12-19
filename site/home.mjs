import {country,orders,weeks,ticks,people,people2} from './art/art.mjs'
import {json,read,words,tools,status,features,each,esc,title,intro,table,link,caseLink,cap,ctas,demoButton,setup,setupText,copyButton,release,fullFrame,frame} from './common.mjs'
const data = json('site/home.json')
function panels(){
  const desktop = [read('site/art/parcels.svg'),country(479,398,-112,10,.95),orders(404,67,6),weeks(339,128),ticks(343,138),people(13)]
  const mobile = [read('site/art/parcels-phone.svg'),country(350,250,-122,34,.8),orders(320,64,5),weeks(320,104),ticks(320,108),people2()]
  return `<nav class="panels" aria-label="Explore the six tools">${each(data.panels,([name,summary,caption],i)=>`
<a href="${name.toLowerCase()}/" data-tool="${name.toLowerCase()}">
<div class="art desktop" aria-hidden="true">${desktop[i]}</div><div class="art mobile" aria-hidden="true">${mobile[i]}</div>
<div class="caption"><span>${name}</span><b>${summary}</b><span>${caption}</span></div></a>`)}</nav>`
}
const tabText = [
  ['Run a courier, from first scan to payout','Orders, hubs, rider runs, second tries and cash on delivery. It ends with what each merchant is owed, and the sum behind it.','Couriers, pharmacies, refills','Order sheets and chat groups'],
  ['Know who is owed what, and prove it','Line up two files, find the payments that are missing and send a claim with the rows behind it.','Shops, accounts teams','Manual statement checks'],
  ['Know what happened at every stop','Send a route to a phone. See which shops were visited, what was counted and where to go next.','Field teams, distributors','Photo threads and visit sheets'],
  ['Buy what will sell, and suggest what shops need','See what will run out first, how much to buy and which orders fit the money you have.','Buyers, warehouse teams','Stock and order sheets'],
  ['Say what looks wrong. See it the day it happens','Try a rule on past rows. See the evidence and ask the person involved before anyone decides.','Operations, accounts','Spot checks by hand'],
  ['Decide who can do what, for people and their AI','Give a person a role at one place. See the reason behind each decision and take access away when they leave.','Owners, IT, team leads','Separate permission lists']
]
function tabs(){
  return `<div class="chooser"><nav aria-label="Pick a tool" class="tabs">${each(tools,(id,i)=>`<a id="tab-${id}" href="~/${id}/" data-tool="${id}" data-tab="${id}" aria-current="${i===0}">${cap(id)}</a>`)}</nav>
${each(tools,(id,i)=>{
  const [name,summary,who,replaces] = tabText[i]
  return `<div class="choice" id="choice-${id}" data-tool="${id}" ${i?'hidden':''}><div class="choice-text"><div><h3>${name}</h3><p class="sm">${summary}</p></div>
  <dl class="sm">${each([['For',who],['Replaces',replaces],['Release',release(id)]],([k,v])=>`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>${link(id+'/','See the whole flow','button small')}</div>
  ${fullFrame(id,words.tools[id].hero_picture[0],534,24)}</div>`
})}</div>`
}
function order(){
  const access = ['Ramil may accept it','Grace may send it','Mark may take the cash','Peter may settle it','Nadia may look','Liza may take photos']
  return `<div class="journey">${each(data.steps,([name,label,desc,amount],i)=>`<a href="${name.toLowerCase()}/" data-tool="${name.toLowerCase()}"><span class="sm">${name}</span><b>${label}</b><span class="sm">${desc}</span><strong>${amount}</strong><small>${i===0?'<b>Access.</b> ':''}${access[i]}</small></a>`)}</div><div class="permission">Access checks who may do each step</div>`
}
function assistantSetup(){
  if (!features.server) return setup('parcels')
  const steps = [['It asks first','What you run, how many places, which files you keep.'],['It shows a plan','Nothing is installed until you say yes.'],['It uses made-up data','Click around before a real record goes in.'],['It brings your files in','You settle the columns it isn’t sure about.'],['It runs the system check',features.system_check?'41 checks, then a short list for a person.':'See what needs a person.']]
  return `<section>${intro('Your assistant sets it up. A check decides if it worked.','Paste this into the assistant you already use. It follows the guide in the repo, one step at a time, and asks before each one.')}
  <div class="prompt"><p>${esc(setupText())}</p>${copyButton(setupText(),'Copy','button secondary')}</div>
  <ol class="install">${each(steps,([a,b])=>`<li><b>${a}</b><p>${b}</p></li>`)}</ol>
  ${frame('shared',1200,388,[['setup/in-your-assistant',20,20,570,368,'5px',590,0,0],['setup/system-check',610,20,570,368,'5px',590,0,0]])}</section>`
}
export function home(){
  const facts = [['Open source','Apache 2.0, no paid edition'],['Your server',features.postgres?'TypeScript and PostgreSQL':'Private installation'],['No fee per person','Riders and shops are free to add'],...features.offline?[['Works with no signal','On any phone with a browser']]:[],['Any AI model, or none','The one you already pay for']]
  const team = data.team.map(row=>[...row])
  team[0][0]='Setup'
  if (!features.postgres) team[2][2]='In development'
  if (!features.company_sign_in) team[3][2]='Not yet. People sign in with a phone code.'
  if (!status.help_for_hire) team.pop()
  if (!features.server) team.splice(5,1)
  return `<div class="lead"><h1>Bring your operations in&#8209;house</h1>
<div><p>Six open source tools for firms that move goods, send people out and settle money. Run them on your own server, by hand or through your AI assistant.</p>${ctas()}</div></div>
${panels()}<dl class="facts">${each(facts,([name,text])=>`<div><dt>${name}</dt><dd>${text}</dd></div>`)}</dl>
<section>${title('One order, followed through every tool','Each step adds to the same record, so nobody types it twice.')}${order()}</section>
<section id="tools">${title('Start with one. Add the next when you need it.',status.tools.parcels==='ready'?'Parcels is released first. The others are demos until each is ready.':'Being built in the open. Parcels comes first.')}${tabs()}</section>
<section id="assistants">${intro('People and their assistants, on the same screen','Every action in every tool is defined once, with a schema. A person gets a form. An assistant gets the same thing to read and call. Both go through the same permission check and land in the same log.')}
${fullFrame('shared','parcels/runs-assistant',486,24)}
<div class="columns">${each(data.assistants,([name,label,text],i)=>`<div class="rule"><h3 class="small-heading">${name} <span class="tag">${[true,features.browser_tools,features.mcp][i]?label:'Planned'}</span></h3><p class="muted sm">${text}</p></div>`)}</div></section>
<section>${title('Made for couriers. Works for a lot more.',link('use-cases/','All use cases','more'))}
${table([['If you are','What usually goes wrong','Tools to start with','Walkthrough'],...words.use_cases.map(row=>[row[0],row[1],row[2].map(cap).join(', '),link(caseLink(row),'See the day','more')])],'cases')}</section>
${assistantSetup()}
<section>${title('What your IT team will ask')}<div class="columns">${each(data.questions,([name,answer,note],i)=>{
    if(i===4){if(!features.company_sign_in) answer='Not yet. People sign in with a phone code.'
      if(!features.passkeys)note='Phone codes'}
    if(i<2&&!features.system_check)note=''
    return `<div class="rule"><h3 class="small-heading">${name}</h3><p class="muted sm">${answer}</p>${note?`<p class="sm">${note}</p>`:''}</div>`
  })}</div></section>
<section>${intro('A small team or a large company','The same tools. What changes is where they run and how many people say yes.')}${table(team)}</section>
<section id="prices">${intro('What teams pay today','List prices in US dollars. These products do more than ours in places, and ours fit some work better. Check the price on the day.')}${table(data.prices,'prices')}</section>
${features.demo?`<section>${title('Try it with made-up data first','The demos run in your browser. Nothing to install, nobody to call.')}${demoButton()} ${status.help_for_hire?link('https://tanziro.com','Have us set it up','button secondary'):''}</section>`:''}`
}

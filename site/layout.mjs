import {status,tools,logo,features,repo,demoButton,cap,esc,link,toolLink,caseLink,words,each} from './common.mjs'
const brand = link('~/',logo+esc(status.name),'brand')
const toolList = each(tools,toolLink)
const nav = `<a class="skip" href="#content">Skip to content</a>
<header><div class="container nav">${brand}
<details class="wide"><summary>Tools</summary><nav aria-label="Tools">${toolList}</nav></details>
<nav class="wide links" aria-label="Main">${link('~/use-cases/','Use cases')}${link('~/#assistants','For assistants')}${link('~/security/','Security')}${link('~/#prices','Prices')}</nav>
<div class="space"></div><nav class="wide links" aria-label="Project">${link('~/guide/','Docs')}${link(repo,'GitHub')}</nav>
${demoButton('parcels','button small')}
<details class="compact"><summary aria-label="Menu"><svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><path d="M2 4h16M2 10h16M2 16h16" fill="none" stroke="currentColor" stroke-width="1.5"/></svg></summary>
<nav aria-label="Main">${toolList}${link('~/use-cases/','Use cases')}${link('~/#assistants','For assistants')}${link('~/security/','Security')}${link('~/#prices','Prices')}${link('~/guide/','Docs')}${link(repo,'GitHub')}</nav></details>
</div></header>`
const footer = `<footer><div class="container footer sm"><div>${brand}<p>Open source tools for running operations.<br>Demo data is made up.</p></div>
<div><b>Tools</b>${toolList}</div><div><b>Use cases</b>${each(['Couriers','Distributors','Online sellers','Service teams'],(n,i)=>link(caseLink(words.use_cases[[0,1,2,4][i]]),n))}${link('~/use-cases/','All eight')}</div>
<div><b>Build</b>${link('~/guide/','Setup guide')}${features.demo?link('~/guide/#try','Try the tools'):''}${link('~/schema/','Schema')}${link('~/guide/assistants/','Server for assistants')}${link('~/guide/system-check/','System check')}</div>
<div><b>Project</b>${link(repo,'GitHub')}${link(repo+'/blob/main/LICENSE','Apache 2.0 licence')}${link('~/security/','Security')}${link('~/changes/','Change log')}</div></div>
<div class="container credit sm">Designed by ${link('https://tanziro.com','Tanzir Rahman, tanziro.com')}</div></footer>`
export const toolNav = id => `<nav class="toolnav" aria-label="All tools">${each(tools,t=>`<a data-tool="${t}" href="~/${t}/" ${id===t?'aria-current="page"':''}><span>${logo}</span>${cap(t)}</a>`)}<small>${tools.indexOf(id)+1} of 6 tools</small></nav>`

export function page(write,path,title,desc,content,share='home'){
  const missing = path === '404.html'
  const base = 'https://'+status.repo.replace('/','.github.io/')+'/'
  const prefix = missing ? base : '../'.repeat(path.split('/').filter(Boolean).length)||'./'
  const fullTitle = esc(title+' | '+status.name)
  const document = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${fullTitle}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${base+path}">
<meta property="og:title" content="${fullTitle}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:type" content="website">
<meta property="og:url" content="${base+path}">
<meta property="og:image" content="${base}share/${share}.jpg">
<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="~/mark.svg" type="image/svg+xml">
<link rel="stylesheet" href="~/fonts/fonts.css">
<link rel="stylesheet" href="~/site.css">
<script src="~/site.js" defer></script>
</head>
<body>${nav}<main id="content" class="container">${content}</main>${footer}
<div role="status" class="notice"></div>
${features.server?'<dialog><form method="dialog"><h2>Copy this prompt</h2><textarea aria-label="Setup prompt" readonly></textarea><button class="button">Close</button></form></dialog>':''}
</body></html>`
  // A missing URL can have any depth. An explicit base keeps its links inside the project.
  write(missing?path:path+'index.html',document.replace('<head>',missing?`<head><base href="${base}">`:'<head>').replaceAll('~/',missing?'./':prefix))
}

import {chromium} from 'playwright'
import fs from 'node:fs'
import {createServer} from 'node:http'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

export async function staticServer(){
  const folder=path.resolve('docs')
  const types={'.svg':'image/svg+xml','.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.json':'application/json','.webmanifest':'application/manifest+json','.css':'text/css','.woff2':'font/woff2','.jpg':'image/jpeg','.webp':'image/webp'}
  const files=new Map()
  const server=createServer((req,res)=>{
    const url=new URL(req.url,'http://localhost')
    const file=path.resolve(folder,'.'+url.pathname+(url.pathname.endsWith('/')?'index.html':''))
    if(!file.startsWith(folder+path.sep)||(!files.has(file)&&!fs.statSync(file,{throwIfNoEntry:false})?.isFile())){res.writeHead(404);res.end();return}
    res.setHeader('Content-Type',types[path.extname(file)]??'application/octet-stream')
    if(!files.has(file))files.set(file,fs.readFileSync(file))
    res.end(files.get(file))
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  return {base:'http://127.0.0.1:'+server.address().port+'/',close:()=>server.close()}
}
export const launch=()=>chromium.launch({executablePath:process.env.CHROME})
export async function scan(base,browser,widths,selected){
  const paths=JSON.parse(fs.readFileSync('app/routes.json','utf8')).filter(r=>!selected.length||selected.includes(r[0]))
  const tasks=widths.flatMap(width=>paths.map(([key,,kind])=>[key,width||((kind==='phone'||key.includes('phone-'))?300:1440)]))
  const results=[]
  async function worker(){
    while(tasks.length){
      const [key,width]=tasks.shift()
      const errors=[]
      const page=await browser.newPage({viewport:{width,height:width<400?620:900},serviceWorkers:'block'})
      page.on('pageerror',e=>errors.push(String(e.stack||e.message||e).split('\n').slice(0,3).join(' ')))
      page.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,140))})
      page.on('response',r=>{if(r.status()>=400)errors.push(r.status()+' '+r.url().slice(-60))})
      let row
      try{
        await page.goto(base+'demo/#/see/'+key,{waitUntil:'load'})
        await page.waitForFunction(()=>!!document.querySelector('#app>*'),null,{timeout:45000})
        await page.evaluate(()=>document.fonts.ready)
        await page.waitForTimeout(90)
        row=await page.evaluate(()=>{
          const body=document.body.innerText
          const root=document.querySelector('dialog[open]')??document.querySelector('#app')
          const unnamed=[...root.querySelectorAll('button,a,select,input:not([type=hidden]),textarea')].filter(n=>n.getClientRects().length&&!n.textContent.trim()&&!n.ariaLabel&&!n.title&&!n.labels?.length&&!n.placeholder&&!n.getAttribute('aria-labelledby')).length
          const collapsed=[]
          for(const el of root.querySelectorAll('main,section,.workspace,.column,.records,.scroll,[class*=scroll],.detail,aside,form,.fl,.bar,.pg,.kp,.visit-list,.run-stops')){
            if(!el.getClientRects().length||el.closest('[inert]')||!el.innerText.trim())continue
            const box=el.getBoundingClientRect()
            if(box.width<70||box.height<15||(el.scrollHeight>el.clientHeight+14&&box.height<60&&el.matches('.scroll,.records,.workspace,.column')))collapsed.push(el.localName+'.'+el.className+' '+Math.round(box.width)+'x'+Math.round(box.height)+' '+el.innerText.trim().slice(0,12).replaceAll('\n',' '))
          }
          return {collapsed,title:document.title,heading:root.querySelector('h1,h2')?.textContent,overflow:Math.max(0,document.documentElement.scrollWidth-innerWidth),unnamed,
            alerts:body.match(/Couldn’t open the page|You can’t open this page|still being built|That page isn’t here|could not be found|Nothing changed\. Try again|is not available in this build|undefined|NaN|Invalid Date|not allowed|[Cc]an’t load tracking/g),sample:body.replace(/\s+/g,' ').slice(-150)}
        })
      }catch(e){errors.push(e.message.slice(0,150))}
      finally{await page.close()}
      const result={key,width,...row,errors}
      results.push(result)
      if(errors.length||row?.collapsed.length||row?.unnamed||row?.overflow||row?.alerts&&key!=='access/error-not-allowed'||!row?.sample)console.log(JSON.stringify(result))
    }
  }
  await Promise.all(Array.from({length:3},worker))
  return results
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const {base,close}=await staticServer()
  const browser=await launch()
  try{
    const results=await scan(base,browser,(process.env.WIDTHS||'0').split(',').map(Number),process.argv.slice(2))
    fs.mkdirSync('shots',{recursive:true})
    fs.writeFileSync('shots/screen-results-'+(process.env.WIDTHS||'reference')+'.json',JSON.stringify(results,null,2))
    console.log('Inspected '+results.length+' pages')
    if(!results.length||results.some(r=>r.errors.length||r.collapsed.length||r.unnamed||r.overflow||!r.sample||(r.alerts&&r.key!=='access/error-not-allowed')))process.exitCode=1
  }finally{close();await browser.close()}
}

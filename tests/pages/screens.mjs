import {chromium} from 'playwright'
import fs from 'node:fs'
import {createServer} from 'node:http'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

export async function staticServer(){
  const folder=path.resolve('docs')
  const types={'.svg':'image/svg+xml','.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.json':'application/json','.webmanifest':'application/manifest+json','.css':'text/css','.woff2':'font/woff2','.jpg':'image/jpeg','.webp':'image/webp'}
  const server=createServer((req,res)=>{
    const url=new URL(req.url,'http://localhost')
    const file=path.resolve(folder,'.'+url.pathname+(url.pathname.endsWith('/')?'index.html':''))
    if(!file.startsWith(folder+path.sep)||!fs.statSync(file,{throwIfNoEntry:false})?.isFile()){res.writeHead(404);res.end();return}
    res.setHeader('Content-Type',types[path.extname(file)]??'application/octet-stream')
    fs.createReadStream(file).pipe(res)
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
        await page.waitForFunction(()=>!!document.querySelector('#app>*'),null,{timeout:8000})
        await page.evaluate(()=>document.fonts.ready)
        await page.waitForTimeout(90)
        row=await page.evaluate(()=>{
          const body=document.body.innerText
          const root=document.querySelector('dialog[open]')??document.querySelector('#app')
          const unnamed=[...root.querySelectorAll('button,a,select,input:not([type=hidden]),textarea')].filter(n=>n.getClientRects().length&&!n.textContent.trim()&&!n.ariaLabel&&!n.title&&!n.labels?.length&&!n.placeholder&&!n.getAttribute('aria-labelledby')).length
          return {title:document.title,heading:root.querySelector('h1,h2')?.textContent,overflow:Math.max(0,document.documentElement.scrollWidth-innerWidth),unnamed,
            alerts:body.match(/Couldn’t open the page|You can’t open this page|still being built|That page isn’t here|could not be found|Nothing changed\. Try again|is not available in this build|undefined|NaN|Invalid Date|not allowed|[Cc]an’t load tracking/g),sample:body.replace(/\s+/g,' ').slice(-150)}
        })
      }catch(e){errors.push(e.message.slice(0,150))}
      finally{await page.close()}
      const result={key,width,...row,errors}
      results.push(result)
      if(errors.length||row?.overflow||row?.alerts&&key!=='access/error-not-allowed'||!row?.sample)console.log(JSON.stringify(result))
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
  }finally{close();await browser.close()}
}

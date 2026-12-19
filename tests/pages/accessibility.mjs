import {launch,staticServer} from './screens.mjs'
import {createRequire} from 'node:module'
import {readdirSync,readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'

const require=createRequire(import.meta.url)
const {base,close}=await staticServer()
const browser=await launch()
const site=process.argv.includes('--site')
const selected=process.argv.slice(2).filter(k=>k!=='--site')
const pages=site?readdirSync('docs',{recursive:true}).map(p=>p.replaceAll('\\','/')).filter(p=>p.endsWith('index.html')&&!p.startsWith('demo/')).map(p=>[p.slice(0,-10)||'home']):JSON.parse(readFileSync('app/routes.json'))
const paths=pages.filter(([key])=>!selected.length||selected.includes(key))
const widths=(process.env.WIDTHS??'0,320').split(',').map(Number)
const output=process.env.REPORT_DIR||(site?'shots/accessibility-site':'shots/accessibility')
mkdirSync(output,{recursive:true})
const queue=paths.flatMap(([key,,kind])=>widths.map(w=>({key,width:w||(kind==='phone'||key.includes('phone-')?300:1440)})))
const results=[]
async function check(){
  while(queue.length){
    const row=queue.shift()
    const {key,width}=row
    const page=await browser.newPage({viewport:{width,height:width<480?620:900},serviceWorkers:'block',reducedMotion:'reduce'})
    page.setDefaultTimeout(45000)
    try{
      await page.goto(base+(site?(key==='home'?'':key):'demo/#/see/'+key))
      if(!site)await page.locator('#app>*').first().waitFor()
      await page.evaluate(()=>document.fonts.ready)
      await page.waitForTimeout(160)
      const accessible=await page.locator('body').ariaSnapshot()
      const id=key.replaceAll('/','-')+'-'+width
      writeFileSync(join(output,id+'.txt'),accessible)
      row.layout=await page.evaluate(()=>{
        const root=document.querySelector('dialog[open]')??document.querySelector('#app')??document.body
        const seen=new Set()
        const issues=[]
        for(const el of [root,...root.querySelectorAll('*')]){
          if(!(el instanceof HTMLElement)||!el.clientWidth||el.scrollWidth<=el.clientWidth+2||el.matches('textarea,input,select'))continue
          const style=getComputedStyle(el)
          if(!['auto','scroll','hidden','clip'].includes(style.overflowX)||(el.closest('thead')?.clientWidth===1||el.matches('thead')))continue
          const name=el.localName+'.'+[...el.classList].join('.')
          if(seen.has(name))continue
          seen.add(name)
          issues.push({name,overflow:el.scrollWidth-el.clientWidth,mode:style.overflowX,text:el.innerText.trim().slice(0,35)})
        }
        return issues
      })
      await page.addScriptTag({path:require.resolve('axe-core/axe.min.js')})
      row.violations=await page.evaluate(async()=>{
        const audit=await axe.run({runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']},resultTypes:['violations']})
        return audit.violations.map(({id,impact,nodes})=>({id,impact,count:nodes.length,examples:nodes.slice(0,4).map(n=>[n.target.join(' '),n.failureSummary])}))
      })
      row.words=await page.locator('body').innerText()
    }catch(error){row.error=error.message.slice(0,300)}
    finally{await page.close()}
    results.push(row)
    console.log(key,width,row.error||row.violations.map(v=>v.id).join(','),row.layout?.map(l=>l.name).join(','))
    writeFileSync(join(output,'results.json'),JSON.stringify(results))
  }
}
try{
  await Promise.all([check(),check()])
  console.log(results.length+' pages reviewed')
  if(!results.length||results.some(r=>r.error||r.violations.length))process.exitCode=1
}finally{await browser.close();await close()}

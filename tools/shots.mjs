import fs from 'node:fs/promises'
import sharp from 'sharp'
import {chromium} from 'playwright'

const root=new URL(process.argv[2]??'http://127.0.0.1:8172/demo/')
if(!['127.0.0.1','localhost','[::1]'].includes(root.hostname)||!root.pathname.endsWith('/demo/'))throw Error('Use a locally served demo.')
const routes=JSON.parse(await fs.readFile('app/routes.json','utf8'))
const browser=await chromium.launch({executablePath:process.env.CHROME})
try{
  for(const file of await fs.readdir('site/screens')){
    const row=routes.find(([key])=>key.replace('/','-')+'.webp'===file)
    if(!row)throw Error(file)
    if(process.argv.length>3&&!process.argv.slice(3).includes(row[0]))continue
    const phone=row[2]==='phone'||file.includes('-phone-')
    const viewport=phone?{width:300,height:620}:{width:1440,height:900}
    const page=await browser.newPage({viewport,deviceScaleFactor:2,serviceWorkers:'block'})
    const failures=[]
    page.on('pageerror',e=>failures.push(e.message))
    page.on('response',r=>{if(r.status()>=400)failures.push(r.url())})
    page.on('requestfailed',r=>failures.push(r.url()))
    try{
      await page.goto(new URL('#/see/'+row[0],root).href)
      await page.locator('#app main, #app .phone, #app h1').first().waitFor({timeout:45000})
      await page.waitForLoadState('networkidle')
      await page.evaluate(()=>document.fonts.ready)
      if(failures.length)throw Error(row[0]+' failed to load '+failures.join(', '))
      if(!await page.evaluate(()=>[...document.querySelectorAll('link[rel=stylesheet]')].every(link=>link.sheet)))throw Error('Missing styles on '+row[0])
      if(await page.getByText(/Couldn’t open the page|You can’t open this page|Check the connection and try again|That page isn’t here/).count())throw Error(row[0])
      const capture=await page.screenshot({scale:'device',animations:'disabled'})
      const {data,info}=await sharp(capture).webp({quality:91,smartSubsample:true}).toBuffer({resolveWithObject:true})
      if(info.width!==viewport.width*2||info.height!==viewport.height*2)throw Error('Expected a double-resolution preview for '+row[0])
      await fs.writeFile('site/screens/'+file,data)
    }finally{await page.close()}
  }
}finally{await browser.close()}

import test from 'node:test'
import {launch,staticServer} from './screens.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import sharp from 'sharp'
import {gzipSync} from 'node:zlib'

test('Published WebP previews are identical to the double-resolution demo captures',async()=>{
  const routes=JSON.parse(fs.readFileSync('app/routes.json','utf8'))
  const files=fs.readdirSync('site/screens').filter(file=>file.endsWith('.webp'))
  assert.ok(files.length)
  for(const file of files){
    const route=routes.find(([key])=>key.replace('/','-')+'.webp'===file)
    assert.ok(route,file)
    const phone=route[2]==='phone'||file.includes('-phone-')
    const bytes=fs.readFileSync('site/screens/'+file)
    assert.ok(bytes.equals(fs.readFileSync('docs/screens/'+file)),file)
    const {width,height,format}=await sharp(bytes).metadata()
    assert.equal(format,'webp',file)
    assert.deepEqual([width,height],phone?[600,1240]:[2880,1800],file)
  }
})

test('Website, catalogue, keyboard navigation, and the six tool previews',{timeout:140000},async t=>{
  const server=await staticServer()
  t.after(()=>server.close())
  const browser=await launch()
  t.after(()=>browser.close())
  const page=await browser.newPage({viewport:{width:1440,height:900},serviceWorkers:'block'})
  const problems=[]
  const resources=new Set()
  page.setDefaultTimeout(8000)
  page.on('pageerror',err=>problems.push(err.message))
  page.on('response',r=>{
    if(!r.url().startsWith(server.base)||r.status()>=400)problems.push(r.status()+' '+r.url())
    resources.add(r.url().slice(server.base.length)||'index.html')
  })
  await page.goto(server.base,{waitUntil:'networkidle'})
  const firstLoad=[...resources].reduce((total,key)=>{
    const bytes=fs.readFileSync('docs/'+key)
    return total+Math.min(gzipSync(bytes).length,bytes.length)
  },0)
  assert.ok(firstLoad<250000,'First homepage load, compressed bytes '+firstLoad)
  const tabs=page.getByRole('tab')
  assert.equal(await tabs.count(),6)
  await tabs.first().focus()
  for(const id of ['parcels','pay','visits','plan','checks','access']){
    const selected=page.locator('[aria-selected=true]')
    assert.equal(await selected.getAttribute('id'),'tab-'+id)
    const panel=page.getByRole('tabpanel')
    await panel.scrollIntoViewIfNeeded()
    await panel.locator('img').first().waitFor()
    await panel.locator('img').first().evaluate(img=>img.decode())
    assert.ok((await panel.getByRole('link').last().getAttribute('href')).includes('/demo/#/see/'+id+'/'))
    await page.keyboard.press('ArrowRight')
  }
  const files=fs.readdirSync('docs',{recursive:true}).map(p=>p.replaceAll('\\','/')).filter(p=>p.endsWith('index.html')&&!p.startsWith('demo/'))
  for(const route of files){
    await page.goto(server.base+route)
    await page.evaluate(()=>document.fonts.ready)
    for(const width of [1920,1200,1024,768,390,320]){
      await page.setViewportSize({width,height:850})
      const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)
      if(overflow>0)problems.push({route,width,overflow})
    }
  }
  await page.goto(server.base+'schema/')
  const filter=page.locator('#filter-actions')
  await filter.fill('parcels.plan_run')
  assert.ok(await page.locator('[data-action]:visible').count()>=1)
  await page.goto(server.base+'demo/#/parcels/orders')
  await page.getByRole('heading',{name:'Orders',exact:true}).first().waitFor()
  await page.setViewportSize({width:1440,height:900})
  const first=page.locator('table tbody tr').first()
  await first.waitFor()
  await first.focus()
  await page.keyboard.press('ArrowDown')
  assert.equal(await page.locator('tbody tr:nth-child(2):focus').count(),1)
  await page.keyboard.press('/')
  assert.equal(await page.locator('input[type=search]:focus').count(),1)
  assert.deepEqual(problems,[])
})

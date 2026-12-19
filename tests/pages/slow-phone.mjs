import assert from 'node:assert/strict'
import {launch,staticServer} from './screens.mjs'

const server=await staticServer()
const browser=await launch()
try{
  const context=await browser.newContext({viewport:{width:320,height:620},hasTouch:true,isMobile:true,deviceScaleFactor:2})
  const page=await context.newPage()
  page.setDefaultTimeout(120000)
  const failures=[]
  page.on('pageerror',e=>failures.push(e.message))
  const cdp=await context.newCDPSession(page)
  await cdp.send('Emulation.setCPUThrottlingRate',{rate:4})
  await cdp.send('Network.enable')
  await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:150,downloadThroughput:200000,uploadThroughput:93750,connectionType:'cellular3g'})
  const button=name=>page.getByRole('button',{name,exact:true})
  const deliver=button('Delivered and paid')
  const start=performance.now()
  await page.goto(server.base+'demo/#/r/example-run')
  await deliver.waitFor()
  console.log('Cold load to first stop in ms',Math.round(performance.now()-start))
  assert.ok((await deliver.boundingBox()).height>=44)
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320)
  await page.waitForFunction(()=>!!navigator.serviceWorker.controller)
  const connection=offline=>cdp.send('Network.emulateNetworkConditions',{offline,latency:0,downloadThroughput:-1,uploadThroughput:-1})
  await connection(true)
  assert.equal(await page.evaluate(()=>navigator.onLine),false)
  await page.reload()
  await deliver.waitFor()
  assert.equal(await page.evaluate(()=>navigator.onLine),false)
  page.setDefaultTimeout(20000)
  await deliver.tap()
  await button('Record delivery').tap()
  await page.getByText(/1 waiting/).waitFor().catch(async error=>{
    console.log(await page.locator('body').innerText(),failures)
    throw error
  })
  assert.equal(await page.evaluate(()=>navigator.onLine),false)
  await connection(false)
  await page.getByText(/0 waiting/).waitFor()
  assert.deepEqual(failures,[])
  console.log('Offline reload, touch delivery, waiting count and reconnect passed')
}finally{await browser.close();server.close()}

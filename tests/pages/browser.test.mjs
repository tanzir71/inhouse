import assert from 'node:assert/strict'
import {test,before,after} from 'node:test'
import {staticServer,launch} from './screens.mjs'
import {orderSums,coverageSums} from './sums.mjs'

let server,browser
before(async()=>{server=await staticServer();browser=await launch()})
after(async()=>{server?.close();await browser?.close()})
const task=(title,run)=>test(title,{timeout:50000},async()=>{
  const context=await browser.newContext({serviceWorkers:title.includes('offline')?'allow':'block',viewport:{width:1440,height:900}})
  const page=await context.newPage()
  page.setDefaultTimeout(7500)
  const failed=[]
  page.on('pageerror',e=>failed.push(e.message))
  const visit=path=>page.goto(server.base+'demo/#/'+path)
  const button=(name,p=page)=>p.getByRole('button',{name,exact:true})
  try{
    await run({context,page,visit,button})
    assert.deepEqual(failed,[])
  }catch(e){
    const body=await page.locator('body').innerText({timeout:1000}).catch(()=>'-')
    e.message+=JSON.stringify({url:page.url(),failed,body:body.slice(-450)})
    throw e
  }finally{await context.close()}
})
task('Desktop import, sum selection and issue rider links',async({page,visit,button})=>{
  await visit('parcels/orders')
  await orderSums(page)
  await visit('see/parcels/import')
  await button('Add 58 orders').click()
  await page.getByText(/325 orders/).first().waitFor()
  await visit('parcels/runs')
  await button('Send 3 runs').click()
  await button('Send 3 runs',page.getByRole('dialog')).click()
  const link=page.getByRole('dialog').getByRole('link',{name:/Open rider page/}).first()
  await link.click()
  await button('Delivered and paid').waitFor()
})
task('Shop worksheet survives interruption in two tabs',async({context,page,visit,button})=>{
  await visit('m/add')
  await button('Place 21 orders').waitFor()
  const other=await context.newPage()
  other.setDefaultTimeout(7500)
  await other.goto(page.url())
  await button('Place 21 orders',other).waitFor()
  await button('Try losing the connection at 14').click()
  await button('Send the remaining 7').click()
  await button('Place orders').click()
  await page.getByText(/7 orders placed/).waitFor()
  await other.reload()
  await button('Place 0 orders',other).waitFor()
  assert.ok(await button('Place 0 orders',other).isDisabled())
})
task('An assistant plans but dispatch needs a person',async({page,visit,button})=>{
  await visit('see/parcels/runs-assistant')
  await button('Preview runs').click()
  await button('Use this plan').click()
  await button('Ask to send').waitFor()
  assert.ok(await page.locator('tr.assistant-change').count()>0)
  await button('Ask to send').click()
  await page.getByText(/Waiting for a person/).waitFor()
  await button('Stop').click()
  await page.waitForURL('**/#/parcels/runs')
  assert.equal(await page.locator('.assistant-strip').count(),0)
})
task('WebMCP filter, execute, abort and fallback',async({page,visit,button})=>{
  await page.addInitScript(()=>{
    const registered=window.registered=new Map()
    window.toolManager={registerTool:async(d,{signal})=>{
      registered.set(d.name,d)
      signal.addEventListener('abort',()=>registered.delete(d.name))
    }}
  })
  await visit('parcels/runs')
  await page.waitForFunction(()=>registered.has('parcels_list_runs'))
  const details=await page.evaluate(async()=>({
    size:registered.size,other:registered.has('access_answer'),
    data:await registered.get('parcels_list_runs').execute({})
  }))
  assert.ok(details.size>0&&details.size<=10&&!details.other)
  assert.ok(details.data.ok)
  assert.equal(details.data.result.runs[0].rider_name,'hidden')
  await button('Take over').click()
  await page.waitForFunction(()=>registered.size===0)
  await visit('parcels/orders')
  await page.waitForFunction(()=>registered.has('parcels_list_orders')&&!registered.has('parcels_list_runs'))
})
task('Coverage table totals match the visit count',async({page,visit})=>{
  await visit('visits/coverage')
  await page.locator('table tbody tr').first().waitFor()
  await coverageSums(page)
})
task('Phone works offline after a reload',async({page,context,visit,button})=>{
  await page.setViewportSize({width:320,height:650})
  await visit('r/example-run')
  await button('Delivered and paid').waitFor()
  await page.waitForFunction(()=>!!navigator.serviceWorker.controller,null,{timeout:20000})
  await context.setOffline(true)
  await page.reload()
  await button('Delivered and paid').click()
  await button('Record delivery').click()
  await page.getByText(/1 waiting/).waitFor()
  await context.setOffline(false)
  await page.getByText(/0 waiting/).waitFor()
})
task('Complete and interrupted examples show the actual batch sizes',async({visit,page,button})=>{
  await visit('see/merchant/confirm-placed')
  await page.getByRole('dialog',{name:'21 orders placed'}).waitFor()
  await button('Fix the other rows').click()
  await visit('see/merchant/error-connection-dropped')
  await button('Send the other 7').click()
  await page.getByText(/7 orders placed/).waitFor()
  await visit('see/plan/confirm-write-off')
  await page.getByRole('dialog',{name:'Write off missing stock?'}).waitFor()
  await page.keyboard.press('Escape')
  await visit('see/checks/error-check-stopped')
  await page.getByRole('dialog').getByText('This check has stopped').waitFor()
  await page.keyboard.press('Escape')
  await visit('see/plan/error-order-not-sent')
  await button('Keep the draft').click()
})
task('First day examples can be opened and closed in each tool',async({page,visit,button})=>{
  for(const name of ['parcels','pay','visits','plan','checks','access']){
    await visit('see/'+name+'/first-day')
    const cta=button(name==='parcels'?'Fill it with made-up data':'Use made-up data')
    await cta.click()
    await button('Back to first day').click()
    await cta.waitFor()
  }
})

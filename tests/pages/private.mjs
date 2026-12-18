import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {launch} from './screens.mjs'

export async function privateBrowser(t,base,starter_password,visit){
  const browser=await launch()
  t.after(()=>browser.close())
  const page=await browser.newPage({viewport:{width:1440,height:900}})
  page.setDefaultTimeout(20000)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('response',r=>{if(r.status()>=400)errors.push(r.status()+' '+r.url().split(base).pop())})
  try{
    await page.goto(base)
    await page.getByText('Use a starter password').click()
    await page.locator('[name=phone]').fill('712555000')
    await page.locator('[name=password]').fill(starter_password)
    await page.locator('[name=replacement]').fill(randomBytes(24).toString('hex'))
    await page.getByRole('button',{name:'Sign in',exact:true}).click()
    await page.waitForURL('**/#/system-check')
    await page.locator('h1').waitFor()
    await page.waitForFunction(()=>!!navigator.serviceWorker.controller)
    for(const route of ['parcels/orders','pay/runs','visits/coverage','plan/reorder','checks/flagged/first','access/people']){
      await page.goto(base+'#/'+route)
      await page.waitForLoadState('networkidle')
      const body=await page.locator('body').innerText()
      assert.ok(body.includes('Example Only'),route+' did not open')
      assert.doesNotMatch(body,/Tandem Couriers|not allowed|That page isn’t here|could not finish|couldn’t open|can’t open|sign in again|undefined|NaN/i)
      assert.deepEqual(errors,[])
    }
    await page.goto(base+'trial/#/parcels/orders')
    await page.getByText('TC-60481',{exact:true}).first().waitFor()
    await page.goto(base+'#/parcels/orders')
    await page.getByText('Example Only').first().waitFor()
    assert.ok(!(await page.locator('body').innerText()).includes('TC-60481'))
    assert.deepEqual(errors,[])
    await visit(browser,base)
  }catch(e){
    e.message+=' '+JSON.stringify({errors,route:page.url().split('#/').at(-1),body:(await page.locator('body').innerText()).slice(-235)})
    throw e
  }
}

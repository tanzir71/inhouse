import assert from 'node:assert/strict'
import fs from 'node:fs'

export async function capture(browser,base,link,review,whileOffline){
  const context=await browser.newContext({viewport:{width:375,height:700},permissions:['geolocation'],geolocation:{latitude:-1.288,longitude:36.78,accuracy:8}})
  const page=await context.newPage()
  const issues=[]
  page.on('pageerror',e=>issues.push(e.message))
  page.on('response',async res=>{
    if(!res.url().includes('/api/')||res.request().method()!=='POST')return
    const answer=await res.json().catch(()=>null)
    if(!answer?.ok)issues.push([res.status(),answer?.say])
  })
  try{
    page.setDefaultTimeout(whileOffline?30000:9500)
    const button=name=>page.getByRole('button',{name,exact:true})
    // Exercise capture, compression and upload using a stream from the example shop, without a device.
    await page.addInitScript(data=>{
      navigator.mediaDevices.getUserMedia=async()=>{
        const source=new Image()
        source.src='data:image/jpeg;base64,'+data
        await source.decode()
        const canvas=document.createElement('canvas')
        canvas.width=source.width;canvas.height=source.height
        const stream=canvas.captureStream(10)
        setTimeout(()=>canvas.getContext('2d').drawImage(source,0,0),40)
        return stream
      }
    },fs.readFileSync('app/demo/photos/photo-01.jpg').toString('base64'))
    await page.goto(base+'#/v/'+link)
    await button('Start Example shop').click()
    if(whileOffline)await context.setOffline(true)
    await button('Next').click()
    await button('Take Display').click()
    await page.waitForFunction(()=>document.querySelector('video')?.videoWidth>0)
    await button('Take photo').click()
    await page.locator('.photo-marks img').waitFor()
    await page.locator('.photo-marks img').click({position:{x:100,y:100}})
    await page.locator('[aria-label="What to mark"]').selectOption('Rival strips')
    await page.locator('.photo-marks img').click({position:{x:48,y:110}})
    await page.locator('#count-strips').fill('15')
    if(whileOffline)await whileOffline()
    await button('Looks right, save visit').click()
    if(whileOffline){
      await page.getByRole('heading',{name:'2 waiting'}).waitFor()
      // First lose the connection before the photo is uploaded. Then lose
      // the save acknowledgement after PostgreSQL committed the visit.
      let uploads=0,committed=false
      const saves=[]
      await page.route('**/api/upload',route=>++uploads===1?route.abort():route.continue())
      await page.route('**/api/act',async route=>{
        const body=route.request().postDataJSON()
        if(body.action!=='visits.save_visit')return route.continue()
        saves.push([body.once,body.input.photos[0].file])
        if(saves.length!==1)return route.continue()
        committed=(await (await route.fetch()).json()).ok
        await route.abort()
      })
      const interrupted=path=>page.waitForEvent('requestfailed',r=>r.url().endsWith('/api/'+path))
      const uploadFailed=interrupted('upload')
      await context.setOffline(false)
      await uploadFailed
      await page.getByRole('heading',{name:'1 waiting'}).waitFor()
      const lost=interrupted('act')
      await button('Send now').click()
      await lost
      assert.ok(committed)
      await button('Send now').click()
      await page.getByRole('heading',{name:'0 waiting'}).waitFor()
      assert.equal(uploads,2)
      assert.ok(saves[0][0]&&saves[0][1])
      assert.deepEqual(saves,[saves[0],saves[0]])
    }
    await page.getByRole('heading',{name:'0 waiting'}).waitFor()
    assert.deepEqual(issues,[])
    const saved=await review()
    assert.deepEqual(saved,[15,2,1,1])
  }catch(error){
    error.message=error.message.replaceAll(link,'[private]')+' '+JSON.stringify([issues,(await page.locator('body').innerText()).slice(-340)])
    throw error
  }finally{await context.close()}
}

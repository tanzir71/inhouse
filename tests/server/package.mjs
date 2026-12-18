import {test} from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {createServer} from 'node:net'
import {createHash,randomBytes} from 'node:crypto'
import {spawn,execFileSync} from 'node:child_process'
import {once} from 'node:events'
import {setTimeout as delay} from 'node:timers/promises'
import assert from 'node:assert/strict'
import {privateVisit} from './field.mjs'
import {testClients} from './clients.mjs'
import {launch} from '../pages/screens.mjs'
const sha=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex')
test('Build and verify the private package, sign in, open all six tools and a separate trial',{timeout:120000},async t=>{
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'inhouse-release-'))
  let cleanup
  t.after(async()=>{await cleanup?.();fs.rmSync(folder,{recursive:true,force:true,maxRetries:5})})
  const version=JSON.parse(fs.readFileSync('site/status.json')).version
  const archive=path.resolve('release','inhouse-'+version+'.zip')
  const build=()=>execFileSync(process.execPath,['tools/build.mjs','--release','--check'])
  build()
  const bytes=sha(archive)
  build()
  assert.equal(sha(archive),bytes)
  assert.equal(fs.readFileSync(archive+'.sha256','utf8').split(' ')[0],bytes)
  const php=args=>execFileSync('php',args,{cwd:folder,encoding:'utf8',windowsHide:true})
  php(['-r','$z=new ZipArchive();if($z->open($argv[1])!==true||!$z->extractTo("."))exit(1);',archive])
  for(const line of fs.readFileSync(path.join(folder,'SHA256SUMS'),'utf8').trim().split('\n')){
    const [expected,name]=line.split('  ')
    assert.equal(sha(path.join(folder,name)),expected,name)
  }
  const {starter_password}=JSON.parse(php(['server/inhouse','install','--company=Example Only','--owner=Test Owner','--phone=+254712555000','--country=Kenya','--currency=KES','--zone=Africa/Nairobi','--place=Kilimani','--tools=parcels,access,pay,visits,checks,plan','--json']))
  const listener=createServer()
  listener.listen(0,'127.0.0.1')
  await once(listener,'listening')
  const addr='127.0.0.1:'+listener.address().port
  listener.close()
  await once(listener,'close')
  const base='http://'+addr+'/'
  const proc=spawn('php',['-S',addr,'-t','server/public','server/public/index.php'],{cwd:folder,windowsHide:true,stdio:'ignore'})
  const exit=once(proc,'exit')
  cleanup=async()=>{proc.kill();await exit}
  for(let n=0;n<40;n++){
    try{if((await fetch(base)).ok)break}catch{}
    await delay(100)
  }
  for(const file of ['data/','data/secrets.php','lib/db.php','server/data/secrets.php','contracts/schema.sql','examples/config.json']){
    const res=await fetch(base+file)
    assert.equal(res.status,404,file)
  }
  if(process.env.CHECK_CLIENTS==='1')await testClients(base,folder,php)
  const browser=await launch()
  t.after(()=>browser.close())
  const page=await browser.newPage({viewport:{width:1440,height:900}})
  page.setDefaultTimeout(9000)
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
    await privateVisit(browser,base,php)
  }catch(e){
    e.message+=' '+JSON.stringify({errors,route:page.url().split('#/').at(-1),body:(await page.locator('body').innerText()).slice(-235)})
    throw e
  }
})

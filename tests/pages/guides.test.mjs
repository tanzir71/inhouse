import test from 'node:test'
import assert from 'node:assert/strict'
import {readdirSync} from 'node:fs'
import {launch,staticServer} from './screens.mjs'

test('Guide destinations open, including examples, section links and the public catalogue',{timeout:240000},async t=>{
  const server=await staticServer()
  t.after(()=>server.close())
  const browser=await launch()
  t.after(()=>browser.close())
  const page=await browser.newPage({serviceWorkers:'block'})
  const files=readdirSync('docs/guide',{recursive:true}).map(s=>s.replaceAll('\\','/')).filter(s=>s.endsWith('index.html'))
  const links=new Set()
  let count=0
  for(const file of files){
    await page.goto(server.base+'guide/'+file.slice(0,-10))
    const destinations=await page.locator('a[href]').evaluateAll(list=>list.map(a=>a.href))
    assert.ok(destinations.length,file)
    count+=destinations.length
    for(const href of destinations)links.add(href)
  }
  const local=[...links].filter(s=>s.startsWith(server.base))
  const examples=local.filter(s=>s.startsWith(server.base+'demo/'))
  assert.ok(examples.length>=40)
  t.diagnostic(`${files.length} guides, ${count} links, ${local.length} local destinations including ${examples.length} demos. Check ${links.size-local.length} external destinations separately.`)
  for(const href of local){
    if(examples.includes(href))continue
    const url=new URL(href)
    const response=await page.goto(href)
    if(response)assert.equal(response.status(),200,href)
    if(url.hash)assert.ok(await page.evaluate(hash=>!!document.getElementById(hash),decodeURIComponent(url.hash.slice(1))),href)
  }
  for(const href of examples){
    // Each example starts with its own role and a fresh browser database.
    const example=await browser.newPage({serviceWorkers:'block',viewport:{width:390,height:844}})
    try{
      const response=await example.goto(href)
      assert.equal(response.status(),200,href)
      await example.locator('#app>*').first().waitFor()
      assert.equal(example.url(),href)
      const text=await example.locator('body').innerText()
      assert.doesNotMatch(text,/Couldn’t open the page|That page isn’t here|You can’t open this page|still being built|undefined|NaN|Invalid Date/,href)
      assert.ok(text.trim().length>15,href)
    }finally{await example.close()}
  }
})

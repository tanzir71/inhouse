import assert from 'node:assert/strict'
import {launch} from '../pages/screens.mjs'
import {digest} from '../../out/enterprise/core.js'
import {passkey} from '../../out/enterprise/passkeys.js'
import {sessionFor} from '../../out/enterprise/sessions.js'

// A reserved HTTPS origin isolates WebAuthn from the developer's real credentials.
// Only transport is substituted. Chrome and the enterprise verifier exchange the actual responses.
export async function authenticator(store,owner){
  const browser=await launch()
  const origin='https://office.example'
  const tx=f=>store.transaction(f)
  const enabled=process.env.INHOUSE_PASSKEYS
  const url=await tx(db=>db.setting('public_url',''))
  try{
    process.env.INHOUSE_PASSKEYS='1'
    await tx(db=>db.set('public_url',origin))
    const auth={session:digest((await tx(db=>sessionFor(db,owner,false))).session)}
    const call=(step,data={})=>tx(db=>passkey(db,['login','verify'].includes(step)?{}:auth,data,step,'virtual',origin))
    const page=await browser.newPage({serviceWorkers:'block'})
    await page.route('**/*',route=>{
      const url=new URL(route.request().url())
      if(url.origin!==origin)return route.abort()
      if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<main><div id="notice" role="status"></div></main>'})
      if(!/^\/(tools\/access|vendor|ui)\/[\w-]+\.m?js$/.test(url.pathname))return route.fulfill({status:404})
      return route.fulfill({path:'app'+url.pathname,contentType:'text/javascript'})
    })
    const cdp=await page.context().newCDPSession(page)
    await cdp.send('WebAuthn.enable')
    await cdp.send('WebAuthn.addVirtualAuthenticator',{options:{
      protocol:'ctap2',transport:'usb',hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true
    }})
    const steps=[]
    let session
    await page.exposeFunction('runPasskey',async(step,data)=>{
      const result=await call(step,data)
      steps.push([step,result.ok])
      if(step==='verify')session=result.session
      return {ok:result.ok,options:result.options,say:result.say}
    })
    await page.goto(origin)
    const use=create=>page.evaluate(async create=>{
      const {usePasskey}=await import('/tools/access/passkeys.js')
      await usePasskey({passkey:window.runPasskey},create)
    },create)
    await use(true)
    assert.equal(await page.locator('#notice').textContent(),'Passkey added.')
    const {keys}=await call('list')
    assert.equal(keys.length,1)
    await use(false)
    await page.waitForURL('**/#/parcels/orders',{timeout:12000})
    assert.ok(session)
    assert.deepEqual(steps,[['register',true],['save',true],['login',true],['verify',true]])
    assert.ok((await call('remove',{id:keys[0].id})).ok)
    assert.deepEqual((await call('list')).keys,[])
  }finally{
    await browser.close()
    await tx(db=>db.set('public_url',url))
    if(enabled===undefined)delete process.env.INHOUSE_PASSKEYS
    else process.env.INHOUSE_PASSKEYS=enabled
  }
}

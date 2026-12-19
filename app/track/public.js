import {render,html} from '../ui/view.js'
import {trackingPage} from './pages.js'

import {readAsset as get} from '../core/assets.js'
const target=document.getElementById('app')
function resolve(){
  const [path,search]=location.hash.slice(1).split('?')
  const query=new URLSearchParams(search)
  let key='track/find',params={}
  if(path.startsWith('/see/')){
    key=path.slice(5)
    if(key.endsWith('number-only'))params.number='TC-60481'
    if(/(one|delivered|pick-time|phone-track)$/.test(key))params.code=key.endsWith('delivered')?'sample-delivered-link-for-demo':'sample-tracking-link-for-demo'
  }else{
    const item=decodeURIComponent(path.split('/')[2]??'')
    if(item.length>=22){
      params.code=item
      key=path.endsWith('/time')?'track/pick-time':'track/one'
    }else if(item){params.number=item;key='track/number-only'}
    else if(query.has('n'))key='track/many'
  }
  return {key,query,params}
}
let revision=0
async function start(){
  const config=await get('config.json')
  const client=config.demo?await (await import('./demo.js')).trackingDemo():await (await import('../core/store-server.js')).serverClient(config,{},true)
  async function refresh(){
    const id=++revision
    for(const modal of document.querySelectorAll('dialog[open]'))modal.close()
    const route=resolve()
    const actor={id:'visitor-tandem',link:route.params.code}
    const ctx={route,actor,firm:client.firm??client.firms[0],demo:config.demo,refresh,readFile:client.readFile,now:client.now??new Date().toISOString(),
      act:(name,input={},opts={})=>client.act(name,input,actor,opts)}
    const slug=route.query.get('shop')
    if(slug)ctx.shop=await client.branding?.(slug)
    const view=await trackingPage(ctx)
    if(id!==revision)return
    render(view,target)
    document.title='Track a parcel | '+(ctx.shop?.name??ctx.firm.courier?.name??ctx.firm.name)
    window.scrollTo(0,0)
  }
  window.addEventListener('hashchange',()=>refresh().catch(error))
  await refresh()
}
function error(){
  render(html`<main class="track-site"><h1>Can’t load tracking</h1><p>Check your connection and try again.</p>
    <button class="bt" @click=${()=>location.reload()}>Try again</button></main>`,target)
}
start().catch(error)

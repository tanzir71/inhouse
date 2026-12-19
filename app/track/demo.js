import {readAsset} from '../core/assets.js'
import {DemoStore} from '../core/store-demo.js'
import {createActions} from '../core/act.js'
import {trackingActions} from './actions.js'
export async function trackingDemo(){
  const data=await readAsset('data/tracking.json')
  const {contracts,firm,now}=data
  const projection=new DemoStore(data)
  let regular
  async function full(){
    if(!regular){
      const seed=await readAsset('data/seed.json')
      const parts=await Promise.all(seed.chunks.map(([name])=>readAsset('data/'+name+'.json')))
      seed.chunks.forEach(([,table],i)=>(seed.tables[table]??=[]).push(...parts[i]))
      regular=new DemoStore(seed)
    }
    return regular
  }
  const handlers=trackingActions
  const read=change=>projection.transaction(change,{readOnly:true})
  const view=createActions({store:{transaction:read},contracts,handlers})
  const page=async input=>(await view('parcels.public_page',input,{id:'visitor-tandem'})).result
  return {firm:{...firm,courier:(await page({}))?.courier},now,
    branding:async slug=>(await page({shop:slug}))?.shop,
    async act(name,input,actor,options){
      if(!input.shop&&contracts.actions.find(a=>a.name===name)?.kind==='read')return view(name,input,actor,options)
      return createActions({store:await full(),contracts,handlers})(name,input,actor,options)
    }}
}

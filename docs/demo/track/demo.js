import {readAsset} from '../core/assets.js'
import {DemoStore} from '../core/store-demo.js'
import {createActions} from '../core/act.js'
import {trackingActions,branding} from './actions.js'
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
  return {firm:{...firm,courier:await read(s=>s.tables.courier_page?.find(p=>p.id===firm.id&&!p.closed))},now,
    branding:slug=>read(state=>branding(state.tables.shop_page.find(p=>p.address===slug&&!p.closed))),
    async act(name,input,actor,options){
      if(contracts.actions.find(a=>a.name===name)?.kind==='read')return view(name,input,actor,options)
      return createActions({store:await full(),contracts,handlers})(name,input,actor,options)
    }}
}

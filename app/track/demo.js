import {DemoStore} from '../core/store-demo.js'
import {createActions} from '../core/act.js'
import {trackingActions,branding} from './actions.js'
export async function trackingDemo(){
  const data=await (await fetch('data/tracking.json')).json()
  const {contracts,firm,now}=data
  const projection=new DemoStore(data)
  let regular
  async function full(){
    if(!regular)regular=new DemoStore(await (await fetch('data/seed.json')).json())
    return regular
  }
  const handlers=trackingActions
  const read=change=>projection.transaction(change,{readOnly:true})
  const view=createActions({store:{transaction:read},contracts,handlers})
  return {firm,now,
    branding:slug=>read(state=>branding(state.tables.shop_page.find(p=>p.address===slug&&!p.closed))),
    async act(name,input,actor,options){
      if(contracts.actions.find(a=>a.name===name)?.kind==='read')return view(name,input,actor,options)
      return createActions({store:await full(),contracts,handlers})(name,input,actor,options)
    }}
}

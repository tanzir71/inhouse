import fs from 'node:fs'
import {seed} from '../../app/demo/seed.mjs'
import {createActions} from '../../app/core/act.js'
import {accessActions} from '../../app/tools/access/actions.js'
import {parcelActions} from '../../app/tools/parcels/actions.js'
import {dispatchActions} from '../../app/tools/parcels/dispatch.js'
import {trackingActions} from '../../app/track/actions.js'
import {merchantActions} from '../../app/merchant/actions.js'
import {payActions} from '../../app/tools/pay/actions.js'
import {matchingActions} from '../../app/tools/pay/matching.js'
import {visitActions} from '../../app/tools/visits/actions.js'
import {buyActions} from '../../app/tools/plan/buy.js'
import {stockActions} from '../../app/tools/plan/stock.js'
import {shopActions} from '../../app/tools/plan/shops.js'
import {checksActions} from '../../app/tools/checks/actions.js'
const get=name=>JSON.parse(fs.readFileSync('contracts/'+name+'.json'))
const contracts={actions:get('actions').actions,card:get('rules'),roles:get('roles')}
const data=seed()
export function demo(){
  const state=structuredClone(data)
  state.receipts={}
  const files=new Map([['sample',state.sample],...Object.entries(state.paySample)])
  const handlers={...accessActions,...parcelActions(files),...dispatchActions,...trackingActions,...merchantActions,...matchingActions(files),...payActions,...visitActions,...buyActions,...stockActions,...shopActions,...checksActions(files)}
  const run=createActions({contracts,handlers,store:{transaction:fn=>fn(state)}})
  const act=(who,name,input={},opts={})=>run(name,input,typeof who==='string'?{id:who}:who,opts)
  return {state,act,files,contracts,handlers}
}

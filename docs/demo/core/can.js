import {active,demoTime} from './clock.js'

const yes={ok:true}
const no=(reason,code='not_allowed')=>({ok:false,reason,code})
const outside=()=>no('That record could not be found.','not_found')
const differentPeople={
  'pay.approve_run':'made_by','pay.release_line':'held_by','pay.change_account':'entered_by',
  'access.answer':'asked_by','checks.decide':'flagged_person'
}
const keyProhibitions=new Set(['pay.ask_new_account','pay.change_account','parcels.make_shop_key','parcels.answer_shop_request','parcels.stop_shop_key','parcels.invite_merchant','parcels.set_shop_person','parcels.remove_shop_person'])

function covers(grant,role,who,row,place){
  if(role.where==='all')return true
  if(role.where==='own')return !place||grant.places?.includes(place)
  if(role.where==='own_run')return !row||row.rider===who.id||row.rider_id===who.id
  if(role.where==='own_route')return !row||row.assigned_to===who.id||row.person_id===who.id
  if(role.where==='own_records'){
    if(who.merchant)return !row||row.merchant===who.merchant||row.merchant_id===who.merchant
    return !row||row.person_id===who.id||row.owner===who.id
  }
  return false
}

// Page-level queries may omit a record. Every row must be checked again before returning it.
export function can(policy,who,action,{place,record,at=demoTime,amount=0,via='page'}={}){
  if(!action)return no('There is no rule for that action.')
  const name=action.name
  if(action.places==='anyone'&&policy.links.anyone.includes(name))return yes
  if(!active(who,at))return no('Your access has ended. Ask the owner to review it.')
  if(record&&record.company&&record.company!==who.company)return outside()
  if(who.link){
    const link=who.link
    return active(link,at)&&policy.links[link.kind]?.includes(name)&&
      (!record||[record.id,record.run,record.route,record.count].filter(Boolean).includes(link.record)) ? yes : outside()
  }
  const assistant=!!who.assistant||['browser_tool','mcp'].includes(via)
  if(assistant&&(policy.assistants.never.includes(name)||['parcels.answer_shop_request','access.undo','access.resolve_conflict','access.set_map'].includes(name)))return no('A person must start this action.')
  if(who.assistant){
    const key=who.assistant
    if(!active(key,at)||key.acts_for!==who.id||!key.can.includes(name))return no('This assistant cannot use that action.')
    if(key.used>=key.daily_limit)return no('The assistant has reached its daily limit.','over_limit')
  }
  if(who.merchant){
    if(record&&(record.merchant??record.merchant_id)!==who.merchant)return outside()
    if(assistant&&(!policy.shop_keys.may_have.includes(action.needs)||action.kind!=='read'&&name!=='parcels.add_order'))return no('The owner must do this in person.')
    if(who.shop_can&&!who.shop_can.includes(action.needs))return no('The courier has not enabled this for your shop.')
    if(who.shop_rules?.[action.needs]===false||who.shop_rules?.[name]===false)return no('The courier has turned this off for your shop.')
    if(who.person_can&&!who.person_can.includes(action.needs))return no('Ask your shop owner for access.')
    if((who.key||assistant)&&keyProhibitions.has(name))return no('The shop owner must do this in person.')
  }
  if(who.key){
    const key=who.key
    if(!active(key,at)||!who.merchant||key.merchant!==who.merchant||!policy.shop_keys.may_have.includes(action.needs)||!key.can.includes(action.needs)||['parcels.make_links','parcels.mark_paid'].includes(name))return no('This shop key does not allow that action.')
  }
  const check=differentPeople[name]
  if(check&&record?.[check]===who.id)return no('Someone else must make this decision.')
  const location=(typeof record?.place==='string'?record.place:null)??record?.hub??(typeof place==='string'?place:null)
  let held=false, scope=false, allowed=false
  for(const grant of who.grants??[]){
    if(!active(grant,at))continue
    const role=policy.roles.find(r=>r.id===grant.role)
    if(!role?.can.includes(action.needs))continue
    held=true
    if(!covers(grant,role,who,record,location))continue
    scope=true
    const limit=grant.limits?.approve_money??role.limits?.approve_money
    if(limit!=null&&amount>limit&&action.asks_a_person)continue
    allowed=true
  }
  if(!held)return no('Your role does not allow this action.')
  if(!scope)return outside()
  if(!allowed)return {...yes,waiting:'The amount is above your approval limit.'}
  if(assistant&&(action.asks_a_person||who.merchant&&name==='parcels.add_order'))return {...yes,waiting:'A person must confirm this action.'}
  return yes
}

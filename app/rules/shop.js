// The courier controls which notices are sent. The shop chooses which carry its name.
const labels=new Map([['made','made'],['picked_up','pickup'],['on_the_way','today'],['failed','missed'],['delivered','delivered']])
export function customerNotice(step,rule,page,choices){
  if(!rule||!(rule.is_on??rule.on))return null
  const field=labels.get(step)
  const enabled=field&&choices?.[field]
  if(field&&enabled===false&&step!=='on_the_way')return null
  return (enabled&&page?.name?page.name+' · ':'')+rule.text
}
export function shopFields(settings){
  const s=settings??{}
  return {amount:s.amount??s.to_pay??true,contents:s.contents??s.inside??false,phone:s.phone??false,
    rating:s.rating??s.ask_how??true,returns:s.returns??s.send_back??true}
}
export function returnWindow(delivered,days,now,request){
  const end=Date.parse(delivered)+(days??7)*86400000
  if(!Number.isFinite(end))return null
  const state=request?.received_at?'received':request?.answer==='yes'?'accepted':request?.answer==='no'?'declined':
    request?.state??(request?'open':Date.parse(now)>end?'expired':'available')
  return {until:new Date(end).toISOString(),state}
}

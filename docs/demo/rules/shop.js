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

// Noon is the cut-off for an afternoon attempt. Evening decisions feed tomorrow's plan.
export function answerDeadline(at,zone='Africa/Nairobi'){
  const formatter=new Intl.DateTimeFormat('en-GB',{timeZone:zone,hourCycle:'h23',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'})
  function local(value){
    const p=Object.fromEntries(formatter.formatToParts(value).map(part=>[part.type,Number(part.value)]))
    return Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute,p.second)
  }
  const current=local(new Date(at)),hour=new Date(current).getUTCHours()
  const target=new Date(current).setUTCHours(hour<12?12:hour<20?20:36,0,0,0)
  let utc=target
  for(let i=0;i<2;i++)utc+=target-local(new Date(utc))
  return new Date(utc).toISOString()
}

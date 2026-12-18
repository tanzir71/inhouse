export function suggest(orders,prices,credit){
  const recent=orders.slice(-8)
  if(!recent.length)return []
  const stats=new Map()
  for(const {items} of recent)for(const {item,qty,refused} of items){
    const row=stats.get(item)??{item,total:0,refusals:0}
    if(refused)row.refusals++
    else row.total+=qty
    stats.set(item,row)
  }
  const suggestion=[]
  for(const {item,total,refusals} of stats.values()){
    if(refusals>=2||!(prices[item]>0))continue
    const usual=total/recent.length
    const qty=Math.min(Math.round(usual),Math.floor(usual*1.3),Math.floor(credit/prices[item]))
    if(!qty)continue
    credit-=qty*prices[item]
    suggestion.push({item,qty,usual,reason:`${total} in the last ${recent.length} orders`})
  }
  return suggestion
}
// Split scarce units proportionally. Cap each share at the quantity requested.
export function shareStock(requests,available){
  const lines=requests.map(row=>({...row,allocated:0})).sort((a,b)=>String(a.shop).localeCompare(String(b.shop)))
  let open=lines.filter(row=>row.qty>0)
  while(available>0&&open.length){
    const weight=open.reduce((n,row)=>n+row.usual,0), stock=available
    for(const row of open){
      const exact=stock*(weight?row.usual/weight:1/open.length)
      const units=Math.min(row.qty-row.allocated,Math.floor(exact))
      row.allocated+=units
      row.remainder=exact-Math.floor(exact)
      available-=units
    }
    open=open.filter(row=>row.allocated<row.qty).sort((a,b)=>b.remainder-a.remainder)
    for(const row of open){
      if(available<=0)break
      row.allocated++;available--
    }
    open=open.filter(row=>row.allocated<row.qty)
  }
  return lines.map(({remainder,...row})=>row)
}

export function howMuchToBuy({a_day,days_to_arrive,days_until_next_look,spare,in_stock,coming,round_to=1}){
  if(!Number.isInteger(round_to)||round_to<1)throw new RangeError('Enter the pack size.')
  const need=a_day*(days_to_arrive+days_until_next_look)
  return {need,buy:Math.max(0,Math.ceil((need+spare-in_stock-coming)/round_to)*round_to)}
}
export const daysLeft=({in_stock,a_day})=>({days:a_day>0?Math.round(in_stock/a_day):null})
export const dailySales=(days,factor=1)=>{
  const available=days.slice(-28).filter(d=>d.in_stock)
  return available.length?available.reduce((n,d)=>n+d.sold,0)/available.length*factor:0
}
export const bufferStock=({a_day,usual_delay,late,orders,spare_days})=>Math.ceil(a_day*(spare_days??(orders?usual_delay*1.65*Math.sqrt(late/orders):0)))
export const pickRule=(rules,item)=>rules.filter(rule=>Object.entries(rule.match).every(([k,v])=>item[k]===v)).at(-1)
export function insideBudget(lines,budget,minimum={}){
  const loss=line=>line.days_out*line.a_day*line.margin
  const ranked=[...lines].sort((a,b)=>loss(b)-loss(a))
  const accepted=[],left=[],groups=new Map()
  let remaining=budget
  for(const line of ranked){
    const id=line.supplier
    const group=groups.get(id)??{lines:[],total:0,started:false}
    groups.set(id,group)
    group.lines.push(line)
    group.total+=line.cost
    if(group.started||group.total>=(minimum[id]??0)){
      if(group.total<=remaining){
        accepted.push(...group.lines)
        remaining-=group.total
        group.lines=[];group.total=0;group.started=true
      }else{
        group.lines.pop();group.total-=line.cost
        left.push({...line,reason:'Over budget'})
      }
    }
  }
  for(const g of groups.values())for(const line of g.lines)left.push({...line,reason:'Below the supplier minimum'})
  return {accepted,remaining,left}
}

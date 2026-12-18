import {cents,sum} from '../core/money.js'
import {after,day} from '../core/clock.js'
const rec=(id,values)=>({company:'rosa',version:1,id,...values})
const clean=x=>Number(String(x).replace(/[^\d.-]/g,''))||0
const slug=s=>s.toLowerCase().replaceAll(' ','-')
const units=[100,72,24,72,12,24,48,24,48,24,16,48,48,24,48,12,20]
const code=['SD-155','DP-070','CF-010','IN-060','CO-001','SH-012','TN-180','SS-350','PM-033','VN-350','BI-010','DB-010','CB-150','FS-028','JP-025','ST-250','SG-001']
export function planData({tables,read,now}){
  const t=read('plan')
  const places=['cebu','talisay','lapu-lapu','van-south','van-north']
  tables.place.push(...['Talisay depot','Lapu-Lapu depot','Van 1, south','Van 2, north'].map((name,i)=>rec(places[i+1],{name,kind:i<2?'depot':'van'})))
  const suppliers=tables.supplier=t.suppliers[0].map(([[name,products],items,days,,smallest,change,since,coming,orders],i)=>rec(slug(name),{name,products,items:+items,days:parseInt(days)||7,
    smallest_order:clean(smallest)*100,change,since,coming:clean(coming)*100,orders:clean(orders),email:'orders'+(i+1)+'@supplier.example',late:[4,3,2,1][i%4],previous:12}))
  const stock=tables.stock=[]
  const items=tables.item=t.reorder[0].map(([selected,name,supplier,have,coming,daily,,arrive,,buy,cost,why],i)=>{
    const ref=t.stock[0].find(r=>r[0]===name)
    const each=clean(buy)?Math.round(cents(cost)/clean(buy)):(340+i*24)*100
    for(const [n,place] of places.entries())stock.push(rec(place+'-'+code[i],{place,item:code[i],cases:n?clean(ref?.[n+1]?.[0]??12+i):+have,loose:0}))
    const sales=Array.from({length:12},(_,n)=>({week:after(now,(n-11)*7*day).slice(0,10),cases:Math.max(0,Number(daily)*7+(n<8?(n%4-2)*6:[-5,-2,3,4][n-8])),days_out:0}))
    return rec(code[i],{code:code[i],name,kind:i%2?'Household':'Food',supplier:slug(supplier),cost:each,price:[2150,850,6800,950,9500,7200][i]??Math.ceil(each*1.2/units[i]),
      per_case:units[i],per_pallet:24,coming:+coming,days:parseInt(arrive),look:i===2?6:7,spare:[40,102,8,10][i],preferred:selected,why,sales})
  })
  tables.buy_rule=t.rules[0].map(([name,keep,how,source,total,state],i)=>rec('buy-rule-'+i,{name,match:i?{kind:name}:{},keep_days:parseInt(keep)||14,round:'case',how,source,state,total}))
  tables.buy_order=[];tables.buy_line=[]
  for(const [n,idx] of [[2218,[0,3]],[2219,[1]],[2220,[2]],[2217,[0,3]]]){
    const id='PO-'+n,lines=idx.map(i=>{
      const item=items[i],qty=Number(t.reorder[0][i][9])
      return rec(id+'-'+item.id,{order:id,item:item.id,name:item.name,cases:qty,suggested:qty,per_case:item.per_case,cost:item.cost})
    })
    tables.buy_line.push(...lines)
    const first=items[idx[0]]
    tables.buy_order.push(rec(id,{supplier:first.supplier,place:'cebu',made_by:'ramil',day:'2026-12-18',due:after(now,first.days*day).slice(0,10),batch:n===2217?'earlier':'week-51',
      budget:110000000,total:sum(lines,l=>l.cases*l.cost),preview:n===2217,state:n===2217?'sent':'draft'}))
  }
  const shops=tables.shop,lines=[0,3,2,1,5].map((n,i)=>({item:code[n],name:items[n].name,qty:[24,40,12,24,6][i],price:items[n].price,usual:[24,40,12,24,6][i],reason:'Usual order over eight deliveries'}))
  const requests=tables.shop_order=[]
  for(const [n,[,[name,area],,suggestion,,total,[status,channel]]] of t['shop-orders'][0].entries()){
    const shop=shops.find(s=>s.name===name)??shops[100+n]
    const state=status==='Accepted'?'accepted':status==='Changed'?'changed':status.startsWith('No answer')?'sent':'draft'
    const ordered=n===0?lines:[{...lines[0],price:clean(total)*100||clean(suggestion)*100,qty:1,usual:1,reason:'Last order, one mixed case'}]
    requests.push(rec('SO-'+(512+n),{shop:shop.id,name:shop.name,area:shop.area,state,day:'2026-12-21',channel,lines:ordered,discount:n?0:6800,total:sum(ordered,r=>r.qty*r.price)-(n?0:6800),suggested:clean(suggestion)*100}))
  }
  tables.order_history=shops.slice(0,142).map(s=>rec('hist-'+s.id,{shop:s.id,orders:Array.from({length:8},(_,i)=>({items:lines.map(r=>({item:r.item,qty:r.qty+(i%2?1:-1)}))}))}))
  requests.push(rec('SO-example',{...requests[0],id:'SO-example',state:'sent',day:'2026-12-22'}))
  const shelves=Array.from({length:48},(_,i)=>'ABCDEF'[Math.floor(i/8)]+(1+i%8))
  tables.stock_count=[rec('count-open',{code:'C-709',name:'Full count, Mandaue',state:'counting',place:'cebu',shelves,who:['nestor'],at:now}),
    rec('count-gaps',{code:'C-708',name:'Fast sellers',state:'gaps',place:'talisay',shelves:['A1','C2','D1'],who:['nestor'],at:after(now,-day)})]
  tables.count_line=shelves.map((shelf,i)=>{
    const n=shelf==='C3'?1:i%items.length,books=stock.find(e=>e.place==='cebu'&&e.item===items[n].id).cases
    return rec('cl-'+i,{count:'count-open',shelf,item:items[n].id,name:items[n].name,per_case:items[n].per_case,books,first:i<18||i>=26&&i<39?books:null,gap:0})
  })
  for(const [i,n] of [0,5,4].entries()){
    const [,a,b,,why]=t.stock[2][i]
    tables.count_line.push(rec('gap-'+i,{count:'count-gaps',shelf:['A1','C2','D1'][i],item:code[n],name:items[n].name,per_case:items[n].per_case,books:+a,first:+b,second:+b,by:'other',second_by:'nestor',gap:b-a,note:why}))
  }
  tables.person.push(rec('shop-guest',{active:true,guest:true,name:'Shop',grants:[]}))
  for(const [id,kind,record,person_id] of [['example-count','count','count-open','nestor'],['example-order','shop','SO-example','shop-guest'],['example-coming','shop','SO-512','shop-guest']])
    tables.links.push(rec(id,{kind,record,person_id,until:after(now,7*day)}))
}

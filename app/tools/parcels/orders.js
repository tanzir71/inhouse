import {html,nothing,button,iconButton,badge,jump,download,csv} from '../../ui/view.js'
import {grid} from '../../ui/table.js'
import {shell,denied} from '../../ui/shell.js'
import {firstDay} from '../shared/empty.js'
import {go,filters} from '../../router.js'
import {money,number,sum} from '../../core/money.js'
import {stages,statusOf} from './fields.js'
import {pickSheet} from './import.js'
import {newOrder,printSelection,changeStatus} from './edit.js'
const preview=(a,b)=>html`${a}<small>${b}</small>`
const statusBadge=p=>badge(statusOf(p),({on_run:'mv',failed:'no',returning:'ho',delivered:'ok'})[p.status])
const columns=[
  {key:'id',label:'Parcel',render:r=>preview(jump('/parcels/orders/'+r.id,html`<b>${r.id}</b>`),r.their_number)},
  {key:'age',label:'Age',priority:3,render:r=>r.age??'Now'},
  {key:'merchant_name',label:'From',priority:2,render:r=>preview(r.merchant_name,r.store)},
  {key:'recipient',label:'To',render:r=>preview(r.recipient,r.phone)},
  {key:'address',label:'Address',priority:3,render:r=>preview(r.address,r.detail??r.area)},
  {key:'hubs',label:'Hubs',priority:4,render:r=>html`<span class="hub-chain" title=${r.hubs?.join(' to ')}>${r.hubs?.map(v=>html`<span>${v}</span>`)}</span>`},
  {key:'cash',label:'Collect',numeric:true,render:r=>preview(money(r.cash),r.cash?'COD':'Prepaid')},
  {key:'price',label:'Charge',priority:4,numeric:true,render:r=>money(r.service_fee??r.price)},
  {key:'status',label:'Status',render:r=>preview(statusBadge(r),r.return_due?'Shop approved a return':r.info)},
  {key:'run',label:'Run and rider',priority:2,render:r=>r.run?preview(r.run,r.rider_name):html`<span class="mu">Not assigned</span>`},
  {key:'details',label:'',sort:false,priority:3,render:r=>iconButton('right','Open '+r.id,()=>go('/parcels/orders/'+r.id))}
]
const summary=[['To pick up','new'],['Picked up','picked_up'],['At sorting','at_hub',true],['On the road','between_hubs'],['At last hub','at_hub',false],['Out','on_run'],['Couldn’t deliver','failed'],['Returning','returning']]
export async function orders(ctx){
  const q=ctx.route.query
  const input=Object.fromEntries(['text','status','merchant','hub'].flatMap(k=>q.get(k)?[[k,q.get(k)]]:[]))
  const reply=await ctx.act('parcels.list_orders',input)
  if(!reply.ok)return denied(ctx,'parcels.list_orders',reply.say)
  const example=ctx.route.key.endsWith('first-day')
  if(example||(!reply.result.total&&!Object.keys(input).length))return shell(ctx,{title:'Orders',hint:ctx.firm.name+', first day',selected:'/parcels/orders',
    body:firstDay(ctx,{title:'No orders yet',description:'Add one to see how it moves from a shop to a door. You can throw it away afterwards.',
      options:[['Bring in a file','Any spreadsheet with a name, a phone number and an address.','Choose a file',()=>pickSheet(ctx)],
        ['Type one in','Takes about a minute. Good for a first try.','New order',()=>newOrder(ctx)],
        ['Let shops send them','Give a shop its own page.','Merchant pages',()=>go('/parcels/merchants/pages')]],fill:()=>ctx.tryData('/parcels/orders')})})
  const {rows,total,cash}=reply.result
  const selected=new Set(q.has('picked')?q.get('picked').split(','):!Object.keys(input).length?rows.filter(r=>r.preferred).map(r=>r.id):[])
  const items=rows.filter(r=>selected.has(r.id))
  const selection=(ids,checked)=>{
    ids.forEach(id=>checked?selected.add(id):selected.delete(id))
    filters({picked:[...selected].filter(id=>id&&id!=='none').join(',')||'none'})
  }
  const day=q.get('placed'),age=q.get('age'),source=q.get('source'),destination=q.get('destination')
  const due=rows.filter(p=>p.return_due||p.status==='returning')
  const display=rows.filter(p=>(!q.has('returns')||due.includes(p))&&(!q.has('sort_hub')||Boolean(p.sorting)===(q.get('sort_hub')==='yes'))&&
    (!day||p.created_at?.slice(0,10)===day)&&(!age||Date.parse(ctx.now)-Date.parse(p.created_at)>=Number(age)*3600000)&&
    (!source||p.hubs?.[0]===source)&&(!destination||p.hubs?.at(-1)===destination))
  const filter=(key,label,values)=>html`<label class="f">${label}<select aria-label=${label} @change=${e=>filters({[key]:e.target.value,page:null,picked:'none'})}>
    <option value="">All</option>${values.map(([value,name])=>html`<option value=${value} ?selected=${q.get(key)===value}>${name}</option>`)}</select></label>`
  const choices=items=>[...new Set(items.filter(Boolean))].sort().map(v=>[v,v])
  const list=items.length?items:display
  const exportRows=()=>download('orders.csv',csv([['Parcel','Order','Merchant','Recipient','Phone','Address','Area','Cash','Status'],...list.map(r=>[r.id,r.their_number,r.merchant_name,r.recipient,r.phone,r.address,r.area,r.cash/100,statusOf(r)])]))
  const merchants=[...new Map(rows.map(row=>[row.merchant,row.merchant_name])).entries()]
  return shell(ctx,{title:'Orders',selected:'/parcels/orders',hint:(ctx.demo?'Kilimani hub':ctx.firm.city)+' · '+number(display.length)+' orders, '+ctx.firm.currency+' '+money(sum(display,'cash'))+' to collect',
    actions:[due.length||q.has('returns')?button(q.has('returns')?'Show all':'Awaiting return · '+due.length,()=>filters({returns:q.has('returns')?null:'yes',page:null,picked:'none'})):nothing,button('Paste orders',()=>pickSheet(ctx,true)),button('Upload a file',()=>pickSheet(ctx)),button('New order',()=>newOrder(ctx),'p','plus')],
    counts:{'/parcels/orders':total},
    body:html`<div class="kp parcel-stages">${summary.map(([name,state,sort])=>{
      const matches=rows.filter(row=>row.status===state&&(sort==null||!!row.sorting===sort))
      return html`<div class=${(input.status===state&&(sort==null||q.get('sort_hub')===(sort?'yes':'no'))||!input.status&&state==='at_hub'&&sort===false)?'emphasis':''}><button @click=${()=>filters({page:null,status:state===input.status?null:state,picked:'none',sort_hub:state===input.status||sort==null?null:sort?'yes':'no'})}>
        <span>${name}</span><b>${matches.length}</b><span>${state==='on_run'?new Set(matches.map(p=>p.run).filter(Boolean)).size+' runs':ctx.firm.currency+' '+money(sum(matches,'cash'))}</span></button></div>`
    })}</div>
    <form class="fl order-filters" @submit=${e=>{e.preventDefault();filters({text:e.target.elements.search.value,page:null,picked:'none'})}}>
    <input type="search" name="search" aria-label="Search orders" placeholder="Parcel, phone, name or area" .value=${q.get('text')??''} @search=${e=>filters({text:e.target.value,page:null,picked:'none'})}>
    ${filter('source','Pickup hub',choices(rows.map(p=>p.hubs?.[0])))}
    ${filter('destination','Last hub',choices(rows.map(p=>p.hubs?.at(-1))))}
    <label class="f">Merchant<select @change=${e=>filters({merchant:e.target.value,page:null,picked:'none'})}><option value="">All</option>
      ${merchants.map(([id,name])=>html`<option value=${id} ?selected=${input.merchant===id}>${name}</option>`)}</select></label>
    ${filter('age','Age',[['12','12h+'],['24','1 day+'],['48','2 days+']])}
    ${filter('placed','Created',choices(rows.map(p=>p.created_at?.slice(0,10))).reverse())}
    <label class="f">Status<select @change=${e=>filters({status:e.target.value,page:null,sort_hub:null})}><option value="">All</option>
    ${Object.entries(stages).map(([k,v])=>html`<option value=${k} ?selected=${input.status===k}>${v}</option>`)}</select></label>
    ${q.size?jump('/parcels/orders','Clear filters','bt n'):nothing}
    <span class="sp"></span>${button('Group by merchant',()=>filters({sort:'merchant_name',page:null}),'n')}${button('Export',exportRows)}</form>
    ${grid({caption:'Orders',columns,rows:display,roomy:true,checked:[...selected],select:selection,query:q,size:14,open:r=>go('/parcels/orders/'+r.id),
    footer:items.length?html`<div class="sb"><b>${items.length} parcels</b><span>${ctx.firm.currency} ${money(sum(items,'cash'))} to collect, ${sum(items,'weight_g')/1000} kg</span>
    <span class="sp"></span>${button('Print labels',()=>printSelection(items.map(p=>p.id)),'s','print')}${button('Change status',()=>changeStatus(ctx,items),'s')}
    ${button('Add to a run',()=>go('/parcels/runs?add='+encodeURIComponent(items.map(p=>p.id).join(','))),'s w')}
    ${iconButton('x','Clear selection',()=>filters({picked:'none'}))}</div>`:nothing})}`})
}

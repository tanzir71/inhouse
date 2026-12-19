import {answerDeadline} from '../rules/shop.js'
import {shopFields,returnWindow} from '../rules/shop.js'
import {day,hour,after} from '../core/clock.js'
import {refuse,missing} from '../core/schema.js'
import {typedNumber,visibleTracking} from '../rules/track.js'
import {stages} from './stages.js'
export function branding(page){
  if(!page)return null
  const {name,address,line,colour,languages,logo}=page,show=shopFields(page.show)
  return {name,address,line,colour,languages,logo,show,phone:show.phone?page.phone:null,hours:show.phone?page.hours:null}
}
function publicStreet(value){
  const part=String(value??'').split(',').map(s=>s.trim()).find(s=>!/^(?:flat|apt|apartment|unit|house|gate|room|block|plot|floor|suite|no\.)\b/i.test(s))
  return part?.replace(/\s+(?:flat|apt|apartment|unit|house|gate|room|block|plot|floor|suite|#)\s*.*$/i,'').replace(/^\d+\w*\s+/,'')
}
const lookup=ctx=>ctx.get('parcel',ctx.input.parcel)
const invalid=s=>refuse('bad_input',s)

const find=(state,number,at)=>state.tables.parcel.find(p=>p.company==='tandem'&&p.id===number&&!p.hidden&&!p.closed&&after(p.created_at,90*day)>at)
const slotLabel={am:'9 am to noon',noon:'Noon to 3 pm',pm:'3 to 6 pm',evening:'6 to 9 pm'}
export function presentation(ctx,row,mode){
  const rider=ctx.state.tables.rider.find(r=>r.id===row.rider)
  const run=ctx.state.tables.run.find(r=>r.id===row.run)
  const index=run?.stops.indexOf(row.id)??-1
  const left=index<0?0:run.stops.slice(0,index).filter(id=>!ctx.state.tables.parcel.find(p=>p.id===id)?.tried_run).length
  const data={status:row.status,place:stages[row.status],area:row.area,day:row.day??'today',first_name:row.recipient?.split(' ')[0],
    street:publicStreet(row.street??row.address),
    hour:slotLabel[row.slot]??(row.status==='delivered'?'2:36 pm':'Between 5 and 6 pm'),stops_left:left,to_pay:row.paid?0:row.cash,
    rider_first_name:rider?.name.split(' ')[0],rider_phone:rider?.phone,photo:row.proof_photo,signature:row.signature}
  const visible=visibleTracking(data,mode)
  if(mode!=='number'){
    const page=ctx.state.tables.shop_page?.find(p=>p.merchant===row.merchant&&!p.closed)
    const brand=branding(page)
    if(row.status==='delivered'&&brand?.show?.returns!==false){
      const request=ctx.state.tables.return_ask?.find(r=>r.parcel===row.id&&!r.closed)
      visible.returns=returnWindow(row.attempted_at??row.created_at,page?.return_days,ctx.at,request)
    }
    if(brand?.show?.contents)visible.contents=row.contents
    if(brand?.show?.amount===false)delete visible.to_pay
    if(brand?.show?.amount!==false&&!['cancelled','returned','returning'].includes(row.status)){
      visible.paid_before=!!row.paid
      if(row.status==='delivered'&&row.paid)visible.to_pay=row.cash
      if(row.status!=='delivered'&&visible.to_pay>0)visible.mobile_money=ctx.state.tables.courier_page?.find(p=>p.id===row.company&&!p.closed)?.mobile_money
    }
    visible.brand=brand
  }
  return visible
}
export function customerTrack(ctx){
  if(ctx.record.id!==ctx.who.link.record)missing()
  return presentation(ctx,ctx.record,ctx.who.link.proof?'code':'link')
}
function customer(ctx){
  if(ctx.who.link?.kind!=='customer')missing()
  const row=ctx.get('parcel',ctx.who.link.record)
  if(row.hidden||row.closed||after(row.created_at,90*day)<=ctx.at)missing()
  return row
}
function referenceMatch(state,shop,reference,at){
  const normal=s=>String(s??'').trim().toLowerCase()
  if(!normal(shop)||!normal(reference))return null
  const pages=state.tables.shop_page??[]
  const matches=state.tables.parcel.filter(p=>{
    if(p.company!=='tandem'||p.hidden||p.closed||after(p.created_at,90*day)<=at||normal(p.their_number)!==normal(reference))return false
    const page=pages.find(r=>r.merchant===p.merchant&&!r.closed)
    return [p.merchant_name,page?.name,page?.address].some(v=>normal(v)===normal(shop))
  })
  return matches.length===1?matches[0]:null
}
function publicTrack({state,input,at,...ctx}){
  if(input.numbers.length<1||input.numbers.length>50)invalid('Look up between 1 and 50 numbers at a time.')
  return input.numbers.map(value=>{
    const {number}=typedNumber({typed:value})
    const row=input.shop?referenceMatch(state,input.shop,value,at):number&&find(state,number,at)
    return row?presentation({...ctx,state},row,'number'):null
  })
}
function makeLink(ctx,p,proof=false){
  if(p.hidden||p.closed||after(p.created_at,90*day)<=ctx.at)missing()
  const link=ctx.put('links',{kind:'customer',person_id:'visitor-'+p.company,record:p.id,merchant:p.merchant,proof,
    until:after(ctx.at,proof?hour/4:7*day)},{internal:true})
  return link.id
}
const byContact=ctx=>{
  if(ctx.input.shop)return referenceMatch(ctx.state,ctx.input.shop,ctx.input.reference,ctx.at)
  const p=ctx.input.parcel?find(ctx.state,ctx.input.parcel,ctx.at):
    ctx.state.tables.parcel.find(p=>p.company==='tandem'&&!p.hidden&&!p.closed&&p.phone?.replace(/\s/g,'')===ctx.input.phone?.replace(/\s/g,''))
  return p
}
function sendCode(ctx){
  const row=byContact(ctx)
  if(row){
    const previous=ctx.state.tables.track_code?.find(c=>c.id===row.id)
    if(!previous?.blocked_until||previous.blocked_until<=ctx.at)ctx.put('track_code',{id:row.id,used:false,attempts:0,until:after(ctx.at,300000)},{internal:true})
  }
  return {say:'If the number is on a parcel, a code is on its way.',example:'419028'}
}
function openCode(ctx){
  const row=byContact(ctx)
  const code=row&&ctx.state.tables.track_code?.find(c=>c.id===row.id)
  const failed={opened:false,say:'This code did not work. Check the six numbers or request another code.'}
  if(!code||code.used||code.until<=ctx.at||code.attempts>=5)return failed
  if(ctx.input.code!=='419028'){
    const attempts=code.attempts+1
    ctx.put('track_code',{id:code.id,attempts,blocked_until:attempts>=5?after(ctx.at,hour):null},{internal:true})
    return failed
  }
  ctx.put('track_code',{id:code.id,used:true},{internal:true})
  return {opened:true,parcel:row.id,link:makeLink(ctx,row,true)}
}
function changeTime(ctx){
  const p=ctx.record
  if(['delivered','cancelled','returning','returned'].includes(p.status))invalid('This parcel is no longer waiting for delivery.')
  if(ctx.input.day<ctx.at.slice(0,10)||new Date(ctx.input.day).getUTCDay()===0)invalid('Choose a day the courier is open.')
  if(ctx.input.instructions==='guard'&&p.cash&&!p.paid)invalid('The courier must confirm payment first.')
  const issue=ctx.state.tables.problem?.find(r=>r.company===p.company&&r.parcel===p.id&&r.state==='open')
  if(issue){
    if(p.tries>=3)invalid('Please contact the courier about this parcel.')
    ctx.put('problem',{id:issue.id,answer:'customer_picks',cost:p.tries===2?10000:0,day:ctx.input.day,slot:ctx.input.slot,state:'answered',answered_by:'customer',answered_at:ctx.at},{internal:true})
  }
  const reschedule=p.status==='failed'?{status:'at_hub',held_by:p.hub}:{}
  if(p.status==='failed')ctx.put('custody',{parcel:p.id,merchant:p.merchant,at:ctx.at,status:'at_hub',holder:p.hub,event:'Customer chose a new time'},{internal:true})
  ctx.put('parcel',{id:p.id,...reschedule,...ctx.input,time:slotLabel[ctx.input.slot]})
  return {day:ctx.input.day,slot:ctx.input.slot}
}
function feedback(table){
  return {lookup:customer,run:ctx=>{
    const p=ctx.record
    const page=ctx.state.tables.shop_page?.find(r=>r.merchant===p.merchant&&!r.closed)
    const show=shopFields(page?.show)
    if(table==='how_it_went'&&(!show.rating||p.status!=='delivered'))invalid('Rating is unavailable.')
    const prior=ctx.state.tables.return_ask?.find(r=>r.parcel===p.id&&!r.closed)
    if(table==='return_ask'&&(!show.returns||p.status!=='delivered'||returnWindow(p.attempted_at??p.created_at,page?.return_days,ctx.at,prior)?.state!=='available'))invalid('Ask the shop about its return policy.')
    const saved=ctx.put(table,{...ctx.input,parcel:p.id,merchant:p.merchant,state:'open',due:answerDeadline(ctx.at),at:ctx.at},{internal:true})
    if(table==='return_ask')ctx.put('problem',{parcel:p.id,merchant:p.merchant,state:'open',return_id:saved.id,due:answerDeadline(ctx.at),why:'asked',reason:'Return requested · '+ctx.input.why,at:ctx.at},{internal:true})
    return {saved:true}
  }}
}
export const trackingActions={
  'parcels.public_page':{run:({state,input,who})=>{
    const id=who.company??state.firm?.id??'tandem'
    const page=state.tables.courier_page?.find(p=>p.company===id&&!p.closed)
    const shop=input.shop?branding(state.tables.shop_page?.find(p=>p.company===id&&p.address===input.shop&&!p.closed)):null
    return {courier:page?{name:page.name,phone:page.phone,colour:page.colour,logo:page.logo,...who.grants?.length?{mobile_money:page.mobile_money}:{}}:null,shop}
  }},
  'parcels.open_tracking_link':{lookup:customer,run:ctx=>({number:ctx.record.id,shop:ctx.record.merchant_name,...customerTrack(ctx)})},
  'parcels.track_number':{run:publicTrack},
  'parcels.send_track_code':{run:sendCode},
  'parcels.open_with_code':{run:openCode},
  'parcels.pick_time':{lookup:customer,run:changeTime},
  'parcels.say_how':feedback('how_it_went'),
  'parcels.ask_shop':feedback('problem'),
  'parcels.ask_to_return':feedback('return_ask'),
  'parcels.make_links':{run:ctx=>ctx.input.parcels.map(id=>({parcel:id,link:makeLink(ctx,ctx.get('parcel',id))}))},
  'parcels.mark_paid':{lookup,amount:ctx=>ctx.input.amount,run:ctx=>{
    if(ctx.who.merchant||ctx.record.paid||!ctx.record.cash||!ctx.input.reference.trim()||['delivered','cancelled','returned','returning'].includes(ctx.record.status)||ctx.record.cash!==ctx.input.amount)invalid('Check the amount due before marking it paid.')
    ctx.put('parcel',{id:ctx.record.id,paid:true,paid_reference:ctx.input.reference})
    return {paid:true}
  }}
}

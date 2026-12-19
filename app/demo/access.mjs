import {dispatchReview} from '../rules/routes.js'
import {after,day} from '../core/clock.js'
const rec=(id,data)=>({id,company:'tandem',version:1,...data})
export function accessData({tables:t,read,now}){
  const data=read('access')
  const invited=['Ann Wanjiku','Peter Kamande','Daisy Hassan']
  const names=['Imran Sheikh','Arif Hussein','Janet Moraa','Denis Kamau','Joan Auma','Hannah Wambui','Yusuf Kariuki','Kendi Maina','Thomas Njoroge','Anne Mwangi','Sifa Moraa','Gideon Wekesa','Rebecca Mumo','Mary Kendi','Tom Mugo','Isaac Owino','Kennedy Said','James Odhiambo','Joy Shah','Doris Ali','Faith Auma','Ruth Kibaki','David Kariuki','Ivan Odinga','Ahmed Ali','Alice Mbugua','Eunice Maina','Hassan Muriuki']
  const people=()=>t.person.filter(p=>p.company==='tandem'&&!p.merchant&&!p.guest)
  for(const [j,name] of [...names,...invited].entries()){
    if(people().some(p=>p.name===name)||people().length>=64&&!invited.includes(name))continue
    const id=name.split(' ')[0].toLowerCase()+'-'+j
    const role=j<14||invited.includes(name)?'hub_staff':j<19?'hub_manager':j<22?'sorting_lead':'accounts'
    t.person.push(rec(id,{name,active:!invited.includes(name),state:invited.includes(name)?'invited':'active',guest:false,supplement:true,
      grants:[{role,places:[j===0?'westlands':t.place[j%6].id]}]}))
  }
  for(const [index,p] of people().entries()){
    p.phone??=t.rider.find(r=>r.id===p.id)?.phone??'+254712555'+String(index+100)
    p.state??='active'
    p.grants.forEach((g,j)=>{g.id??=p.id+'-grant-'+j})
  }
  t.assistant=data.assistants[0].map(([[name,description],, ,used,limit],j)=>{
    const acts_for=['farah','nadia','joel','joyce'][j]
    return rec('assistant-'+j,{name,description,acts_for,person_id:acts_for,can:[
      ['access.system_check','parcels.list_orders','parcels.list_runs','parcels.plan_run','parcels.send_runs'],
      ['checks.list_rules','checks.draft_rule','checks.test_rule'],['parcels.add_order'],['parcels.list_orders']][j],
      used:+used,daily_limit:+limit,until:after(now,[1,44,75,89][j]*day),key_ends:'7K2'+j,names_and_phones:false})
  })
  t.review=[rec('q4',{about:'everyone',due_on:'2027-01-02',started_by:'farah'})]
  const order=['Arif Hussein','Imran Sheikh','Rumana Chowdhury','Mercy Achieng','Peter Njoroge','Janet Moraa','Nadia Karim']
  t.review_item=people().filter(p=>p.active).sort((a,b)=>(order.includes(a.name)?order.indexOf(a.name):100)-(order.includes(b.name)?order.indexOf(b.name):100)).map((p,j)=>{
    const last=j===0?null:after(now,-(j<9?60+j:j%20)*day)
    return rec('review-'+p.id,{name:p.name,review_id:'q4',person:p.id,role:p.grants[0].role,place:p.grants[0].places[0],grant_id:p.grants[0].id,
      suggest_keep:j>=9,last_used_at:last,...j>=23?{keep:true,decided_at:after(now,-day),decided_by:'farah'}:{}})
  })
  const dispatch={runs:['R-118']}
  const scope=dispatchReview({input:dispatch,get:(table,id)=>t[table].find(r=>r.id===id)})
  return {
    'rider-pay':rec('rider-pay',{asked_by:'farah',amount:t.pay_run.find(r=>r.id==='week-50').total,action:'pay.approve_run',input:{run:'week-50'},note:'Rider pay, 11 to 17 December',at:after(now,-7800000),until:after(now,day),state:'waiting',different:true}),
    'cover':rec('cover',{kind:'grant',asked_by:'mercy',action:'parcels.list_runs',note:'Covering the Westlands desk this weekend.',place:'westlands',at:after(now,-1800000),grant_until:after(now,3*day),until:after(now,2*day),state:'waiting'}),
    'send-runs':rec('send-runs',{asked_by:'farah',assistant:'assistant-0',action:'parcels.send_runs',input:dispatch,scope,note:'Send the morning run to Brian.',at:after(now,-120000),until:after(now,780000),state:'waiting'})
  }
}

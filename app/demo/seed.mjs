import fs from 'node:fs'
import {demoTime} from '../core/clock.js'
import {parcelData} from './parcels.mjs'
import {sampleSheet} from './import.mjs'
import {payData} from './pay.mjs'
import {visitsData} from './visits.mjs'
import {planData} from './plan.mjs'
import {checksData} from './checks.mjs'
import {accessData} from './access.mjs'
const read=file=>JSON.parse(fs.readFileSync(new URL('./data/'+file+'.json',import.meta.url),'utf8'))
const firms=[
  {id:'tandem',name:'Tandem Couriers',city:'Nairobi',currency:'KES',zone:'Africa/Nairobi'},
  {id:'rosa',default_place:'cebu',name:'Santa Rosa Distribution',city:'Cebu',currency:'PHP',zone:'Asia/Manila'},
  {id:'noor',name:'Noor Home',city:'Lahore',currency:'PKR',zone:'Asia/Karachi'}
]
const team=[
  ['farah','Farah Alam','operations_lead'],
  ['peter','Peter Njoroge','accounts_lead'],
  ['mercy','Mercy Achieng','hub_staff'],
  ['rumana','Rumana Chowdhury','hub_manager'],
  ['nadia','Nadia Karim','risk_lead'],
  ['brian','Brian Otieno','rider'],
  ['joyce','Joyce Gathoni','merchant','tandem','mwezi'],
  ['halima','Halima Omar','merchant','tandem','pwani'],
  ['ruth','Ruth Nafula','merchant_packing','tandem','mwezi'],
  ['joel','Joel Mwangi','owner'],
  ['carmela','Carmela Uy','field_manager','rosa'],
  ['ramil','Ramil Ocampo','buyer','rosa'],
  ['nestor','Nestor Lao','warehouse','rosa'],
  ['liza','Liza Cruz','field_person','rosa'],
  ['rosa','Rosa Garcia','owner','rosa'],
  ['bilal','Bilal Noor','owner','noor'],
  ['hina','Hina Raza','accounts','noor']
]
function places(){
  return [
    ['kilimani','Kilimani',-1.289,36.785],['kasarani','Kasarani',-1.225,36.898],
    ['westlands','Westlands',-1.267,36.806],['embakasi','Embakasi',-1.315,36.89],
    ['nakuru','Nakuru',-.285,36.069],['mombasa','Mombasa',-4.047,39.67],
    ['office','Main office',-1.282,36.82]
  ].map(([id,name,lat,lng])=>({id,name,lat,lng,kind:id==='office'?'office':'hub',company:'tandem',version:1}))
    .concat([{id:'cebu',name:'Cebu',company:'rosa',lat:10.329,lng:123.932,kind:'depot',version:1},
      {id:'lahore',name:'Lahore',company:'noor',kind:'office',version:1}])
}
function history(){
  const rows=read('history')
  return rows.map(([clock,person,description,tool,place,result],i)=>{
    const author=Array.isArray(person)?person.at(-1).startsWith('for ')?person.join(', '):person.at(-1):person
    const [h,m]=clock.split(' ')[0].split(':').map(Number)
    return {id:4012-i,company:'tandem',at:new Date(Date.UTC(2026,11,18,(h%12)+(clock.includes('pm')?12:0)-3,m)).toISOString(),
      author,person:team.find(p=>p[1]===author)?.[0],says:description,action:tool.toLowerCase()+'.history',
      place,result:result.toLowerCase(),via:author.includes('assistant')?'mcp':'page',changes:[]}
  }).reverse()
}
export function seed(extensions=[]){
  const people=team.map(([id,name,role,company='tandem',merchant])=>({
    id,name,company,merchant,active:true,version:1,
    grants:[{role,places:company==='rosa'?['cebu']:company==='noor'?['lahore']:id==='rumana'?['kilimani','kasarani']:['kilimani']}]
  }))
  const tables={person:people,place:places(),links:[
    {id:'example-run',kind:'rider',record:'R-118',person_id:'brian',company:'tandem',until:'2026-12-19T00:00:00Z'},
    {id:'example-visit',kind:'visits',record:'route-1',person_id:'jomar',company:'rosa',until:'2026-12-19T00:00:00Z'}
  ]}
  let state=42
  const random=()=>((state=Math.imul(state,1664525)+1013904223>>>0)/4294967296)
  const card=JSON.parse(fs.readFileSync('contracts/rules.json','utf8'))
  for(const extend of [parcelData,visitsData,planData,...extensions])extend({tables,random,read,now:demoTime,card})
  const paySample=payData({tables,read,card})
  checksData({tables,read,now:demoTime})
  const approvals=accessData({tables,read,now:demoTime})
  tables.hub.push({id:'cebu',name:'Mandaue warehouse',kind:'Hub',company:'rosa',version:1,here:0,late:0,riders:2,held:0,manager:'Rosa Garcia'})
  for(const [id,name] of [['cebu-r1','Ana Santos'],['cebu-r2','Carlo Reyes']]){
    const agent={id,name,company:'rosa',version:1}
    people.push({...agent,rider:true,active:true,state:'active',grants:[{role:'rider',places:['cebu']}]})
    tables.rider.push({...agent,hub:'cebu',vehicle:'Motorbike',state:'Ready',cash_limit:6000000,cash_held:0,per_parcel:12000,per_km:800})
  }
  const directory=people.filter(p=>!p.rider&&!p.guest&&!p.supplement).map(({id,name,company,merchant,grants})=>({id,name,company,merchant,role:grants[0].role}))
  return {revision:2,contentVersion:11,example:true,firms,directory,tables,approvals,now:demoTime,log:history(),sequence:4012,sample:sampleSheet(read),merchantSample:read('mwezi').orders,paySample}
}

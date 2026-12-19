import fs from 'node:fs'
const pick=(item,keys)=>Object.fromEntries(keys.map(k=>[k,item[k]]))
export function trackingData(data){
  const {tables,now,revision,firms}=data
  const catalog=JSON.parse(fs.readFileSync('contracts/actions.json'))
  const {links}=JSON.parse(fs.readFileSync('contracts/roles.json'))
  const names=[...links.anyone,...links.customer]
  const actions=catalog.actions.filter(a=>names.includes(a.name)).map(a=>pick(a,['name','input','needs','places','kind']))
  const contracts={actions,roles:{roles:[],links:{anyone:links.anyone,customer:links.customer},assistants:{never:[]},two_people_over:{}}}
  const tokens=tables.links.filter(l=>l.kind==='customer')
  const sample=new Set(tokens.map(link=>link.record))
  const parcel=tables.parcel.map(p=>pick(p,['id','company','status','area','created_at','day','tried_run',...sample.has(p.id)?
    ['merchant','merchant_name','street','slot','run','rider','paid','attempted_at','cash','recipient','contents']:[]]))
  const run=tables.run.filter(r=>r.stops.some(id=>sample.has(id))).map(r=>pick(r,['id','stops']))
  return {contracts,firm:firms[0],revision,now,tables:{person:tables.person.filter(p=>p.guest),parcel,run,links:tokens,
    rider:tables.rider.filter(r=>parcel.some(p=>p.rider===r.id)).map(r=>pick(r,['id','name','phone'])),shop_page:tables.shop_page}}
}

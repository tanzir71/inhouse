import {available,cap,each,features,link,tools} from './common.mjs'

// Keep each example in the appropriate sample company and role.
const paths={
  parcels:[
    ['Bring in orders','parcels/import'],['Plan runs','parcels/runs'],['Follow a rider','parcels/phone-next-stop'],
    ['Hand in cash','parcels/phone-hand-in-cash'],['Count at the hub','parcels/cash-count']],
  pay:[
    ['Choose a pair of files','pay/files'],['See the differences','pay/match'],['Prepare a claim','pay/claim'],
    ['Review a rider run','pay/run'],['Check merchant payments','pay/merchant-payables']],
  visits:[
    ['Find missed shops','visits/coverage'],['Plan a catch-up route','visits/catch-up'],['Open today’s stops','visits/phone-today'],
    ['Count from a photo','visits/phone-photo'],['Review evidence','visits/photo-review']],
  plan:[
    ['See what runs out','plan/reorder'],['Prepare a purchase','plan/supplier-order'],['Receive a short delivery','plan/receive'],
    ['Count a shelf','plan/phone-count-shelf'],['Review suggestions','plan/shop-orders'],['Answer as the shop','plan/phone-shop-order']],
  checks:[
    ['Create a rule','checks/new'],['View scheduled checks','checks/scheduled'],['Open a finding','checks/case'],
    ['Reply privately','checks/phone-answer'],['Read a decision','checks/decided']],
  access:[
    ['Invite a person','access/invite'],['Review requests','access/approvals'],['Manage assistants','access/assistants'],
    ['Review access','access/reviews'],['Hand over work','access/leaving']]
}
const links=rows=>each(rows,([label,path])=>`<li>${link('~/demo/#/see/'+path,label)}</li>`)
export function walkthroughs(){
  const ids=tools.filter(available)
  if(!ids.length)return ''
  return `<h2 id="try">Try the tools</h2>
    <p>These examples open with made-up records and a person who uses that screen. Each link takes you to a particular step. For a continuous task, follow the buttons inside the demo. Use the menu under your name to switch people or start over on this browser.</p>
    ${each(ids,id=>`<h3 id="try-${id}">${link('~/'+id+'/',cap(id))}</h3>
      <ul>${links(paths[id])}${links([['Start with an empty workspace',id+'/first-day']])}</ul>`)}
    ${features.merchant_pages?`<h3 id="try-shop">Shop and customer pages</h3><ul>${links([
      ['Place shop orders','merchant/add'],['Answer delivery problems','merchant/needs-you'],['Choose the tracking details','merchant/tracking-page'],
      ['Follow a parcel by phone','track/one'],['Read a receipt','track/delivered'],['Check delivery updates to a shop website','merchant/connect']
    ])}</ul>`:''}
    <h3 id="try-shared">Shared work</h3><ul>${links([['Explore setup','setup/in-your-assistant'],['Review the log','shared/log'],['View demo backups','setup/system-check?backups=1']])}</ul>`
}
export function examplesFor(id){
  return available(id)?link('~/guide/#try-'+id,'Explore the '+cap(id)+' examples','more'):''
}

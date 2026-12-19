import test from 'node:test'
import assert from 'node:assert/strict'
import {demo} from './demo.mjs'
import {guessColumns} from '../../app/tools/parcels/fields.js'
function trial(){
  const d=demo()
  return {...d,async doIt(...args){
    const res=await d.act(...args)
    assert.ok(res.ok,args[1]+' · '+res.code+' '+res.say)
    return res.result
  }}
}
const yes={confirm:true}
const total=(list,key)=>list.reduce((v,row)=>v+row[key],0)
test('In-transit merchant cash goes to the courier for a separate decision',async()=>{
  const {act,doIt}=trial()
  const change=await act('joyce','parcels.change_cash',{parcel:'TC-60481',amount:340000,why:'Correction'},yes)
  assert.equal(change.code,'waiting')
  const requests=await doIt('farah','access.list_approvals',{state:'waiting'})
  const request=requests.find(r=>r.id===change.request)
  assert.ok(request.reviewable)
  assert.equal(request.amount,340000)
  const input={request:request.id,yes:true}
  assert.ok(!(await act('joyce','access.answer',input,yes)).ok)
  const reply=await doIt('farah','access.answer',input,yes)
  assert.equal(reply.result.cash,340000)
})
test('File to door, with replay, rider scope and a duplicate receipt',async()=>{
  const {state,act,doIt}=trial()
  const data=await doIt('farah','parcels.read_file',{file:'sample',columns:{...guessColumns(state.sample[0]),merchant:'mwezi'}})
  const orders=data.filter(r=>!r.issue&&!r.duplicate)
  assert.deepEqual([data.length,orders.length],[64,58])
  const input={orders,file_id:'sample'}
  assert.equal((await doIt('farah','parcels.add_order',input)).ready,58)
  assert.equal((await doIt('farah','parcels.add_order',input)).ready,0)
  const planned=await doIt('farah','parcels.plan_run',{hub:'kilimani',leaves_at:'17:00',dry_run:false})
  const [run]=planned.runs
  const [sent]=await doIt('farah','parcels.send_runs',{runs:[run.id]},yes)
  const rider={id:run.rider,link:sent.link}
  const dispatch=await doIt(rider,'parcels.list_runs')
  assert.deepEqual(dispatch.runs.map(r=>r.id),[run.id])
  const [p]=dispatch.runs[0].stops
  const save={parcel:p.id,at:state.now,result:'delivered',amount:p.cash,paid_by:'cash',place:{lat:p.lat,lng:p.lng,accuracy_m:12}}
  const job={once:'first-try',seen_version:p.version}
  const one=await doIt(rider,'parcels.record_try',save,job)
  assert.deepEqual(await doIt(rider,'parcels.record_try',save,job),one)
  assert.equal((await act(rider,'parcels.record_try',{...save,amount:1},job)).code,'bad_input')
})
test('A shop morning and dropped line, labels, pickup and another shop',async()=>{
  const {state,act,doIt}=trial()
  const orders=state.merchantSample
  const {preview}=await doIt('joyce','parcels.add_order',{orders},{dry_run:true})
  assert.deepEqual([orders.length,preview.ready,preview.fix.length,preview.already_here.length,preview.you_get_shown],[24,21,2,1,44987])
  const first=orders.filter(o=>preview.orders.some(p=>p.their_number===o.their_number)).slice(0,14)
  const before=await doIt('joyce','parcels.add_order',{orders:first})
  const after=await doIt('joyce','parcels.add_order',{orders})
  assert.deepEqual([before.ready,after.ready],[14,7])
  assert.equal((await doIt('joyce','parcels.add_order',{orders})).ready,0)
  const parcels=[...before.added,...after.added].map(r=>r.id)
  assert.equal(new Set(parcels).size,21)
  await doIt('joyce','parcels.print_labels',{parcels})
  await doIt('joyce','parcels.ask_pickup',{day:'2026-12-19',slot:'am',parcels:21})
  assert.equal((await act('halima','parcels.track',{parcel:parcels[0]})).code,'not_found')
  assert.equal((await act('halima','parcels.print_labels',{parcels})).ok,false)
})
test('Follow many in paste order and make five private links',async()=>{
  const {doIt}=trial()
  const numbers=(await doIt('joyce','parcels.list_orders')).rows.slice(0,13).map(p=>p.id).reverse()
  const all=[...numbers,'TC-00001']
  const found=await doIt('joyce','parcels.find_many',{numbers:all})
  assert.deepEqual(found.map(r=>r.number),all)
  assert.equal(found.filter(r=>r.matches.length).length,13)
  const links=await doIt('joyce','parcels.make_links',{parcels:numbers.slice(0,5)},yes)
  assert.equal(new Set(links.map(r=>r.link)).size,5)
})
test('Eight customer problems and an unscanned parcel',async()=>{
  const {doIt,act}=trial()
  const issues=await doIt('joyce','parcels.list_problems')
  assert.equal(issues.length,8)
  const input={parcels:issues.slice(0,3).map(r=>r.parcel),answer:'try_again',day:'2026-12-19',slot:'am'}
  const cost=await doIt('joyce','parcels.answer_problem',input,{dry_run:true})
  assert.deepEqual(await doIt('joyce','parcels.answer_problem',input,yes),cost.preview)
  const fourth=issues[3].parcel
  const [{link}]=await doIt('joyce','parcels.make_links',{parcels:[fourth]},yes)
  await doIt({id:'visitor-tandem',link},'parcels.pick_time',{day:'2026-12-19',slot:'pm'})
  assert.equal((await doIt('joyce','parcels.list_problems')).length,4)
  const pickup={pickup:'P-61',count:9}
  const open=await doIt('joyce','parcels.hand_over',pickup,yes)
  assert.equal(open.scanned,8)
  assert.equal(open.done,false)
  assert.equal((await doIt('joyce','parcels.hand_over',{...pickup,count:open.scanned,left_behind:open.remaining},yes)).done,true)
  const bag={bag:'B-216',hub:'kilimani'}
  assert.equal((await act('farah','parcels.close_bag',bag,yes)).code,'bad_input')
  await doIt('farah','parcels.close_bag',{...bag,why:'Not loaded',missing:['TC-60521']},yes)
})
test('Number lookup hides personal details and a private link can set a time',async()=>{
  const {doIt}=trial()
  const result=await doIt('visitor-tandem','parcels.track_number',{numbers:['TC-60481']})
  assert.doesNotMatch(JSON.stringify(result),/first_name|street|hour|phone|to_pay|recipient|signature/)
  const customer={id:'visitor-tandem',link:'sample-tracking-link-for-demo'}
  const input={day:'2026-12-19',slot:'am'}
  await doIt(customer,'parcels.pick_time',input)
  const {parcel}=await doIt('farah','parcels.track',{parcel:'TC-60481'})
  assert.deepEqual([parcel.day,parcel.slot],[input.day,input.slot])
})
test('Two editors and a stale version',async()=>{
  const {act,doIt}=trial()
  const edit={parcel:'TC-60482',changes:{address:'Main Road'},seen_version:1}
  await doIt('farah','parcels.change_order',edit)
  const r=await act('rumana','parcels.change_order',{...edit,changes:{note:'Use the gate'}})
  assert.equal(r.code,'conflict')
  await doIt('rumana','parcels.change_order',{...edit,changes:{note:'Use the gate'},seen_version:r.version})
  const {parcel}=await doIt('farah','parcels.track',{parcel:edit.parcel})
  assert.deepEqual([parcel.address,parcel.note],['Main Road','Use the gate'])
})
test('Pay gaps, claim, independent approval and export',async()=>{
  const {doIt,act,state}=trial()
  const s=await doIt('bilal','pay.match',{orders:'orders',statement:'statement'})
  const lines=state.tables.gap.filter(g=>g.statement===s.id)
  assert.deepEqual([lines.length,s.due-s.paid],[42,17827])
  await doIt('bilal','pay.send_claim',{statement:s.id,lines:lines.map(l=>l.id),message:'Check these missing payments.'},yes)
  const input={run:'week-50'}
  assert.equal((await act('farah','pay.approve_run',input,yes)).ok,false)
  const run=await doIt('peter','pay.approve_run',input,yes)
  assert.equal(run.total,38821000)
  assert.equal(total(state.tables.pay_line.filter(l=>l.run===run.id),'net'),run.total)
  const file=await doIt('peter','pay.payout_file',{...input,format:'bank_csv'},yes)
  assert.ok(file.rows.length>1)
})
test('Minglanilla catch-up and weekly coverage',async()=>{
  const {doIt}=trial()
  const r=await doIt('carmela','visits.coverage')
  assert.deepEqual([total(r,'visited'),total(r,'planned')],[1970,2386])
  const missed=await doIt('carmela','visits.list_missed',{area:'Minglanilla'})
  const plan=await doIt('carmela','visits.plan_route',{shops:missed.map(v=>v.shop),people:['liza','paolo'],day:'2026-12-21',dry_run:false})
  assert.equal(plan.routes.length,2)
  for(const {id} of plan.routes)await doIt('carmela','visits.send_route',{route:id},yes)
})
test('A saved visit, photo and replay',async()=>{
  const {doIt,state}=trial()
  const staff={id:'liza',link:'example-visit'},shop='jr',started=state.now
  await doIt(staff,'visits.check_in',{shop,at:started,open:'open',place:{lat:10.24,lng:123.8,accuracy_m:8}})
  const input={shop,kind:'regular',version:4,started,ended:'2026-12-18T14:49:00.000Z',answers:{open:'yes',stock:12,strips:3,rack:2,rival:1},
    photos:[{step:'display',file:'display.jpg',live:true,print:'0000111122223333'}]}
  const job={once:'visit-1'}
  const first=await doIt(staff,'visits.save_visit',input,job)
  assert.equal(first.state,'done')
  assert.deepEqual(await doIt(staff,'visits.save_visit',input,job),first)
  const photo=state.tables.visit_photo.find(p=>p.file==='display.jpg')
  const marks=['Our strips','Our rack','Rival strips'].map((tag,i)=>({tag,x:.3*i,y:.5}))
  await doIt('carmela','visits.review_photo',{photo:photo.id,marks,result:'fix_count'},yes)
  assert.equal(state.tables.visit_photo.find(p=>p.id===photo.id).counted,1)
})
test('Budget, second approval and actual cases received',async()=>{
  const {doIt,act,state}=trial()
  const drafts=(await doIt('ramil','plan.list_orders')).filter(o=>o.state==='draft')
  assert.deepEqual([drafts.length,110000000-total(drafts,'total')],[3,5780000])
  const order=drafts[0].id
  const ask=await act('ramil','plan.send_orders',{orders:[order],by:'file'},yes)
  assert.equal(ask.code,'waiting')
  await doIt('rosa','access.answer',{request:ask.request,yes:true},yes)
  const stock=()=>state.tables.stock.find(s=>s.item===drafts[0].lines[0].item).cases
  const before=stock()
  const lines=drafts[0].lines.map(l=>({id:l.id,received:l.cases-1,damaged:1}))
  await doIt('nestor','plan.receive',{order,lines})
  await doIt('nestor','plan.take_in',{order},yes)
  assert.equal(stock()-before,lines[0].received-1)
})
test('A shop changes a suggestion and stock becomes a parcel',async()=>{
  const {doIt}=trial(),visitor={id:'ramil',link:'example-order'}
  const r=await doIt(visitor,'plan.open_shop_order')
  const lines=r.lines.map((l,i)=>({item:l.item,qty:l.qty-(i?0:1)}))
  await doIt(visitor,'plan.answer_order',{yes:true,lines})
  assert.equal((await doIt('ramil','plan.accept_orders',{orders:[r.id]},yes)).parcels.length,1)
})
test('A check preview, reply, hold and decision',async()=>{
  const {doIt,state}=trial()
  const input={rule:'far',from:'2026-11-19',to:'2026-12-18'}
  const cases=async()=>await doIt('nadia','checks.list_cases')
  const before=await cases()
  assert.equal((await doIt('nadia','checks.test_rule',input)).matches.length,4)
  assert.equal((await cases()).length,before.length)
  await doIt({id:'brian',link:'example-question'},'checks.answer',{text:'The gate was closed.'})
  const balance=()=>state.tables.pay_run.find(r=>r.id==='week-50').total
  const original=balance()
  await doIt('nadia','checks.hold_pay',{case:'1184',amount:180000,until:'2026-12-21'},yes)
  assert.equal(original-balance(),180000)
  assert.equal((await doIt('nadia','checks.decide',{case:'1184',result:'partly',why:'Reviewed the photos.'},yes)).state,'decided')
})
test('Leaving blocks future actions',async()=>{
  const {doIt,act}=trial()
  await doIt('joel','access.remove_person',{person:'imran-0',last_day:'2026-12-18',work_goes_to:'farah'},yes)
  assert.equal((await act('imran-0','parcels.list_orders')).ok,false)
})

test('Dispatch approval covers the last stop of the last run',async()=>{
  const {act,doIt,state}=trial()
  const input={runs:['R-118','R-119','R-120']}
  const ask=()=>act('farah','parcels.send_runs',input,{via:'browser_tool'})
  const review=await ask()
  assert.equal(review.code,'waiting',review.say)
  const requests=await doIt('joel','access.list_approvals',{state:'waiting'})
  const listed=requests.find(r=>r.id===review.request)
  assert.ok(listed.reviewable&&!('scope' in listed))
  const parcel=state.tables.run.find(r=>r.id==='R-120').stops.at(-1)
  await doIt('farah','parcels.change_order',{parcel,changes:{landmark:'New entrance'},seen_version:1})
  const decision={request:review.request,yes:true}
  assert.equal((await act('joel','access.answer',decision,yes)).code,'conflict')
  assert.ok(state.tables.run.filter(r=>input.runs.includes(r.id)).every(r=>r.state==='planned'))
  const replacement=await ask()
  const sent=await doIt('joel','access.answer',{...decision,request:replacement.request},yes)
  assert.equal(sent.result.length,3)
})

test('A contact change retires tracking links, proof links and unused codes',async()=>{
  const {act,doIt}=trial()
  const id='visitor-tandem', parcel='TC-60481'
  const issue=()=>doIt(id,'parcels.send_track_code',{parcel})
  const open=code=>doIt(id,'parcels.open_with_code',{parcel,code})
  const proof=await open((await issue()).example)
  assert.equal(proof.opened,true)
  const {example}=await issue()
  const links=['sample-tracking-link-for-demo',proof.link]
  for(const link of links)await doIt({id,link},'parcels.open_tracking_link')
  await doIt('farah','parcels.change_order',{parcel,changes:{phone:'0712555432'},seen_version:1})
  for(const link of links)assert.equal((await act({id,link},'parcels.open_tracking_link')).ok,false)
  assert.equal((await open(example)).opened,false)
  await issue()
  for(let i=0;i<5;i++)assert.equal((await open('000000')).opened,false)
  assert.equal((await open((await issue()).example)).opened,false)
})

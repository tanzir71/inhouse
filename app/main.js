import {readAsset} from './core/assets.js'
import {setupExample} from './tools/shared/setup.js'
import {pageTools,leaveTools} from './core/browser-tools.js'
import {html,render,button,notify} from './ui/view.js'
import {denied,offline,toolsMenu} from './ui/shell.js'
import {router,firstPage,go} from './router.js'
import {demoTime} from './core/clock.js'
import {signIn} from './tools/shared/sign-in.js'
import {logPage} from './tools/shared/log.js'
import {systemCheck} from './tools/shared/check.js'
import {orders} from './tools/parcels/orders.js'
import {orderPage} from './tools/parcels/edit.js'
import {importPage} from './tools/parcels/import.js'
import {runsPage} from './tools/parcels/runs.js'
import {cashPage} from './tools/parcels/cash.js'
import {riderPage} from './tools/parcels/rider.js'
import {resetOutbox} from './core/outbox.js'
import {labelsPage} from './tools/parcels/labels.js'
import {hubs,bagPage} from './tools/parcels/hubs.js'
import {directoryPage,messagesPage} from './tools/parcels/lists.js'
import {courierSettings,shopSettings} from './merchant/settings.js'
import {addOrders} from './merchant/sheet.js'
import {merchantOrders,merchantOrder,today,needsYou} from './merchant/orders.js'
import {pickups,moneyPage} from './merchant/settlement.js'
import {statements} from './tools/pay/statements.js'
import {runs as payRuns,merchants as payables} from './tools/pay/runs.js'
import {people as accounts,rates,ledger,holds} from './tools/pay/accounts.js'
import {mobile as visitPhone} from './tools/visits/mobile.js'
import {coverage,catchUp,routes as fieldRoutes} from './tools/visits/coverage.js'
import {team,shops,tickets,leave} from './tools/visits/team.js'
import {stepsPage,photosPage} from './tools/visits/steps.js'
import {reorder,purchase} from './tools/plan/orders.js'
import {rules as buyRules,suppliers,demand} from './tools/plan/planning.js'
import {inventory,counts} from './tools/plan/inventory.js'
import {shopOrders,shopPhone,counter} from './tools/plan/retail.js'
import {flagged,closed,questionPage} from './tools/checks/cases.js'
import {editor} from './tools/checks/editor.js'
import {scheduled,results,filesPage} from './tools/checks/dashboard.js'
import {people,invite,leaving,places} from './tools/access/people.js'
import {roles as rolesPage,approvals,reviews} from './tools/access/governance.js'
import {actions as actionDirectory,addApp,assistants} from './tools/access/connections.js'

const target=document.getElementById('app')
const json=async url=>{
  if(window.inhouseData?.has(url))return window.inhouseData.get(url)
  return readAsset(url)
}
const views={
  'access/invite':invite,'access/people':people,'access/first-day':people,'access/places':places,'access/roles':rolesPage,
  'access/leaving':leaving,'access/confirm-close':leaving,'access/approvals':approvals,'access/reviews':reviews,
  'access/assistants':assistants,'access/actions':actionDirectory,'access/add-to-app':addApp,
  'checks/case':flagged,'checks/decided':flagged,'checks/confirm-hold':flagged,'checks/first-day':flagged,
  'checks/closed':closed,'checks/phone-answer':questionPage,'checks/new':editor,'checks/scheduled':scheduled,
  'checks/error-check-stopped':scheduled,'checks/files':filesPage,'checks/results':results,
  'plan/reorder':reorder,'plan/first-day':reorder,'plan/supplier-order':purchase,'plan/receive':purchase,'plan/error-order-not-sent':purchase,
  'plan/rules':buyRules,'plan/suppliers':suppliers,'plan/demand':demand,'plan/stock':inventory,'plan/counts':counts,
  'plan/confirm-write-off':counts,'plan/shop-orders':shopOrders,'plan/phone-order-coming':shopPhone,'plan/phone-shop-order':shopPhone,'plan/phone-count-shelf':counter,
  'visits/coverage':coverage,'visits/first-day':coverage,'visits/error-offline':coverage,'visits/catch-up':catchUp,
  'visits/routes':fieldRoutes,'visits/team':team,'visits/shops':shops,'visits/leave':leave,'visits/tickets':tickets,
  'visits/steps-list':stepsPage,'visits/steps-edit':stepsPage,'visits/confirm-publish':stepsPage,'visits/photo-review':photosPage,
  'visits/phone-today':visitPhone,'visits/phone-check-in':visitPhone,'visits/phone-photo':visitPhone,'visits/phone-saved':visitPhone,
  'pay/run':payRuns,'pay/runs':payRuns,'pay/first-day':payRuns,'pay/confirm-approve':payRuns,
  'pay/merchant-payables':payables,'pay/people':accounts,'pay/rates':rates,'pay/ledger':ledger,'pay/on-hold':holds,
  'pay/files':statements,'pay/columns':statements,'pay/match':statements,'pay/claim':statements,'pay/error-unreadable-file':statements,
  'parcels/merchant-pages':courierSettings,'merchant/tracking-page':shopSettings,'merchant/people':shopSettings,'merchant/connect':shopSettings,
  'merchant/pickups':pickups,'merchant/phone-hand-over':pickups,'merchant/money':moneyPage,
  'merchant/orders':merchantOrders,'merchant/order':merchantOrder,'merchant/today':today,'merchant/phone-today':today,'merchant/first-day':today,
  'merchant/needs-you':needsYou,'merchant/phone-answer':needsYou,
  'merchant/add':addOrders,'merchant/phone-add':addOrders,'merchant/confirm-placed':addOrders,'merchant/error-connection-dropped':addOrders,
  'parcels/labels':labelsPage,'parcels/hubs':hubs,'parcels/bag':bagPage,
  'parcels/riders':directoryPage,'parcels/pickups':directoryPage,'parcels/merchants':directoryPage,'parcels/messages':messagesPage,
  'parcels/runs':runsPage,'parcels/confirm-send-runs':runsPage,'parcels/runs-assistant':runsPage,
  'parcels/cash':cashPage,'parcels/cash-count':cashPage,
  'parcels/phone-next-stop':riderPage,'parcels/phone-could-not-deliver':riderPage,
  'parcels/phone-hand-in-cash':riderPage,'parcels/phone-add-to-home':riderPage,
  'parcels/orders':orders,'parcels/first-day':orders,'parcels/order':orderPage,'parcels/error-conflict':orderPage,
  'parcels/import':importPage,
  'shared/sign-in':signIn,'shared/code':signIn,'shared/phone-sign-in':signIn,'shared/phone-code':signIn,
  'shared/log':logPage,'setup/system-check':systemCheck,'setup/in-your-assistant':setupExample,
  'access/error-not-allowed':ctx=>denied({...ctx,tool:'pay'},'pay.list_runs','Hub managers don’t see what riders are paid.')
}
async function examples(){
  const data=await json('data/seed.json')
  const parts=await Promise.all(data.chunks.map(([name])=>json('data/'+name+'.json')))
  data.chunks.forEach(([,table],i)=>(data.tables[table]??=[]).push(...parts[i]))
  window.inhouseData?.clear()
  return data
}
async function demoClient(config,contracts){
  const [{DemoStore},{createActions},{accessActions},{parcelActions},{dispatchActions},{trackingActions},{merchantActions},{matchingActions},{payActions},{visitActions},{buyActions},{stockActions},{shopActions},{checksActions},data]=await Promise.all([
    import('./core/store-demo.js'),import('./core/act.js'),import('./tools/access/actions.js'),
    import('./tools/parcels/actions.js'),
    import('./tools/parcels/dispatch.js'),
    import('./track/actions.js'),
    import('./merchant/actions.js'),
    import('./tools/pay/matching.js'),
    import('./tools/pay/actions.js'),
    import('./tools/visits/actions.js'),
    import('./tools/plan/buy.js'),
    import('./tools/plan/stock.js'),
    import('./tools/plan/shops.js'),
    import('./tools/checks/actions.js'),examples()])
  const store=new DemoStore(data)
  const files=new Map([['sample',structuredClone(data.sample)]])
  const handlers={...accessActions,...parcelActions(files),...dispatchActions,...trackingActions,...merchantActions,...matchingActions(files),...payActions,...visitActions,...buyActions,...stockActions,...shopActions,...checksActions(files)}
  const act=createActions({store,contracts,handlers})
  function phoneExample(done){
    const snapshot=structuredClone(data)
    snapshot.revision+='-phone-'+(done?'back':'out')
    const run=snapshot.tables.run.find(r=>r.id==='R-118')
    run.state=done?'back':'out'
    const methods=['cash','cash','none','cash','mobile','prepaid','cash','mobile','cash']
    const token=done?'example-return':'example-run'
    snapshot.tables.links.find(link=>link.id==='example-run').id=token
    run.stops.forEach((id,i)=>{
      const row=snapshot.tables.parcel.find(p=>p.id===id)
      if(done||i<2)Object.assign(row,{tried_run:run.id,status:i===2?'failed':'delivered',paid_by:methods[i]})
      else row.status='on_run'
    })
    return createActions({store:new DemoStore(snapshot),contracts,handlers})
  }
  const previews=new Map()
  function dispatch(name,input,actor,options){
    if(actor.scenario){
      if(!previews.has(actor.scenario)){
        const snapshot=structuredClone(data)
        snapshot.revision+='-'+actor.scenario
        previews.set(actor.scenario,createActions({store:new DemoStore(snapshot),contracts,handlers}))
      }
      return previews.get(actor.scenario)(name,input,actor,options)
    }
    if(!['example-run','example-return'].includes(actor.link))return act(name,input,actor,options)
    if(!previews.has(actor.link))previews.set(actor.link,phoneExample(actor.link==='example-return'))
    return previews.get(actor.link)(name,input,actor,options)
  }
  function privateMatch(actor){
    const key='matched-'+actor.id
    if(!files.has(key)){
      const state={now:data.now,log:[],sequence:0,receipts:{},approvals:{},tables:{}}
      const temporary={transaction:change=>store.transaction(current=>{
        for(const t of ['person','limits','role'])state.tables[t]=current.tables[t]??[]
        return change(state)
      },{readOnly:true})}
      const local=createActions({store:temporary,contracts,handlers:matchingActions(files)})
      files.set(key,(name,input,opts)=>local(name,input,actor,opts))
    }
    return files.get(key)
  }
  return {act:dispatch,allowed:act.allowed,privateMatch,store,handlers,files,...data}
}
function routeTool(route){
  if(route.tool==='shared')return route.key==='shared/log'?'parcels':'shared'
  if(route.tool==='setup')return 'access'
  return route.tool
}
function defaultPerson(route){
  if(route.tool==='merchant')return route.key==='merchant/first-day'?'halima':'joyce'
  if(route.tool==='pay')return /^pay\/(files|columns|claim|match|error-unreadable-file)$/.test(route.key)?'bilal':'peter'
  if(route.tool==='visits')return route.kind==='phone'?'liza':'carmela'
  if(route.tool==='plan')return /receive|count|stock/.test(route.key)?'nestor':'ramil'
  if(route.tool==='checks')return 'nadia'
  if(route.tool==='parcels'&&route.path.startsWith('/r/'))return 'brian'
  return 'farah'
}
async function run(){
  const [config,words,icons,paths,catalog,roles,card]=await Promise.all(
    ['config.json','words/en.json','ui/menu-icons.json','routes.json','contracts/actions.json','contracts/roles.json','contracts/rules.json'].map(json))
  const contracts={actions:catalog.actions,roles,card}
  const demo=config.demo
  if(config.labels)for(const nav of Object.values(words.nav))for(const item of nav)item[1]=config.labels[item[1]]??item[1]
  const app=demo?await demoClient(config,contracts):await (await import('./core/store-server.js')).serverClient(config,contracts)
  const routing=router(paths,demo)
  const action=name=>catalog.actions.find(a=>a.name===name)
  let revision=0,previousPath,returnRow
  const narrow=matchMedia('(max-width:1199px)')
  function focusPage(path=previousPath){
    const changed=previousPath&&previousPath!==path
    previousPath=path
    const detail=target.querySelector('.detail')
    const close=detail?.querySelector('button[aria-label=Close]')
    const active=document.activeElement
    for(const el of target.querySelectorAll('[data-covered]')){
      el.inert=false
      delete el.dataset.covered
    }
    if(close&&narrow.matches&&getComputedStyle(detail).position==='absolute'){
      if(!detail.contains(active)){
        returnRow=active.closest('[data-record]')?.dataset.record
        close.focus()
      }
      for(let node=detail;node!==target;node=node.parentElement){
        for(const el of node.parentElement.children){
          if(el!==node&&!el.inert){el.inert=true;el.dataset.covered=''}
        }
      }
    }else if(changed){
      returnRow=null
      const heading=target.querySelector('h1')
      if(heading){heading.tabIndex=-1;heading.focus({preventScroll:true})}
    }else if(!detail&&returnRow){
      target.querySelector(`[data-record="${CSS.escape(returnRow)}"]`)?.focus()
      returnRow=null
    }
  }
  narrow.addEventListener('change',()=>focusPage())
  const pinned=()=>sessionStorage.getItem('inhouse-person')
  function switchTool(id){
    if(demo)sessionStorage.removeItem('inhouse-person')
    const path=id==='access'&&!demo?'/access/people':firstPage[id]
    if(location.hash==='#'+path)refresh()
    else go(path)
  }
  async function refresh(){
    leaveTools()
    const generation=++revision
    for(const dialog of document.querySelectorAll('dialog[open]'))dialog.close()
    const route=routing.resolve(location.hash)
    if(!route){
      render(html`<main class="empty-page"><h1>That page isn’t here</h1><a href="#/log">Go to the log</a></main>`,target)
      return
    }
    const tool=routeTool(route)
    if(!demo&&!app.user&&!/^\/(?:r|v|q|o|c)\//.test(route.path)&&!route.path.startsWith('/sign-in')){
      go('/sign-in')
      return
    }
    if(demo&&route.seeing&&route.key==='parcels/bag')route.params.id='B-216'
    if(demo&&route.seeing&&route.key==='parcels/phone-hand-in-cash')route.params.token='example-return'
    if(demo&&route.seeing&&route.key==='parcels/phone-could-not-deliver')route.params.id='TC-60482'
    let user=app.user,actor={}
    if(demo){
      if(route.tool==='parcels'&&route.query.get('as')==='courier')sessionStorage.removeItem('inhouse-person')
      if(route.seeing&&route.key==='plan/confirm-write-off')route.person='Rosa Garcia'
      let chosen=route.seeing?app.directory.find(p=>p.name===route.person):app.directory.find(p=>p.id===pinned())
      if(!route.seeing&&['pay','plan','visits','checks'].includes(route.tool)&&chosen&&chosen.company!==app.directory.find(p=>p.id===defaultPerson(route)).company&&!route.query.has('company')){
        chosen=null
        sessionStorage.removeItem('inhouse-person')
      }
      user=chosen??app.directory.find(p=>p.id===defaultPerson(route))
      actor={id:user.id}
      if(route.tool==='merchant'&&!user.merchant){
        user=app.directory.find(p=>p.id==='joyce')
        actor.id=user.id
      }
      if(route.seeing&&['merchant/error-connection-dropped','merchant/confirm-placed'].includes(route.key))actor.scenario=route.key
      if(route.path.startsWith('/r/'))actor.link=route.params.token
      if(route.path.startsWith('/v/'))actor.link=route.params.token
      if(/^\/(?:o|c|q)\//.test(route.path))actor.link=route.params.token
      if(route.seeing&&!['shared','setup'].includes(route.tool)){
        if(route.tool==='merchant')sessionStorage.setItem('inhouse-person',user.id)
        else sessionStorage.removeItem('inhouse-person')
      }
    }
    if(!demo&&route.params.token)actor.link=route.params.token
    const firm=app.firms.find(f=>f.id===user?.company)??app.firms[0]
    if(demo&&['merchant','parcels'].includes(tool))firm.courier=(await app.act('parcels.public_page',{},actor)).result?.courier
    const ctx={config,demo,words,icons,route,firm,tool,contracts,action,user,actor,now:demo?demoTime:new Date().toISOString(),
      shopName:user?.shop_name??(user?.merchant==='pwani'?'Pwani Spices':'Mwezi Cosmetics'),upload:app.upload,readFile:app.readFile,
      directory:app.directory,files:app.files,tools:config.tools,refresh,switchTool,passkey:app.passkey,authenticate:app.authenticate,merchantSample:app.merchantSample,
      tryData:(path=firstPage[tool])=>{
        if(!demo){location.assign('trial/#'+path);return}
        sessionStorage.setItem('inhouse-first',tool)
        sessionStorage.removeItem('inhouse-person')
        go(path)
      },
      examples:demo&&(config.trial||sessionStorage.getItem('inhouse-first')===tool&&!route.key.endsWith('first-day')),
      endTrial:async()=>{
        sessionStorage.removeItem('inhouse-first')
        sessionStorage.removeItem('inhouse-person')
        if(config.trial){
          await app.store.clearAll()
          await resetOutbox()
          for(const k of Object.keys(localStorage))if(k.startsWith('inhouse-sheet.')&&k.endsWith('.demo'))localStorage.removeItem(k)
          location.replace('../#'+(firstPage[tool]??'/system-check'))
        }else go('/see/'+tool+'/first-day')
      },
      roleName:id=>roles.roles.find(r=>r.id===id)?.name??id,
      act:(name,input={},opts={})=>app.act(name,input,actor,opts),
      privateMatch:()=>app.privateMatch(actor),
      as:person=>{
        sessionStorage.setItem('inhouse-person',person.id)
        if(person.merchant)go('/m/today')
        else if(route.tool==='merchant')go('/parcels/orders')
        else if(route.seeing)go(route.path.includes(':')?firstPage[tool]??'/log':route.path)
        else refresh()
        notify('Now viewing as '+person.name)
      },
      reset:async()=>{await app.store.reset();await resetOutbox();app.files.clear();app.files.set('sample',structuredClone(app.sample));sessionStorage.removeItem('inhouse-person');for(const key of Object.keys(localStorage))if(key.startsWith('inhouse-sheet.')&&key.endsWith('.demo'))localStorage.removeItem(key);await refresh();notify('Started over with made-up data.')},
      signOut:async()=>{sessionStorage.removeItem('inhouse-first');if(!demo)await app.signOut();else sessionStorage.removeItem('inhouse-person');go('/sign-in')}
    }
    const extra=route.key==='shared/tool-menu'
    const view=extra?logPage:views[route.key]
    let body
    if(view)body=await view(ctx)
    else body=html`<main class="empty-page"><h1>That page isn’t here</h1><a href="#/log">Go to the log</a></main>`
    if(revision!==generation)return
    render(body,target)
    focusPage(location.hash.split('?')[0])
    ctx.afterShow?.()
    document.title=(target.querySelector('h1')?.textContent.trim()||'Tools')+' | '+words.brand
    if(extra)toolsMenu(ctx)
    else await pageTools(ctx,app.allowed)
  }
  window.addEventListener('hashchange',refresh)
  window.addEventListener('online',offline)
  window.addEventListener('online',()=>{if(/^#\/(?:r|v|q|o|c)\//.test(location.hash))refresh()})
  window.addEventListener('offline',offline)
  window.addEventListener('keydown',event=>{
    if(event.key==='/'&&!event.ctrlKey&&!event.altKey&&!event.metaKey&&!event.target.closest('input,textarea,select,[contenteditable]')&&!document.querySelector('dialog[open]')){
      const search=target.querySelector('input[type=search]')
      if(search){event.preventDefault();search.focus()}
    }
    if(event.key==='Escape'&&!document.querySelector('dialog[open]'))target.querySelector('.detail button[aria-label=Close]')?.click()
  })
  await refresh()
  if('serviceWorker' in navigator)navigator.serviceWorker.register('./sw.js',{scope:'./'}).catch(()=>notify('Offline files could not be saved. Stay connected.'))
}
run().catch(error=>{
  console.error(error)
  render(html`<main class="empty-page"><h1>Couldn’t open the page</h1><p>Check the connection and try again.</p>${button('Try again',()=>location.reload())}</main>`,target)
})

const decode=s=>{try{return decodeURIComponent(s)}catch{return ''}}
export const firstPage={parcels:'/parcels/orders',pay:'/pay/match',visits:'/visits/coverage',plan:'/plan/reorder',checks:'/checks/flagged/first',access:'/access/people/farah',merchant:'/m/today'}
const examples={id:'TC-60481',run:'R-118',hub:'kilimani',token:'example-run',number:'TC-60481',code:'sample-tracking-link-for-demo',name:'parcels.track',check:'first'}
const parts=path=>path.split('?')[0].split('/').filter(Boolean)
export function router(data,demo){
  const screens=data.map(([key,path,kind,actions,firm,person])=>({key,path,kind,actions,firm,person,tool:key.split('/')[0]}))
  const routes=screens.filter(s=>s.kind!=='state'&&s.kind!=='menu'&&!s.path.startsWith('/setup/in-your-assistant'))
    .sort((a,b)=>parts(b.path).filter(p=>!p.startsWith(':')).length-parts(a.path).filter(p=>!p.startsWith(':')).length)
  function resolve(hash){
    const raw=hash.replace(/^#/,'')||'/parcels/orders'
    const path=raw.split('?')[0],query=new URLSearchParams(raw.slice(path.length))
    const seeing=demo&&path.startsWith('/see/')
    if(seeing){
      const screen=screens.find(s=>s.key===path.slice(5))
      if(!screen)return null
      let params={...examples}
      if(screen.tool==='track'||screen.path.startsWith('/t/')){
        params=screen.path.includes(':number')?{number:examples.number}:screen.path.includes(':code')?
          {code:screen.key.endsWith('delivered')?'sample-delivered-link-for-demo':examples.code}:{}
      }
      if(screen.tool==='visits')params={token:'example-visit',id:screen.kind==='phone'?'jr':'regular'}
      if(screen.tool==='access')params={name:'parcels.plan_run',id:screen.key.includes('leaving')||screen.key.endsWith('confirm-close')?'imran-0':screen.key==='access/roles'?'hub_manager':screen.key==='access/reviews'?'q4':'rumana'}
      if(screen.tool==='checks')params={token:'example-question',id:screen.key==='checks/error-check-stopped'?'example-10':screen.key==='checks/decided'?'1168':'1184',check:'example-5'}
      if(screen.tool==='plan')params={token:screen.path.startsWith('/c/')?'example-count':screen.key.endsWith('coming')?'example-coming':'example-order',id:screen.key==='plan/receive'?'PO-2217':screen.key==='plan/confirm-write-off'?'count-gaps':'PO-2218'}
      if(screen.tool==='pay')params.id=screen.key==='pay/claim'?'claim-november':screen.path.startsWith('/pay/runs')?'week-50':'november'
      return {...screen,query,params,seeing:true}
    }
    if(path==='/access/people')return {...screens.find(s=>s.key==='access/people'),params:{},query,seeing:false}
    const requested=parts(path)
    const matches=[]
    for(const screen of routes){
      const candidate=parts(screen.path)
      const params={}
      if(candidate.length!==requested.length)continue
      const ok=candidate.every((part,i)=>{
        if(!part.startsWith(':'))return part===requested[i]
        params[part.slice(1)]=decode(requested[i])
        return !!params[part.slice(1)]
      })
      if(ok)matches.push({...screen,params,query,seeing:false})
    }
    if(!matches.length)return null
    if(query.has('assistant'))return matches.find(s=>s.key==='parcels/runs-assistant')??matches[0]
    if(path.startsWith('/t/')&&requested.length===2){
      const key=requested[1].length<22?'track/number-only':'track/one'
      return matches.find(s=>s.key===key)
    }
    if(query.has('n')&&path==='/t')return matches.find(s=>s.key==='track/many')
    if(matchMedia('(max-width:479px)').matches)return matches.find(s=>s.kind==='phone')??matches[0]
    return matches[0]
  }
  return {resolve,screens}
}
export function go(path){location.hash=path}
export function filters(changes){
  const [path,search]=location.hash.slice(1).split('?')
  const query=new URLSearchParams(search)
  for(const [k,v] of Object.entries(changes))v==null||v===''?query.delete(k):query.set(k,v)
  go(path+(query.size?'?'+query:''))
}

let database
function open(){
  if(!database)database=new Promise((resolve,reject)=>{
    const req=indexedDB.open('inhouse-outbox:'+location.pathname.replace(/index\.html$/,''),1)
    req.onupgradeneeded=()=>{
      req.result.createObjectStore('jobs',{keyPath:'seq',autoIncrement:true})
      req.result.createObjectStore('pages')
    }
    req.onsuccess=()=>resolve(req.result)
    req.onerror=()=>reject(req.error)
  })
  return database
}
async function request(name,mode,fn){
  const db=await open()
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(name,mode)
    const result=fn(tx.objectStore(name))
    tx.oncomplete=()=>resolve(result.result)
    tx.onabort=()=>reject(tx.error)
  })
}
export const savePage=(key,data)=>request('pages','readwrite',s=>s.put(data,key))
export const cachedPage=key=>request('pages','readonly',s=>s.get(key))
export const forgetPage=key=>request('pages','readwrite',s=>s.delete(key))
export async function resetOutbox(){
  await request('jobs','readwrite',s=>s.clear())
  await request('pages','readwrite',s=>s.clear())
}
export const waiting=async key=>(await request('jobs','readonly',s=>s.getAll())).filter(job=>job.key===key)
export async function enqueue(key,name,input,version){
  const job={key,name,input,once:crypto.randomUUID(),version}
  job.seq=await request('jobs','readwrite',s=>s.add(job))
  return job
}
export async function drain(ctx,key){
  async function submit(){
    if(!navigator.onLine)return {offline:true}
    let notice
    for(const item of await waiting(key)){
      let reply
      try{reply=await ctx.act(item.name,item.input,{once:item.once,seen_version:item.version})}
      catch{return {offline:true}}
      if(reply.code==='conflict'&&reply.review)notice=reply.say
      else if(!reply.ok)return reply
      await request('jobs','readwrite',s=>s.delete(item.seq))
    }
    return {ok:true,say:notice}
  }
  return navigator.locks?navigator.locks.request('inhouse-send-'+key,submit):submit()
}

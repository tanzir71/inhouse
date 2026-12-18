importScripts('./precache.js')
const prefix='inhouse:'+self.registration.scope+':'
const cacheName=prefix+self.assetRevision
const files=new Set(self.assets.map(p=>new URL(p,self.registration.scope).href))
self.addEventListener('install',event=>{
  event.waitUntil((async()=>{
    const cache=await caches.open(cacheName)
    await cache.addAll([...files].map(url=>new Request(url,{cache:'reload'})))
    await self.skipWaiting()
  })())
})
self.addEventListener('activate',event=>{
  event.waitUntil((async()=>{
    for(const key of await caches.keys())if(key.startsWith(prefix)&&key!==cacheName)await caches.delete(key)
    await self.clients.claim()
  })())
})
self.addEventListener('fetch',event=>{
  if(event.request.method!=='GET')return
  const url=new URL(event.request.url)
  url.hash=''
  if(url.href===self.registration.scope)url.pathname+='index.html'
  if(url.href===new URL('config.json',self.registration.scope).href&&!files.has(url.href)){
    event.respondWith((async()=>{
      const cache=await caches.open(cacheName)
      try{
        const config=await fetch(event.request)
        if(config.ok)await cache.put(url.href,config.clone())
        return config
      }catch{return await cache.match(url.href)??new Response(JSON.stringify({demo:false,tools:[]}),{headers:{'Content-Type':'application/json'}})}
    })())
    return
  }
  if(!files.has(url.href))return
  event.respondWith(caches.open(cacheName).then(async cache=>(await cache.match(url.href))??fetch(event.request)))
})

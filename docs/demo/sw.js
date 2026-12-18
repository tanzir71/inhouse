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
  if(url.href===self.registration.scope)url.pathname+='index.html'
  if(!files.has(url.href))return
  event.respondWith(caches.open(cacheName).then(async cache=>(await cache.match(url.href))??fetch(event.request)))
})

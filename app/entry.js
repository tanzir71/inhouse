import {readAsset} from './core/assets.js'
function tracking(){
  return /^#\/(?:t(?:$|[/?])|see\/(?:track\/|parcels\/phone-(?:track|pick-time)))/.test(location.hash)
}
const publicPage=tracking()
const linked=()=>/^#\/(?:r|v|q|o|c)\//.test(location.hash)
const initialLink=linked()
const styles=publicPage?['tokens.css','track/track.css']:['fonts/fonts.css','tokens.css','ui/base.css','app.css','tools/parcels/parcels.css','tools/parcels/dispatch.css','tools/parcels/labels.css','merchant/merchant.css','tools/pay/pay.css']
if(!publicPage)styles.push('tools/visits/visits.css','tools/plan/plan.css','tools/checks/checks.css','tools/access/access.css')
function style(file){
  return new Promise(resolve=>{
    const link=document.createElement('link')
    link.rel='stylesheet';link.href=file
    let retried=false
    link.onload=resolve
    link.onerror=()=>{
      if(retried||!navigator.onLine){resolve();return}
      retried=true
      link.removeAttribute('href')
      setTimeout(()=>{link.href=file},250)
    }
    document.head.append(link)
  })
}
window.addEventListener('hashchange',e=>{
  if(publicPage!==tracking()||initialLink!==linked()){
    e.stopImmediatePropagation()
    location.reload()
  }
})
if(!publicPage){
  const files=window.inhouseData=new Map()
  function request(file){
    if(files.has(file))return files.get(file)
    const response=readAsset(file)
    response.catch(()=>{})
    files.set(file,response)
    return response
  }
  request('config.json').then(async config=>{
    if(config.demo){
      const data=await request('data/seed.json')
      for(const [key] of data.chunks)request('data/'+key+'.json')
    }
  }).catch(()=>{})
  for(const name of ['words/en.json','ui/menu-icons.json','routes.json','contracts/actions.json','contracts/roles.json','contracts/rules.json'])request(name)
}
const script=document.createElement('script')
script.type='module'
script.src=publicPage?'track/public.js':'main.js'
script.onerror=()=>{
  const retry=document.createElement('button')
  retry.type='button'
  retry.textContent='Try again'
  retry.onclick=()=>location.reload()
  document.getElementById('app').replaceChildren('This page could not load. Check your connection. ',retry)
  retry.focus()
}
const ready=Promise.all(styles.map(style))
document.head.append(script)
await ready

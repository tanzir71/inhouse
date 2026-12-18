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
    link.onload=link.onerror=resolve
    document.head.append(link)
  })
}
window.addEventListener('hashchange',e=>{
  if(publicPage!==tracking()||initialLink!==linked()){
    e.stopImmediatePropagation()
    location.reload()
  }
})
await Promise.all(styles.map(style))
if(publicPage)await import('./track/public.js')
else await import('./main.js')

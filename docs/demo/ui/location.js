import {map} from './street-map.mjs'
import {nothing} from './view.js'

// Only the synthetic firms have a hand-drawn map. Coordinates from an installation
// must never be placed over these streets.
export function exampleLocation(ctx,kind='stop'){
  if(!ctx.demo)return nothing
  const el=document.createElement('div')
  const field=kind==='visit'
  el.className='location-example'
  el.setAttribute('role','img')
  el.setAttribute('aria-label',field?'Example shop and check-in area':'Example delivery stop')
  const shape=field?
    '<circle cx="160" cy="75" r="42" stroke="#236632" stroke-dasharray="4 3" fill="none"/><rect x="155" y="70" width="10" height="10" stroke="white" fill="#236632"/><circle cx="144" cy="88" r="4" fill="#282e2e" stroke="white"/>':
    '<polyline points="14,118 59,84 112,63 156,74 208,33 253,45 285,18" fill="none" stroke="white" stroke-width="7"/><polyline points="14,118 59,84 112,63 156,74 208,33 253,45 285,18" fill="none" stroke="#1d4f91" stroke-width="2.5"/><rect x="9" y="113" width="10" height="10" fill="#191d21"/><circle cx="285" cy="18" r="7" stroke="white" stroke-width="2" fill="#1d4f91"/>'
  el.innerHTML=map(320,145,shape,{seed:field?8:3,g:24})
  el.firstElementChild.setAttribute('preserveAspectRatio','xMidYMid slice')
  return el
}

import {html} from './view.js'
import {map} from './street-map.mjs'
const project=s=>{
  const lat=Math.min(85,Math.max(-85,s.lat))*Math.PI/180
  return [(s.lng+180)/360,(1-Math.asinh(Math.tan(lat))/Math.PI)/2]
}
const el=(type,style='',text='')=>{
  const node=document.createElement(type)
  node.className=style;node.textContent=text
  return node
}
class ShopMap extends HTMLElement{
  connectedCallback(){
    const {points,demo,tiles,open}=this.options
    const positions=points.map(project),xs=positions.map(p=>p[0]),ys=positions.map(p=>p[1])
    let zoom=15,x=(Math.min(...xs)+Math.max(...xs))/2,y=(Math.min(...ys)+Math.max(...ys))/2,initial=true
    const frame=el('div','tiles'),buttons=el('div','geo-controls'),label=el('small','',demo?'Made-up streets':tiles?.credit||'No map is set up')
    this.replaceChildren(frame,buttons,label)
    const scale=()=>256*2**zoom
    const draw=()=>{
      const w=this.clientWidth,h=this.clientHeight
      if(!w||!h)return
      if(initial){
        initial=false
        while(zoom>1&&(scale()*(Math.max(...xs)-Math.min(...xs))>w-80||scale()*(Math.max(...ys)-Math.min(...ys))>h-80))zoom--
      }
      const left=x*scale()-w/2,top=y*scale()-h/2
      frame.replaceChildren()
      if(demo)frame.innerHTML=map(w,h,'',{seed:7})
      if(!demo&&tiles?.url)for(let a=Math.floor(left/256);a*256<left+w;a++)for(let b=Math.floor(top/256);b*256<top+h;b++){
        if(a<0||b<0||a>=2**zoom||b>=2**zoom)continue
        const img=el('img');img.alt='';img.draggable=false;img.referrerPolicy='no-referrer'
        img.style.left=(a*256-left)+'px';img.style.top=(b*256-top)+'px'
        img.src=tiles.url.replace('{z}',zoom).replace('{x}',a).replace('{y}',b)
        img.onerror=()=>{label.textContent='Tile unavailable · '+tiles.credit}
        frame.append(img)
      }
      positions.forEach(([px,py],i)=>{
        const s=points[i],b=el('button','pin',String(i+1)+(!demo&&!tiles?.url?' · '+(s.address||s.name):''))
        b.title=s.name??s.address;b.setAttribute('aria-label',b.title)
        b.style.left=px*scale()-left+'px';b.style.top=py*scale()-top+'px'
        b.onclick=()=>open?.(s)
        frame.append(b)
      })
    }
    for(const [name,step] of [['+',1],['−',-1],['Fit',0]]){
      const b=el('button','bt',name)
      b.onclick=()=>{zoom=Math.max(1,Math.min(19,zoom+step));if(!step){zoom=15;x=(Math.min(...xs)+Math.max(...xs))/2;y=(Math.min(...ys)+Math.max(...ys))/2;initial=true}draw()}
      buttons.append(b)
    }
    let drag
    this.onpointerdown=e=>{if(!e.target.closest('button')){this.setPointerCapture(e.pointerId);drag=[e.clientX,e.clientY,x,y]}}
    this.onpointermove=e=>{
      if(!drag)return
      frame.style.transform='translate('+(e.clientX-drag[0])+'px,'+(e.clientY-drag[1])+'px)'
    }
    this.onpointerup=this.onpointercancel=e=>{
      if(!drag)return
      x=drag[2]-(e.clientX-drag[0])/scale();y=drag[3]-(e.clientY-drag[1])/scale()
      drag=null;frame.style.transform='';draw()
    }
    this.observer=new ResizeObserver(draw);this.observer.observe(this)
  }
  disconnectedCallback(){this.observer?.disconnect()}
}
customElements.define('shop-map',ShopMap)
export function stopMap(ctx,stops,open){
  const points=stops.filter(s=>Number.isFinite(s.lat)&&Number.isFinite(s.lng))
  if(!points.length)return html`<p class="empty">No stops have coordinates yet.</p>`
  const node=document.createElement('shop-map')
  node.className='geo-view';node.options={points,demo:ctx.demo,tiles:ctx.firm.tiles,open}
  return node
}

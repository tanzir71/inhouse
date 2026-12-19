import {html,nothing,render,button,notify} from '../ui/view.js'
import {dialog} from '../ui/dialog.js'

async function readLogo(file){
  if(!file||!['image/webp','image/png','image/jpeg'].includes(file.type)||file.size>10485760)
    throw Error('Choose a PNG, JPEG or WebP logo up to 10 MB.')
  const bitmap=await createImageBitmap(file).catch(()=>{throw Error('Choose a picture that opens on this device.')})
  const canvas=document.createElement('canvas')
  const ratio=Math.min(1,256/Math.max(bitmap.width,bitmap.height))
  canvas.width=Math.max(1,Math.round(bitmap.width*ratio))
  canvas.height=Math.max(1,Math.round(bitmap.height*ratio))
  canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height)
  bitmap.close()
  return canvas.toDataURL('image/webp',.9)
}

export function identityEditor(page){
  let preview=page.logo,selected=null,remove=false,revision=0
  const sample=(name,colour,logo)=>html`<div class="shop-person">
    ${logo?html`<img src=${logo} alt="" width="38" height="38" style="object-fit:contain">`:
      html`<span class="shop-logo" style=${'background:'+colour}>${name?.[0]}</span>`}
    <b style="overflow-wrap:anywhere">${name}</b></div>`
  function paint(form){
    const d=new FormData(form)
    form.querySelector('[data-saved-mark]').hidden=true
    render(sample(d.get('name'),d.get('colour'),preview),form.querySelector('[data-identity]'))
    const caption=form.querySelector('[data-caption]')
    if(caption){caption.querySelector('span').hidden=true;caption.querySelector('output').textContent=d.get('line')}
    const swatch=form.querySelector('[data-swatch]')
    if(swatch)swatch.style.background=d.get('colour')
  }
  async function change(e){
    const form=e.target.form
    if(e.target.name!=='mark'){paint(form);return}
    const file=e.target.files[0],id=++revision
    if(!file){preview=page.logo;selected=null;remove=false;paint(form);return}
    try{
      const url=await readLogo(file)
      if(id!==revision)return
      preview=url
      selected=file
      remove=false
      paint(form)
    }catch(err){
      if(id!==revision)return
      e.target.value=''
      selected=null
      preview=page.logo
      remove=false
      paint(form)
      notify(err.message)
    }
  }
  function clear(e){
    const form=e.currentTarget.closest('form')
    revision++
    preview=selected=null
    remove=true
    form.elements.mark.value=''
    paint(form)
  }
  async function save(ctx,action,input,form){
    const options={}
    if(remove)input.remove_logo=true
    if(form.elements.mark.files.length){
      if(selected!==form.elements.mark.files[0])throw Error('Wait for your logo to appear in the preview.')
      if(ctx.demo){
        input.logo=crypto.randomUUID()
        options.mark=preview
      }else input.logo=await ctx.upload(selected,action==='parcels.set_shop_page'?'brand':'courier')
    }
    return ctx.act(action,input,options)
  }
  return {save,change,
    preview:html`<div data-saved-mark>${sample(page.name,page.colour,page.logo)}</div><div data-identity></div>`,
    fields:html`<label class="field">Public logo<input name="mark" type="file" accept="image/png,image/jpeg,image/webp" @change=${change}></label>
      ${button('Remove logo',clear,'s n')}
      <label class="field">Name<input name="name" maxlength="60" .value=${page.name} @input=${change} required></label>
      <label class="field">Colour of buttons<input type="color" name="colour" @input=${change} .value=${page.colour||'#1d4f91'}></label>
      <label class="field">Public phone number<input type="tel" name="phone" maxlength="26" .value=${page.phone??''}></label>`}
}
export async function courierIdentity(ctx){
  const editor=identityEditor(ctx.firm.courier??{name:ctx.firm.name})
  const reply=await dialog({title:'Courier identity',yes:'Save identity',
    body:html`<p>These details appear on merchant pages and on tracking pages without shop branding.</p>
      ${editor.preview}${editor.fields}
      <label class="field">Mobile money number for advance payments (optional)<input type="tel" name="mobile_money" .value=${ctx.firm.courier?.mobile_money??''}></label>
      <p>Customers use their parcel number as the reference. Staff confirm receipt on the parcel page.</p>`,
    submit:(d,form)=>editor.save(ctx,'parcels.set_courier_page',{name:d.get('name'),colour:d.get('colour'),phone:d.get('phone'),mobile_money:d.get('mobile_money')},form)})
  if(reply?.ok){ctx.firm.courier=reply.result;notify('Courier identity saved.');ctx.refresh()}
}

export function deliveries(ctx,connection){
  const events=connection.deliveries??[]
  const timestamp=value=>new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',hour:'numeric',minute:'2-digit',timeZone:ctx.firm.zone??'Africa/Nairobi'}).format(new Date(value))
  return html`<details class="shop-events" ?open=${!!connection.on}>
    <summary>${connection.url} · ${connection.on?'On':'Off'}</summary>
    ${events.length?events.map(event=>{
      const {arrived_at,gave_up_at,tries,next_at}=event
      const status=arrived_at?'Delivered':gave_up_at?'Stopped':!connection.on?'Paused':tries?'Retrying':'Queued'
      const at=arrived_at||gave_up_at||(connection.on&&next_at)
      return html`<div class="shop-lane"><div><b>${event.code} · ${String(event.event??'Update').replaceAll('_',' ')}</b>
        <small>${tries} ${tries===1?'attempt':'attempts'}${at?' · '+(!arrived_at&&!gave_up_at?'next ':'')+timestamp(at):''}</small></div>
        <span>${status}</span></div>`
    }):html`<p>No parcel updates yet.</p>`}
    ${events.some(r=>r.gave_up_at)?html`<p>Retries stopped after a day. Check the address and signing key with your site administrator.</p>`:nothing}
    ${ctx.demo?html`<small>Example updates only. Nothing was sent.</small>`:nothing}</details>`
}

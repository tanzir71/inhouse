import {html,button} from './view.js'
import {dialog} from './dialog.js'
export async function camera(){
  if(!navigator.mediaDevices?.getUserMedia)throw Error('Open this page over HTTPS on a phone with a camera.')
  const stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:1600}}})
  try{
    const video=document.createElement('video')
    video.muted=true;video.playsInline=true;video.autoplay=true;video.srcObject=stream
    video.style.cssText='display:block;width:100%;max-height:56dvh;background:#111'
    return await dialog({title:'Take a photo',body:video,yes:'Take photo',submit:async()=>{
      const scale=Math.min(1,1600/Math.max(video.videoWidth,video.videoHeight))
      if(!video.videoWidth)throw Error('Wait for the camera.')
      const canvas=document.createElement('canvas')
      canvas.width=Math.round(video.videoWidth*scale);canvas.height=Math.round(video.videoHeight*scale)
      canvas.getContext('2d').drawImage(video,0,0,canvas.width,canvas.height)
      return new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('Take the photo again.')),'image/jpeg',.85))
    }})
  }finally{for(const track of stream.getTracks())track.stop()}
}
export async function photoPrint(blob){
  const bitmap=await createImageBitmap(blob)
  const canvas=document.createElement('canvas')
  canvas.width=9;canvas.height=8
  const g=canvas.getContext('2d')
  g.imageSmoothingQuality='high'
  g.drawImage(bitmap,0,0,9,8);bitmap.close()
  const p=g.getImageData(0,0,9,8).data
  const light=i=>p[i*4]*299+p[i*4+1]*587+p[i*4+2]*114
  let v=0n
  for(let y=0;y<8;y++)for(let x=0;x<8;x++){
    const i=y*9+x
    v=(v<<1n)+BigInt(light(i)>light(i+1))
  }
  return v.toString(16).padStart(16,'0')
}
export function marker(src,marks,onUpdate,tag=()=>'Our strips'){
  const area=document.createElement('div')
  area.className='photo-marks'
  const image=document.createElement('img')
  image.src=src;image.alt='Display at the shop. Tap each item to add a mark.'
  area.append(image)
  // These three areas were identified by hand on the example shop photo.
  if(src==='data/photos/photo-01.jpg'){
    area.classList.add('sample-display')
    for(const [label,name] of [['Our sachets','sachets'],['Our rack','rack'],['Rival sachets','others']]){
      const box=document.createElement('span')
      box.className='product-area '+name
      const title=document.createElement('span')
      title.textContent=label
      box.append(title)
      area.append(box)
    }
    const toggle=document.createElement('button')
    toggle.type='button'
    toggle.className='mark-mode'
    toggle.textContent='Edit marks'
    toggle.addEventListener('click',()=>{
      const zones=area.classList.toggle('sample-display')
      toggle.textContent=zones?'Edit marks':'Show areas'
    })
    area.append(toggle)
  }
  function draw(){
    area.querySelectorAll('button[data-tag]').forEach(b=>b.remove())
    marks.forEach((m,i)=>{
      const b=document.createElement('button')
      b.type='button';b.title='Remove '+m.tag+' '+(i+1);b.setAttribute('aria-label',b.title)
      b.dataset.tag=m.tag;b.style.left=(m.x*100)+'%';b.style.top=(m.y*100)+'%'
      b.addEventListener('click',()=>{marks.splice(i,1);draw();onUpdate(marks,m.tag)})
      area.append(b)
    })
  }
  image.addEventListener('click',e=>{
    if(area.classList.contains('sample-display'))area.querySelector('.mark-mode').click()
    const r=image.getBoundingClientRect()
    marks.push({tag:tag(),x:(e.clientX-r.left)/r.width,y:(e.clientY-r.top)/r.height})
    draw();onUpdate(marks,marks.at(-1).tag)
  })
  draw()
  return area
}

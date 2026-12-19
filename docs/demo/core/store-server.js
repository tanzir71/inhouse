import {go} from '../router.js'
import {cachedPage,savePage,forgetPage} from './outbox.js'

function number(data){
  const phone=String(data.get('phone')??'').replace(/[\s()-]/g,'')
  return phone.startsWith('+')?phone:String(data.get('prefix'))+phone.replace(/^0/,'')
}
function encodeSheet(rows){
  return rows.map(row=>row.map(cell=>'"'+String(cell??'').replaceAll('"','""')+'"').join(',')).join('\r\n')
}
const fileFields={file:'orders',file_id:'orders',orders_file:'statement',statement_file:'statement',orders:'statement',statement:'statement'}
export async function serverClient(config,contracts,tracking=false){
  const files=new Map()
  const anonymous=tracking||/^#\/(?:r|v|q|o|c)\//.test(location.hash)
  const credentials=anonymous?'omit':'same-origin'
  const context=async(query='',mode=credentials)=>{
    const response=await fetch('api/context'+query,{credentials:mode,cache:'no-store'})
    const data=await response.json()
    if(!data.ok)throw Error(data.say)
    return data
  }
  let init
  try{
    init=await context()
    if(anonymous&&!tracking)await savePage('visitor-company',{firms:init.firms})
  }catch(error){
    if(!anonymous||tracking)throw error
    init=await cachedPage('visitor-company')
    if(!init)throw error
  }
  const client={...init,files,directory:[],act,authenticate,signOut,upload,passkey:(step,data={})=>post('passkey/'+step,data),
    branding:async slug=>(await act('parcels.public_page',{shop:slug},{})).result?.shop,
    readFile:async(id,link)=>{
      const response=await fetch('api/file/'+encodeURIComponent(id),{credentials:link?'omit':credentials,headers:link?{'X-Inhouse-Link':link}:{}})
      if(!response.ok)throw Error('The file is no longer available.')
      return response.blob()
    }}
  // A link opened from a staff tab has its own anonymous CSRF binding.
  // Keep the staff session intact when following the link or returning.
  let linkCsrf
  async function post(path,body,link,retry=true){
    const separate=link&&!anonymous
    if(separate)linkCsrf??=(await context('','omit')).csrf
    else client.csrf??=(await context()).csrf
    const form=body instanceof FormData
    const headers={'X-Inhouse-CSRF':separate?linkCsrf:client.csrf}
    if(link)headers['X-Inhouse-Link']=link
    if(!form)headers['Content-Type']='application/json'
    const res=await fetch('api/'+path,{method:'POST',headers,body:form?body:JSON.stringify(body),credentials:link?'omit':credentials,cache:'no-store'})
    const answer=await res.json()
    if(retry&&res.status===403&&answer.say==='Open the page again before sending.'){
      if(separate){
        linkCsrf=null
        return post(path,body,link,false)
      }
      const current=await context()
      if((current.user?.id??null)===(client.user?.id??null)){
        client.csrf=current.csrf
        return post(path,body,link,false)
      }
      return {ok:false,code:'not_allowed',say:'The signed-in account changed. Reopen this page.'}
    }
    if(answer.code==='not_allowed'&&answer.say?.startsWith('Sign in again')&&!anonymous){
      client.user=null
      go('/sign-in')
    }
    return answer
  }
  async function upload(file,purpose,link){
    const form=new FormData()
    form.append('file',file,file.name??'photo.jpg')
    form.append('purpose',purpose)
    const answer=await post('upload',form,link)
    if(!answer.ok)throw Object.assign(Error(answer.say),{reply:answer})
    return answer.result.id
  }
  async function act(name,args={},actor={},options={}){
    const input={...args}
    if(input.hub==='kilimani'&&client.firms[0]?.default_place)input.hub=client.firms[0].default_place
    for(const [field,defaultPurpose] of Object.entries(fileFields)){
      const ref=input[field]
      if(!ref||typeof ref!=='string'||!files.has(ref))continue
      const purpose=name.startsWith('checks.')?'checks':name.startsWith('pay.')?'statement':defaultPurpose
      const contents=encodeSheet(files.get(ref))
      const cached=files.get(ref+':server')
      if(cached?.contents!==contents){
        const file=new File([contents],'orders.csv',{type:'text/csv'})
        files.set(ref+':server',{contents,id:await upload(file,purpose,actor.link)})
      }
      input[field]=files.get(ref+':server').id
    }
    const photoId=input.photo
    const photographs=[]
    if(name==='visits.save_visit'&&input.photos){
      input.photos=await Promise.all(input.photos.map(async item=>{
        const blob=await cachedPage('photo:'+item.file)
        if(!blob)return item
        const field='upload:'+item.file
        const file=await cachedPage(field)??await upload(blob,'visit',actor.link)
        await savePage(field,file)
        photographs.push(item.file)
        return {...item,file}
      }))
    }
    if(photoId){
      const photo=await cachedPage('photo:'+photoId)
      if(photo){
        const key='upload:'+photoId
        const purpose=name==='checks.answer'?'answer':name.startsWith('visits.')?'visit':name==='plan.receive'?'receipt':name.startsWith('plan.')?'count':name==='parcels.scan'?'scan':'delivery'
        input.photo=await cachedPage(key)??await upload(photo,purpose,actor.link)
        await savePage(key,input.photo)
      }
    }
    const {queued,...requestOptions}=options
    const reply=await post('act',{action:name,input,...requestOptions},actor.link)
    if(queued)return reply
    if(reply.ok&&!options.dry_run)for(const id of photographs){
      await forgetPage('photo:'+id);await forgetPage('upload:'+id)
    }
    if(reply.ok&&photoId&&!options.dry_run){await forgetPage('photo:'+photoId);await forgetPage('upload:'+photoId)}
    return reply
  }
  async function authenticate(data){
    const password=data.get('password')
    if(!data.has('code')&&!password){
      const phone=number(data)
      const result=await post('send',{phone})
      if(result.ok){sessionStorage.setItem('inhouse-login-phone',phone);go('/sign-in/code')}
      return result
    }
    const body=password?{phone:number(data),...data.get('replacement')?{starter:password,replacement:data.get('replacement')}:{password}}:
      {phone:sessionStorage.getItem('inhouse-login-phone'),code:data.get('code')}
    const result=await post('sign-in',{...body,shared:data.has('shared')})
    if(result.ok){
      sessionStorage.removeItem('inhouse-login-phone')
      Object.assign(client,await context())
      go(client.user?.merchant?'/m/today':client.user?.role==='owner'?'/system-check':'/parcels/orders')
    }
    return result
  }
  async function signOut(){
    const reply=await post('sign-out',{})
    if(reply.ok){
      files.clear()
      for(const key of Object.keys(sessionStorage))if(key.startsWith('inhouse-'))sessionStorage.removeItem(key)
      for(const key of Object.keys(localStorage))if(key.startsWith('inhouse-sheet.')&&key.endsWith('.server'))localStorage.removeItem(key)
      client.user=null
      Object.assign(client,await context())
    }
  }
  return client
}

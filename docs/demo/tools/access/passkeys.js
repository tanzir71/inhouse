import {html,button,notify,line} from '../../ui/view.js'
import {dialog,confirmAction} from '../../ui/dialog.js'
const binary=s=>Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0))
const encode=a=>btoa(String.fromCharCode(...new Uint8Array(a))).replaceAll('+','-').replaceAll('/','_').replaceAll('=','')
export async function usePasskey(ctx,create=false){
  if(!window.PublicKeyCredential||!navigator.credentials)return notify('This browser does not support passkeys.')
  try{
    const start=await ctx.passkey(create?'register':'login')
    if(!start.ok)return notify(start.say)
    const options=start.options,challenge=options.challenge
    options.challenge=binary(challenge)
    if(create){
      options.user.id=binary(options.user.id)
      for(const key of options.excludeCredentials)key.id=binary(key.id)
    }
    const credential=await navigator.credentials[create?'create':'get']({publicKey:options})
    const response=credential.response
    const data={type:credential.type,id:encode(credential.rawId),challenge,clientDataJSON:encode(response.clientDataJSON)}
    for(const key of create?['attestationObject']:['signature','authenticatorData','userHandle'])data[key]=encode(response[key])
    if(!create)data.shared=!!document.querySelector('[name=shared]')?.checked
    const result=await ctx.passkey(create?'save':'verify',data)
    if(!result.ok)return notify(result.say)
    if(create)notify('Passkey added.')
    else{location.hash='/parcels/orders';location.reload()}
  }catch{notify('The passkey was not accepted. Use a phone code or try again.')}
}
export async function passkeySettings(ctx){
  if(!ctx.config.passkeys)return notify('Passkeys are off for this installation.')
  const res=await ctx.passkey('list')
  if(!res.ok)return notify(res.say)
  dialog({title:'Your passkeys',body:close=>html`
    <p>Use a device you control. Anyone who can unlock it may be able to sign in.</p>
    ${res.keys.map(r=>line('Added '+r.made_at.slice(0,10),button('Remove',async()=>{
      if(!await confirmAction('Remove this passkey?','Keep another way to sign in.','Remove'))return
      const answer=await ctx.passkey('remove',{id:r.id})
      if(!answer.ok)return notify(answer.say)
      close();passkeySettings(ctx)
    },'s')))}
    ${button('Add a passkey',async()=>{close();await usePasskey(ctx,true)},'p')}`})
}

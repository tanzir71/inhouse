export async function can(person,action,{place,amount=0,record={}}={}){
  try{
    const url=new URL(process.env.INHOUSE_URL)
    const token=process.env.INHOUSE_APP_KEY
    if(!token||url.protocol!=='https:'||url.username||url.password||url.search||url.hash)return false
    url.pathname=url.pathname.replace(/\/?$/,'/')+'api/can'
    const log_only=process.env.INHOUSE_LOG_ONLY==='1'
    const reply=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
      redirect:'error',signal:AbortSignal.timeout(3000),body:JSON.stringify({person,action,place,amount,record,log_only})})
    if(!reply.ok)return false
    const result=await reply.json()
    return result?.ok===true&&typeof result.allowed==='boolean'&&(result.allowed||log_only&&result.log_only===true)
  }catch{return false}
}

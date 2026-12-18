import {createServer} from 'node:https'
import {once} from 'node:events'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'

const run=promisify(execFile)
export async function verifyClients(base,folder,credentials,revoke,additional=[],scratch=folder){
  const cert=path.join(scratch,'test.pem')
  const key=path.join(scratch,'test.key')
  const conf=path.join(scratch,'test.cnf')
  fs.writeFileSync(conf,'[req]\ndistinguished_name = name\nx509_extensions=extensions\n[name]\n[extensions]\nsubjectAltName=IP:127.0.0.1\nbasicConstraints=critical,CA:TRUE\n')
  const openssl=process.env.OPENSSL_CLI||'openssl'
  await run(openssl,['req','-newkey','rsa:2048','-nodes','-keyout',key,'-x509','-days','1','-out',cert,'-subj','/CN=127.0.0.1','-config',conf],{windowsHide:true})
  // Local TLS endpoint forwards only permission checks to this test installation.
  const endpoint=createServer({cert:fs.readFileSync(cert),key:fs.readFileSync(key)},async(req,res)=>{
    if(req.url!=='/api/can'||req.method!=='POST'){res.writeHead(404);res.end();return}
    try{
      const chunks=[]
      for await(const part of req)chunks.push(part)
      const answer=await fetch(base+'api/can',{method:'POST',body:Buffer.concat(chunks),headers:{'Content-Type':'application/json',authorization:req.headers.authorization}})
      res.writeHead(answer.status,{'Content-Type':'application/json'})
      res.end(await answer.text())
    }catch{res.writeHead(500);res.end()}
  })
  endpoint.listen(0,'127.0.0.1')
  await once(endpoint,'listening')
  try{
    const env={...process.env,INHOUSE_URL:'https://127.0.0.1:'+endpoint.address().port,INHOUSE_APP_KEY:credentials.secret,
      INHOUSE_PERSON:credentials.person,NODE_EXTRA_CA_CERTS:cert,SSL_CERT_FILE:cert}
    const clients=[
      ['Node',process.execPath,['--input-type=module','-e',`import {can} from './clients/inhouse.mjs';const p=process.env.INHOUSE_PERSON; console.log(JSON.stringify([await can(p,'parcels.list_orders'),await can(p,'pay.approve_run',{record:{made_by:p}})]))`]],
      ...additional,
      ['Python',process.env.PYTHON||'python',['-B','-c',`import os,json;from clients.inhouse import can;p=os.environ["INHOUSE_PERSON"];print(json.dumps([can(p,"parcels.list_orders"),can(p,"pay.approve_run",record={"made_by":p})]))`]]
    ]
    for(const mode of ['enforce','observe','revoked']){
      if(mode==='revoked')await revoke()
      for(const [label,program,args] of clients){
        const result=await run(program,args,{cwd:folder,env:{...env,INHOUSE_LOG_ONLY:mode==='observe'?'1':'0'},timeout:12000,windowsHide:true})
        assert.deepEqual(JSON.parse(result.stdout),[mode!=='revoked',mode==='observe'],label+' '+mode)
      }
    }
  }finally{endpoint.close()}
}

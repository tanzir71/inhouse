import {createServer} from 'node:https'
import {once} from 'node:events'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'

const run=promisify(execFile)
export async function testClients(base,folder,php){
  const credentials=JSON.parse(php(['-r',String.raw`namespace Inhouse;
    require 'server/lib/bootstrap.php';
    $db=new Database('server/data');
    $owner=$db->setting('owner');
    $res=act($db,'access.connect_app',['name'=>'Permission tests','actions'=>['parcels.list_orders','pay.approve_run']],['internal_person'=>$owner],['confirm'=>true]);
    if(!$res['ok'])exit(1);
    echo encode(['person'=>$owner]+$res['result']);`]))
  const cert=path.join(folder,'test.pem')
  const key=path.join(folder,'test.key')
  const conf=path.join(folder,'test.cnf')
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
      ['PHP','php',['-d','curl.cainfo='+cert,'-r',String.raw`namespace InhouseClient; require 'clients/inhouse.php'; $p=getenv('INHOUSE_PERSON');echo json_encode([can($p,'parcels.list_orders'),can($p,'pay.approve_run',['record'=>['made_by'=>$p]])]);`]],
      ['Python',process.env.PYTHON||'python',['-B','-c',`import os,json;from clients.inhouse import can;p=os.environ["INHOUSE_PERSON"];print(json.dumps([can(p,"parcels.list_orders"),can(p,"pay.approve_run",record={"made_by":p})]))`]]
    ]
    for(const mode of ['enforce','observe','revoked']){
      if(mode==='revoked')php(['-r',String.raw`namespace Inhouse;require 'server/lib/bootstrap.php';$db=new Database('server/data');
        $r=act($db,'access.stop_app',['app'=>$argv[1]],['internal_person'=>$db->setting('owner')],['confirm'=>true]);if(!$r['ok'])exit(1);`,credentials.id])
      for(const [label,program,args] of clients){
        const result=await run(program,args,{cwd:folder,env:{...env,INHOUSE_LOG_ONLY:mode==='observe'?'1':'0'},timeout:12000,windowsHide:true})
        assert.deepEqual(JSON.parse(result.stdout),[mode!=='revoked',mode==='observe'],label+' '+mode)
      }
    }
  }finally{endpoint.close()}
}

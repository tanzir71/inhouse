import fs from 'node:fs'
import {createHash} from 'node:crypto'
import {deflateRawSync} from 'node:zlib'

const sha256=b=>createHash('sha256').update(b).digest('hex')
const table=Uint32Array.from({length:256},(_,i)=>{
  for(let n=0;n<8;n++)i=(i>>>1)^((i&1)?0xedb88320:0)
  return i
})
function crc32(bytes){
  let c=0xffffffff
  for(const b of bytes)c=table[(c^b)&255]^(c>>>8)
  return (c^0xffffffff)>>>0
}
function header(...values){
  return Buffer.concat(values.map(v=>{
    const b=Buffer.alloc(Array.isArray(v)?4:2)
    if(b.length===4)b.writeUInt32LE(v[0])
    else b.writeUInt16LE(v)
    return b
  }))
}
// Fixed timestamp, sorted UTF-8 names, no host-specific attributes and no credentials.
function archive(files){
  const body=[],directory=[]
  let offset=0
  for(const [file,data] of files){
    const name=Buffer.from(file)
    const compressed=deflateRawSync(data,{level:9})
    const common=header(20,0x800,8,0,33,[crc32(data)],[compressed.length],[data.length],name.length,0)
    const local=Buffer.concat([header([0x04034b50]),common,name,compressed])
    const entry=Buffer.concat([header([0x02014b50],20),common,header(0,0,0,[0],[offset]),name])
    body.push(local)
    directory.push(entry)
    offset+=local.length
  }
  const index=Buffer.concat(directory)
  return Buffer.concat([...body,index,header([0x06054b50],0,0,files.size,files.size,[index.length],[offset],0)])
}
export function release(demo,version,startup=false){
  if(!/^\d+\.\d+\.\d+$/.test(version))throw Error('Choose a numeric release version')
  const pack=new Map()
  const read=p=>pack.set(p,fs.readFileSync(p))
  function include(folder,pattern){
    for(const item of fs.readdirSync(folder,{withFileTypes:true})){
      const file=folder+'/'+item.name
      if(item.isDirectory()&&file!=='server/data'&&file!=='app/demo')include(file,pattern)
      if(item.isFile()&&pattern.test(file))read(file)
    }
  }
  include('app',/\.(?:m?js|html|css|woff2|txt|svg|webmanifest|json)$/)
  if(startup){
    include('contracts',/\.(?:sql|json)$/)
    include('server',/(?:\.php|\.sql|\/\.htaccess|\/inhouse)$/)
    include('clients',/\.(?:md|m?js|php|py)$/)
    for(const p of ['server/data/.gitkeep','.htaccess','LICENSE','NOTICE','SETUP.md','SECURITY.md','ASSISTANTS.md','USECASES.md','SYSTEM-CHECK.md'])read(p)
    pack.set('SETUP.md',fs.readFileSync('server/STARTUP.md'))
    pack.set('ASSISTANTS.md',Buffer.from(pack.get('ASSISTANTS.md').toString().replaceAll('node out/enterprise/main.js','php server/inhouse')))
    pack.set('app/tools/shared/setup.js',Buffer.from(pack.get('app/tools/shared/setup.js').toString().replaceAll('node out/enterprise/main.js','php server/inhouse').replaceAll('PostgreSQL','SQLite')))
  }else{
    if(!fs.existsSync('out/enterprise/main.js'))throw Error('Run npm run build:server before packaging.')
    include('out/enterprise',/\.js$/)
    include('out/app',/\.js$/)
    include('contracts',/\.json$/)
    include('enterprise/migrations',/\.sql$/)
    include('clients',/\.(?:md|m?js|py)$/)
    include('deploy',/\.sql$/)
    for(const p of ['package.json','package-lock.json','Dockerfile','.dockerignore','compose.yaml','LICENSE','NOTICE','SETUP.md','SECURITY.md','ASSISTANTS.md','USECASES.md','SYSTEM-CHECK.md'])read(p)
  }
  for(const [path,bytes] of demo){
    if(path.startsWith('demo/data/'))pack.set('examples/'+path.slice(5),bytes)
  }
  pack.set('examples/config.json',Buffer.from(JSON.stringify({...JSON.parse(demo.get('demo/config.json')),trial:true})))
  pack.set('examples/precache.js',demo.get('demo/precache.js'))
  const assets=[...pack.keys()].filter(f=>(f.startsWith('app/')&&!f.endsWith('.txt')&&!f.endsWith('/sw.js'))||/^contracts\/(?:actions|roles|rules)\.json$/.test(f)).sort()
  const revision=sha256(assets.map(f=>f+sha256(pack.get(f))).join('\n')).slice(0,20)
  pack.set('app/precache.js',Buffer.from('self.assetRevision='+JSON.stringify(revision)+';\nself.assets='+JSON.stringify(assets.map(f=>f.replace(/^app\//,'')))+';\n'))
  const files=new Map([...pack.keys()].sort().map(name=>[name,pack.get(name)]))
  files.set('SHA256SUMS',Buffer.from([...files].map(([name,b])=>sha256(b)+'  '+name+'\n').join('')))
  if(!startup){
    const directory='release/enterprise'
    // Update only generated files. A local trial may have its own private directory.
    for(const [path,bytes] of files){
      fs.mkdirSync(directory+'/'+path.slice(0,path.lastIndexOf('/')+1),{recursive:true})
      fs.writeFileSync(directory+'/'+path,bytes)
    }
  }
  const name=(startup?'inhouse-startup-':'inhouse-')+version+'.zip',bytes=archive(files)
  fs.mkdirSync('release',{recursive:true})
  fs.writeFileSync('release/'+name,bytes)
  fs.writeFileSync('release/'+name+'.sha256',sha256(bytes)+'  '+name+'\n')
  fs.writeFileSync(startup?'release/STARTUP-SHA256SUMS':'release/SHA256SUMS',files.get('SHA256SUMS'))
}

import fs from 'node:fs'
import {release} from './release.mjs'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {pages} from '../site/pages.mjs'
import {seed} from '../app/demo/seed.mjs'
import {trackingData} from '../app/demo/tracking.mjs'

process.chdir(fileURLToPath(new URL('../', import.meta.url)))
const files = new Map()
const json = file => JSON.parse(fs.readFileSync(file, 'utf8'))
const status = json('site/status.json')
function write(name, data) {
  if (path.isAbsolute(name) || name.split(/[\\/]/).includes('..')) throw Error(name)
  files.set(name, Buffer.from(data))
}
function copy(src, dest, include=()=>true) {
  for (const dirent of fs.readdirSync(src, {withFileTypes:true})) {
    const from = src + '/' + dirent.name, to = dest + '/' + dirent.name
    if (!include(from)) continue
    if (dirent.isDirectory()) copy(from, to, include)
    if (dirent.isFile()) write(to, fs.readFileSync(from))
  }
}
write('.nojekyll', '')
copy('app/fonts', 'fonts')
pages({status, write, copy, json})
copy('app','demo',file=>file!=='app/demo')
copy('app/demo/photos','demo/data/photos')
for(const file of ['actions','roles','rules'])write('demo/contracts/'+file+'.json',fs.readFileSync('contracts/'+file+'.json'))
const {paySample,...examples}=seed()
write('demo/data/noor.json',JSON.stringify(paySample))
write('demo/data/tracking.json',JSON.stringify(trackingData(examples)))
examples.chunks=[]
for(const [table,rows] of Object.entries(examples.tables)){
  const size=Buffer.byteLength(JSON.stringify(rows))
  if(size<55000)continue
  const piece=Math.max(1,Math.floor(700000*rows.length/size))
  for(let start=0;start<rows.length;start+=piece){
    const name=table+'-'+start
    examples.chunks.push([name,table])
    write('demo/data/'+name+'.json',JSON.stringify(rows.slice(start,start+piece)))
  }
  delete examples.tables[table]
}
write('demo/data/seed.json',JSON.stringify(examples))
write('demo/config.json',JSON.stringify({demo:true,tools:Object.keys(status.tools).filter(t=>status.tools[t]!=='planned')}))
write('demo/mark.svg',fs.readFileSync('site/mark.svg'))
const precache=[...files.keys()].filter(name=>name.startsWith('demo/')&&!name.endsWith('/sw.js')&&!name.endsWith('.txt'))
const digest=createHash('sha256')
for(const file of precache)digest.update(file).update(files.get(file))
write('demo/precache.js','self.assetRevision='+JSON.stringify(digest.digest('hex').slice(0,16))+';\nself.assets='+JSON.stringify(precache.map(name=>name.slice(5)))+';\n')
if(process.argv.includes('--release')||process.argv.includes('--startup'))release(files,status.version,process.argv.includes('--startup'))
if (process.argv.includes('--check')) {
  for (const [file, data] of files) {
    if (!data.equals(fs.readFileSync('docs/' + file))) throw Error('Outdated file: ' + file)
  }
  for (const file of fs.readdirSync('docs',{recursive:true})) {
    if (fs.statSync('docs/'+file).isFile() && !files.has(file.split(path.sep).join('/'))) throw Error('Unexpected file: ' + file)
  }
} else {
  fs.rmSync('docs', {recursive:true, force:true})
  for (const [file, data] of files) {
    fs.mkdirSync(path.dirname('docs/'+file), {recursive:true})
    fs.writeFileSync('docs/'+file, data)
  }
}

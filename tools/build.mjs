import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {pages} from '../site/pages.mjs'

process.chdir(fileURLToPath(new URL('../', import.meta.url)))
const files = new Map()
const json = file => JSON.parse(fs.readFileSync(file, 'utf8'))
const status = json('site/status.json')
function write(name, data) {
  if (path.isAbsolute(name) || name.split(/[\\/]/).includes('..')) throw Error(name)
  files.set(name, Buffer.from(data))
}
function copy(src, dest) {
  for (const dirent of fs.readdirSync(src, {withFileTypes:true})) {
    const from = src + '/' + dirent.name, to = dest + '/' + dirent.name
    if (dirent.isDirectory()) copy(from, to)
    if (dirent.isFile()) write(to, fs.readFileSync(from))
  }
}
write('.nojekyll', '')
copy('app/fonts', 'fonts')
pages({status, write, copy, json})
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

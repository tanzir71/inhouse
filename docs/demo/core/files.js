const maxFile=10*1024*1024, maxRows=50000, maxColumns=512, maxCells=1500000
const decode=bytes=>new TextDecoder('utf-8',{fatal:true}).decode(bytes)
function problem(text){throw new RangeError(text)}
function append(rows,row){
  if(row.length>maxColumns)problem('Choose a sheet with 512 columns or fewer.')
  if(rows.length>=maxRows)problem('Split the file into sheets of at most 50,000 rows.')
  rows.push(row)
}
export function parseDelimited(text,delimiter){
  if(text.length>maxFile)problem('Choose a file up to 10 MB.')
  text=text.replace(/^\uFEFF/,'')
  const head=text.split(/\r?\n/,1)[0]
  const sep=delimiter??(head.includes('\t')?'\t':head.split(';').length>head.split(',').length?';':',')
  const rows=[]
  let row=[],field='',quoted=false,cells=0
  function commit(){
    if(++cells>maxCells)problem('Choose a smaller sheet.')
    row.push(field.trim())
    field=''
  }
  for(let i=0;i<text.length;i++){
    const c=text[i]
    if(quoted){
      if(c!=='"')field+=c
      else if(text[i+1]==='"'){field+='"';i++}
      else quoted=false
    }else if(c==='"'&&!field)quoted=true
    else if(c===sep)commit()
    else if(c==='\n'||c==='\r'){
      commit()
      append(rows,row)
      row=[]
      if(c==='\r'&&text[i+1]==='\n')i++
    }else field+=c
  }
  if(quoted)problem('One of the quoted cells is missing its closing quote.')
  if(field.length||row.length){commit();append(rows,row)}
  return rows.filter(row=>row.some(Boolean))
}

// Only open the two value sources. Never follow relationships to external files.
function zipReader(buffer){
  const view=new DataView(buffer)
  const u16=i=>view.getUint16(i,true),u32=i=>view.getUint32(i,true)
  let footer=buffer.byteLength-22
  const bad=()=>problem('This workbook could not be read. Save a copy as CSV or XLSX.')
  while(footer>=Math.max(0,buffer.byteLength-65557)&&u32(footer)!==0x06054b50)footer--
  if(footer<0||u32(footer)!==0x06054b50||u16(footer+4)||u16(footer+6))bad()
  let pos=u32(footer+16),count=u16(footer+10)
  if(count>4096)bad()
  const entries=new Map()
  for(let i=0;i<count;i++){
    if(pos+46>footer||u32(pos)!==0x02014b50)bad()
    const n=u16(pos+28),key=decode(new Uint8Array(buffer,pos+46,n))
    if(entries.has(key))bad()
    entries.set(key,{offset:u32(pos+42),pack:u32(pos+20),size:u32(pos+24),flags:u16(pos+8),codec:u16(pos+10)})
    pos+=46+n+u16(pos+30)+u16(pos+32)
  }
  let remaining=64*1024*1024
  async function xml(name){
    const {offset,pack,size,flags,codec}=entries.get(name)
    if(flags&1)problem('Use an unlocked copy of the sheet.')
    if(size>remaining||![0,8].includes(codec)||u32(offset)!==0x04034b50)bad()
    const base=offset+30+u16(offset+26)+u16(offset+28)
    if(base+pack>footer)bad()
    const blob=new Blob([buffer.slice(base,base+pack)])
    const stream=codec===8?blob.stream().pipeThrough(new DecompressionStream('deflate-raw')):blob.stream()
    const reader=stream.getReader(),bytes=new Uint8Array(size)
    let used=0
    for(;;){
      const {done,value}=await reader.read()
      if(done)break
      if(used+value.length>size){await reader.cancel();bad()}
      bytes.set(value,used);used+=value.length
    }
    if(used!==size)bad()
    remaining-=used
    const source=decode(bytes)
    if(/<!DOCTYPE|<!ENTITY/i.test(source))bad()
    const doc=new DOMParser().parseFromString(source,'application/xml')
    if(doc.getElementsByTagName('parsererror').length)bad()
    return doc
  }
  return {entries,xml}
}
const tags=(node,name)=>node.getElementsByTagNameNS('*',name)
const textRuns=node=>Array.from(tags(node,'t'),t=>t.textContent).join('')
export async function xlsx(buffer){
  if(buffer.byteLength>maxFile)problem('Choose a file up to 10 MB.')
  const {entries,xml}=zipReader(buffer)
  const first=[...entries.keys()].filter(key=>/^xl\/worksheets\/sheet\d+\.xml$/.test(key)).sort((a,b)=>a.localeCompare(b,'en',{numeric:true}))[0]
  if(!first)problem('There is no worksheet to read.')
  const strings=entries.has('xl/sharedStrings.xml')?Array.from(tags(await xml('xl/sharedStrings.xml'),'si'),textRuns):[]
  const doc=await xml(first)
  const rows=[]
  let cells=0
  for(const line of tags(doc,'row')){
    const row=[]
    if(+line.getAttribute('r')>maxRows)problem('Split the file into sheets of at most 50,000 rows.')
    for(const cell of tags(line,'c')){
      if(++cells>maxCells)problem('Choose a smaller sheet.')
      const ref=cell.getAttribute('r')??''
      let index=0
      for(const c of ref.match(/^[A-Z]+/)?.[0]??'')index=index*26+c.charCodeAt(0)-64
      if(index>maxColumns)problem('Choose a sheet with 512 columns or fewer.')
      const type=cell.getAttribute('t'),value=tags(cell,'v')[0]?.textContent??''
      // Formulas have no effect. Use only a stored scalar or the displayed text.
      row[index?index-1:row.length]=type==='s'?(strings[Number(value)]??''):type==='inlineStr'?textRuns(cell):value
    }
    append(rows,Array.from(row,v=>v??''))
  }
  return rows.filter(r=>r.some(Boolean))
}
export async function readSheet(file){
  if(file.size>maxFile)problem('Choose a file up to 10 MB.')
  if(/\.xlsx$/i.test(file.name))return xlsx(await file.arrayBuffer())
  if(!/\.(csv|tsv|txt)$/i.test(file.name))problem('Choose a CSV or XLSX file.')
  return parseDelimited(decode(await file.arrayBuffer()))
}

import {html,nothing} from '../ui/view.js'
import {input,select,check,note,flag} from '../ui/forms.js'

export function formFor(action,initial={},choices={}){
  const fields=Object.entries(action.input.properties)
  const required=new Set(action.input.required)
  const body=fields.map(([key,options])=>{
    const {type,format,minimum,maximum}=options
    const value=initial[key]??options.default
    const title=flag(key)+(required.has(key)?'':' (optional)')
    if(type==='boolean')return check(key,title,value??false)
    if(options.enum||choices[key]){
      const list=options.enum??choices[key]
      return select(key,title,required.has(key)?list:[['','Choose'],...list],value)
    }
    if(type==='array'||type==='object')return note(title+' · JSON',key,value==null?'':JSON.stringify(value,null,2),required.has(key))
    if(format==='file')return html`<label class="field">${title}<input type="file" name=${key} ?required=${required.has(key)} accept=".csv,.xlsx"></label>`
    const kind=({date:'date',time:'time','date-time':'datetime-local',phone:'tel',email:'email'})[format]??(['integer','number'].includes(type)?'number':'text')
    return input(key,title,value??'',kind,required.has(key),{min:minimum,max:maximum,step:type==='integer'?1:nothing})
  })
  async function values(data,upload){
    const out={}
    for(const [key,options] of fields){
      const item=data.get(key)
      if(options.type==='boolean'){out[key]=data.has(key);continue}
      if(item==null||item===''||item instanceof File&&!item.name)continue
      if(options.format==='file')out[key]=await upload(item)
      else if(options.format==='date-time')out[key]=new Date(item).toISOString()
      else if(['array','object'].includes(options.type)){
        try{out[key]=JSON.parse(item)}catch{throw Error('Check the JSON in '+flag(key)+'.')}
      }else out[key]=['integer','number'].includes(options.type)?Number(item):item
    }
    return out
  }
  return {body,values}
}

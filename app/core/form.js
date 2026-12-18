import {html,nothing} from '../ui/view.js'
import {dialog} from '../ui/dialog.js'
import {labelFor,validate} from './schema.js'
const inputs={phone:'tel',date:'date',time:'time','date-time':'datetime-local',email:'email',file:'file'}
function field(name,schema,required,initial,pickers){
  const label=labelFor(name),options=pickers[name]??schema.enum
  const value=initial??schema.default??''
  let control
  if(options)control=html`<select name=${name} ?required=${required}><option value="">Choose</option>
    ${options.map(item=>html`<option value=${item.id??item} ?selected=${value===(item.id??item)}>${item.name??labelFor(String(item))}</option>`)}</select>`
  else if(schema.type==='boolean')control=html`<input type="checkbox" name=${name} .checked=${!!value}>`
  else if(['array','object'].includes(schema.type))control=html`<textarea name=${name} ?required=${required} rows="4" placeholder=${schema.type==='array'?'One per line':'Field = value'} .value=${typeof value==='string'?value:JSON.stringify(value,null,2)}></textarea>`
  else if(schema.format==='file')control=html`<input type="file" name=${name} ?required=${required}>`
  else control=html`<input name=${name} type=${inputs[schema.format]??(['number','integer'].includes(schema.type)?'number':'text')}
    step=${schema.type==='integer'?'1':'any'} min=${schema.minimum??nothing} max=${schema.maximum??nothing}
    ?required=${required} .value=${String(value)}>`
  return html`<label class="field"><span>${label}${required?'':' (optional)'}</span>${control}${schema.description?html`<small>${schema.description}</small>`:nothing}</label>`
}
export function fields(action,initial={},pickers={}){
  return Object.entries(action.input.properties).map(([key,prop])=>field(key,prop,action.input.required.includes(key),initial[key],pickers))
}
export async function values(action,data,fileHandler){
  const result={}
  for(const [key,prop] of Object.entries(action.input.properties)){
    let v=data.get(key)
    if(prop.type==='boolean'){result[key]=data.has(key);continue}
    if(v==null||v==='')continue
    if(prop.format==='file'){
      if(!v.size)continue
      if(!fileHandler)throw Error('Use the file picker on the tool page.')
      v=await fileHandler(v)
    }else if(prop.type==='integer'||prop.type==='number')v=Number(v)
    else if(prop.format==='date-time')v=new Date(v).toISOString()
    else if(prop.type==='array')v=v.trim().startsWith('[')?JSON.parse(v):v.trim().split(/\r?\n/)
    else if(prop.type==='object')v=v.trim().startsWith('{')?JSON.parse(v):Object.fromEntries(v.split(/\r?\n/).map(line=>line.split('=').map(s=>s.trim())))
    result[key]=v
  }
  return validate(action.input,result)
}
export function actionForm(ctx,name,{initial,pickers={},fileHandler}={}){
  const action=ctx.action(name)
  return dialog({title:action.title,body:html`<p>${action.description}</p>${fields(action,initial,pickers)}<p class="mu">${action.undo?'You can undo this from the log.':'This cannot be undone from the log.'}</p>`,
    yes:action.title,submit:async data=>ctx.act(name,await values(action,data,fileHandler),{confirm:true})})
}

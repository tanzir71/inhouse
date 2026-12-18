export class ActionError extends Error {
  constructor(code,say,details={}){
    super(say)
    this.reply={ok:false,code,say,...details}
  }
}
export const refuse=(code,say,details)=>{throw new ActionError(code,say,details)}
export const missing=()=>refuse('not_found','That record could not be found.')
export const labelFor=s=>s.replaceAll('_',' ').replace(/^./,v=>v.toUpperCase())
const formats={
  id:s=>s.trim().length>0&&s.length<=180,
  file:s=>s.trim().length>0&&s.length<=256,
  phone:s=>/^\+?[0-9]{8,15}$/.test(s.replace(/[\s()-]/g,'')),
  time:s=>/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(s),
  date:s=>/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s,
  'date-time':s=>/^\d{4}-\d\d-\d\dT/.test(s)&&Number.isFinite(Date.parse(s)),
  email:s=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)
}
export function validate(schema,value,field='input'){
  const bad=message=>refuse('bad_input',labelFor(field)+' '+message,{field})
  const type=schema.type
  if(schema.enum&&!schema.enum.includes(value))bad('must be one of '+schema.enum.join(', ')+'.')
  if(type==='object'){
    if(!value||Array.isArray(value)||typeof value!=='object')bad('needs named fields.')
    const properties=schema.properties??{}
    for(const key of schema.required??[]){
      if(!Object.hasOwn(value,key)||value[key]==null||value[key]==='')refuse('bad_input','Enter '+labelFor(key).toLowerCase()+'.',{field:key})
    }
    const result={}
    for(const [key,item] of Object.entries(value)){
      if(['__proto__','constructor','prototype'].includes(key)||(!Object.hasOwn(properties,key)&&schema.additionalProperties===false))bad('contains an unexpected field: '+key+'.')
      result[key]=Object.hasOwn(properties,key)?validate(properties[key],item,key):item
    }
    for(const [key,prop] of Object.entries(properties)){
      if(!Object.hasOwn(result,key)&&Object.hasOwn(prop,'default'))result[key]=prop.default
    }
    return result
  }
  if(type==='array'){
    if(!Array.isArray(value))bad('must be a list.')
    return schema.items?value.map(row=>validate(schema.items,row,field)):value
  }
  if(type==='integer'?!Number.isSafeInteger(value):type&&typeof value!==type)bad('has the wrong type.')
  if(type==='string'){
    if(schema.pattern&&!new RegExp(schema.pattern,'u').test(value))bad('has the wrong format.')
    if(formats[schema.format]&&!formats[schema.format](value))bad('needs a valid '+schema.format+'.')
  }
  if(type==='number'||type==='integer'){
    if(!Number.isFinite(value))bad('must be a number.')
    if(value<schema.minimum)bad('must be at least '+schema.minimum+'.')
    if(value>schema.maximum)bad('must be at most '+schema.maximum+'.')
  }
  return value
}
export const canonical=value=>value&&typeof value==='object'?
  Array.isArray(value)?'['+value.map(canonical).join(',')+']':'{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}':JSON.stringify(value)

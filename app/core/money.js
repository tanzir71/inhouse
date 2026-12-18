export function integer(value) {
  if(!Number.isSafeInteger(value)) throw new RangeError('Use a whole number in the supported range.')
  return value
}
export function divide(value,by){
  integer(value)
  if(integer(by)<=0) throw new RangeError('The divisor must be positive.')
  const amount=Math.abs(value)
  return (value<0?-1:1)*(Math.floor(amount/by)+Number((amount%by)*2>=by))
}
export const pct=(value,percent)=>divide(value*percent,100)
export const sum=(rows,field)=>rows.reduce((total,row)=>integer(total+integer(typeof field==='function'?field(row):row[field])),0)
export function cents(input){
  const text=String(input).trim().replaceAll(',','')
  if(!/^-?\d+(?:\.\d{1,2})?$/.test(text))throw new RangeError('Use an amount with up to two decimal places.')
  const [units,part='']=text.replace('-','').split('.')
  return integer((text.startsWith('-')?-1:1)*(Number(units)*100+Number(part.padEnd(2,'0'))))
}
export const number=value=>new Intl.NumberFormat('en-US').format(value)
export const money=(value,exact=false)=>exact?(integer(value)/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}):number(divide(value,100))

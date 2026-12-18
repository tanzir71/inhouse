export function trackingShows({opened_by}){
  const shows=['place','area','day']
  if(['link','code'].includes(opened_by))shows.push('first_name','street','hour','stops_left','to_pay','rider_first_name','rider_phone')
  if(opened_by==='code')shows.push('photo','signature')
  return {shows}
}
export function visibleTracking(row,opened_by){
  return Object.fromEntries(trackingShows({opened_by}).shows.filter(k=>Object.hasOwn(row,k)&&(!k.startsWith('rider_')||row.status==='on_run')).map(k=>[k,row[k]]))
}
export function typedNumber({typed,starts='TC',digits=5}){
  const text=String(typed).replace(/[\s-]/g,'').toUpperCase()
  const value=text.startsWith(starts)?text.slice(starts.length):text
  if(!/^\d*$/.test(value))return {problem:'shop_number'}
  if(value.length!==digits)return {problem:value.length<digits?'too_short':'too_long',digits:value.length}
  return {number:starts+'-'+value}
}

export const demoTime='2026-12-18T14:42:00.000Z'
export const hour=3600000,day=hour*24
export const after=(iso,ms)=>new Date(Date.parse(iso)+ms).toISOString()
export const active=(record,at)=>!!record && !record.disabled && !record.revoked && !record.closed &&
  record.active!==false && (!record.starts||Date.parse(record.starts)<=Date.parse(at)) &&
  (!record.until||Date.parse(record.until)>Date.parse(at))
export const timeAt=(date,zone='Africa/Nairobi')=>new Intl.DateTimeFormat('en-US',{timeZone:zone,hour:'numeric',minute:'2-digit'}).format(new Date(date)).toLowerCase()

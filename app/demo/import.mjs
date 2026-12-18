export function sampleSheet(read){
  const file=read('parcels').import
  const header=['Order no','Customer','Mobile','Address','Town','Landmark','Item','Qty','Weight','Amount','Paid?','Note','Date','SKU']
  const rows=file.tables[0].rows.map(([n,name,phone,town,item,cash],i)=>[n,name,phone.replaceAll(' ',''),['Hse 7, Elgeyo Marakwet Rd','Westlands Rd','Ruaka Road'][i],town,'Behind the school',item,'1','0.6',cash.replaceAll(',',''),'N','Call first','18/12','FC-20'])
  let open=148900-2450-1240-3120
  const invalid=[12,27,40,51]
  let remaining=52
  for(let i=4;i<=64;i++){
    const paid=[14,23,49].includes(i)
    const keep=!invalid.includes(i)&&i<=62&&!paid
    const amount=keep?Math.floor(open/remaining):paid?0:i===40?24500:2450
    if(keep){open-=amount;remaining--}
    const number=i===63?'MW-2198':i===64?'MW-2214':'MW-'+(2400+i)
    const name=['Grace','Mercy','Kevin','Amina','Dennis','Samuel','Ruth'][i%7]+' '+['Kamau','Otieno','Mwangi','Achieng','Kuria','Auma','Ali','Muthoni','Wanjiru'][i%9]
    rows.push([number,name,i===12?'071255518':'0712555'+(300+i),i===27?'CBD':'Unit '+i+', Riara Rd',
      i===51?'Kitengela':i%2?'Kilimani':'Westlands','Near the market','Body lotion','1','0.6',String(amount),paid?'Y':'N','','18/12','BL-10'])
  }
  return [header,...rows]
}

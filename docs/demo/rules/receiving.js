export function receivingLines(lines){
  return lines.filter(l=>l.received!=null).map(l=>{
    const good=l.received-(l.damaged||0), accepted=l.sent_back?0:good
    return {...l,short:Math.max(0,l.cases-l.received),extra:Math.max(0,l.received-l.cases),
      returned:l.sent_back?good:0,accepted,owed:accepted*l.cost}
  })
}

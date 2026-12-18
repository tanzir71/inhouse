export function riderPay({parcels:count,per_parcel,km,per_km,bonus=0,cash_held=0}){
  const parcels=count*per_parcel, fuel=Math.round(km*per_km)
  return {parcels,fuel,to_pay:parcels+fuel+bonus-cash_held}
}
export function holdPart({line,unclear}){
  if(unclear<0||unclear>line)throw new RangeError('A hold cannot exceed the line.')
  return {pay_now:line-unclear,held:unclear}
}
export function whoMustSayYes({action,amount,made_by,asked_yes_from},roles){
  if(made_by===asked_yes_from)return {refused:'the person who made it cannot approve it'}
  return {two_people:amount>(roles.two_people_over[action]??Infinity)}
}

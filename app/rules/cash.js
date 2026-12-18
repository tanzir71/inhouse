import {sum} from '../core/money.js'
export function cashCount({notes,coins=0,cash_due,mobile=0,came_back=0}){
  const counted=sum(Object.entries(notes),([unit,count])=>{
    if(!Number.isSafeInteger(count)||count<0||+unit<=0)throw new RangeError('Enter the number of notes.')
    return Number(unit)*100*count
  })+coins
  return {counted,gap:counted-cash_due,left_the_hub:cash_due+mobile+came_back}
}
export function reconcile(cashDue,rider,hub){
  return {balanced:rider===hub&&rider===cashDue,rider_gap:rider-cashDue,hub_gap:hub-rider}
}

import { cents, pct } from '../app/core/money.js'
import { rules } from '../app/rules/index.js'
import { arrival, orderProblem, placeManyOrders, priceOfParcel } from '../app/rules/price.js'
import { distance, planRuns } from '../app/rules/routes.js'
import { contract, type Row } from './core.js'

// The server supplies the rate card. A request cannot select the cost of its own order.
const card = contract('rules')
export const Rules: Record<string, (...args: any[]) => any> = {
  ...rules(card, contract('roles')),
  price_of_a_parcel: (order, rate = card) =>
    priceOfParcel({ ...order, extras: typeof order.extras === 'number' ? order.extras : 0 }, rate),
  place_many_orders: (batch, rate = card) => placeManyOrders(batch, rate),
  plan_runs: (hub: Row, orders: Row[], staff: Row[], capacity: number, maxMinutes: number) => {
    const parcels = orders.map((p) => ({ ...p, paid: !!p.paid_first, time: p.want_slot, created_at: p.made_at }))
    const riders = staff.map((r) => ({ ...r, id: r.person_id }))
    const result = planRuns(hub, parcels, riders, { capacity, maxMinutes })
    return { runs: result.runs, left: result.left.map((p: Row) => ({ id: p.code, reason: p.reason })) }
  },
  order_problem: orderProblem,
  arrival,
  distance,
  cents,
  pct,
}

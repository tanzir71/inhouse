import {priceOfParcel,placeManyOrders,answerCost} from './price.js'
import {cashCount} from './cash.js'
import {riderPay,holdPart,whoMustSayYes} from './rider-pay.js'
import {statementLine,merchantStatement} from './statement.js'
import {howMuchToBuy,daysLeft} from './buy.js'
import {coverage} from './coverage.js'
import {farFromAddress} from './check.js'
import {trackingShows,typedNumber} from './track.js'

export function rules(card,roles){
  return {
    price_of_a_parcel:input=>priceOfParcel(input,card),
    statement_line:statementLine, rider_pay:riderPay, cash_count:cashCount,
    how_much_to_buy:howMuchToBuy, days_left:daysLeft, coverage,
    check_far_from_address:farFromAddress, hold_part:holdPart,
    who_must_say_yes:input=>whoMustSayYes(input,roles),
    place_many_orders:input=>placeManyOrders(input,card),
    merchant_statement:merchantStatement, what_an_answer_costs:answerCost,
    tracking_shows:trackingShows, typed_number:typedNumber
  }
}

<?php
declare(strict_types=1);
namespace Inhouse\Rules;

use DomainException;

function divide(int $value, int $by): int {
    if ($by<=0) throw new DomainException('Use a positive divisor.');
    $n=abs($value);
    return ($value<0?-1:1)*(intdiv($n,$by)+(int)(($n%$by)*2>=$by));
}
function pct(int $amount,int $percent): int { return divide($amount*$percent,100); }
function cents(string|int $amount): int {
    $s=str_replace(',','',trim((string)$amount));
    if(!preg_match('/^(-?)([0-9]{1,13})(?:\.([0-9]{1,2}))?$/D',$s,$parts))throw new DomainException('Use a valid amount with up to two decimal places.');
    return ($parts[1]==='-'?-1:1)*((int)$parts[2]*100+(int)str_pad($parts[3]??'',2,'0'));
}
function price_of_a_parcel(array $p,array $card): array {
    $weight=$p['weight_g'];$cash=$p['cash']??0;$plan=$p['plan']??'standard';
    $rates=$card['rates'][$p['zone']]??null;
    $tier=null;
    foreach($card['weight_g'] as $i=>$max)if($weight<=$max){$tier=$i;break;}
    if(!$rates||$tier===null||!is_int($weight)||$weight<=0)throw new DomainException('Choose an area and a weight on the rate card.');
    if(!is_int($cash)||$cash<0)throw new DomainException('Enter zero or the cash to collect.');
    $first_kilo=$rates[0];
    $more_weight=$weight>1000&&$weight<=1500?divide($rates[1]-$first_kilo,2):$rates[$tier]-$first_kilo;
    $cash_fee=pct($cash,1);
    $off=match($plan){
        'large_shop'=>-pct($first_kilo,18)-pct($more_weight+$cash_fee,20),
        'small_shop'=>-pct($more_weight+$cash_fee,10),default=>0
    };
    $result=compact('first_kilo','more_weight','cash_fee','off');
    if(!empty($p['extras']))$result['extras']=$p['extras'];
    return $result+['total'=>array_sum($result)];
}
function order_problem(array $p,array $areas): ?string {
    if(!is_string($p['their_number']??null)||trim($p['their_number'])===''||strlen($p['their_number'])>160)return 'their_number';
    $phone=preg_replace('/[\s()-]/','',is_string($p['phone']??null)?$p['phone']:'');
    if(!preg_match('/^(?:0[17]\d{8}|\+?254[17]\d{8}|\+(?!254)[1-9]\d{8,14})$/D',$phone))return 'phone';
    if(!is_string($p['area']??null)||!isset($areas[$p['area']]))return 'area';
    if(!is_int($p['weight_g']??null)||$p['weight_g']<=0||$p['weight_g']>20000)return 'weight_g';
    if(!is_int($p['cash']??null)||$p['cash']<0||$p['cash']>9000000000000)return 'cash';
    return null;
}
function place_many_orders(array $p,array $card): array {
    if(count($p['orders'])>500)throw new DomainException('Send up to 500 rows at a time.');
    $seen=array_fill_keys(array_map(fn($key)=>strtoupper(trim($key)),$p['already_here']??[]),true);
    $fix=$already_here=$orders=[];$cash_shown=$charge_shown=0;
    foreach($p['orders'] as $row){
        $their_number=$row['their_number']??'';
        $key=strtoupper(trim($their_number));
        if(isset($seen[$key])){$already_here[]=$their_number;continue;}
        $field=order_problem($row,$p['areas']);
        if($field){$fix[]=compact('their_number','field');continue;}
        $seen[$key]=true;
        $price=price_of_a_parcel(['zone'=>$p['areas'][$row['area']],'weight_g'=>$row['weight_g'],'cash'=>$row['cash'],'plan'=>$p['plan']],$card)['total'];
        $price_shown=divide($price,100);
        $orders[]=compact('their_number','price','price_shown');
        $charge_shown+=$price_shown;
        $cash_shown+=divide($row['cash'],100);
    }
    $ready=count($orders);
    $you_get_shown=$cash_shown-$charge_shown;
    return compact('ready','fix','already_here','orders','cash_shown','charge_shown','you_get_shown');
}
function arrival(string $pickup,int $days,array $closed=[0]):string {
    if(count(array_unique($closed))>=7)throw new DomainException('Choose at least one working day.');
    $date=new \DateTimeImmutable($pickup,new \DateTimeZone('UTC'));
    while($days>0){$date=$date->modify('+1 day');if(!in_array((int)$date->format('w'),$closed,true))--$days;}
    return $date->format('Y-m-d');
}
function what_an_answer_costs(array $p): array {
    $retry=in_array($p['answer'],['try_again','customer_picks'],true);
    if($retry&&$p['tries_used']>=3)return ['refused'=>'three tries are used'];
    return ['cost'=>$p['answer']==='bring_back'?($p['return_fee']??14000):($retry&&$p['tries_used']===2?($p['third_try_fee']??10000):0)];
}
function tracking_shows(array $p):array {
    $shows=['place','area','day'];
    if(in_array($p['opened_by'],['link','code'],true))array_push($shows,'first_name','street','hour','stops_left','to_pay','rider_first_name','rider_phone');
    if($p['opened_by']==='code')array_push($shows,'photo','signature');
    return compact('shows');
}
function typed_number(array $p):array {
    $starts=$p['starts']??'TC';$digits=$p['digits']??5;
    $text=strtoupper(preg_replace('/[\s-]/','',$p['typed']));
    $n=str_starts_with($text,$starts)?substr($text,strlen($starts)):$text;
    if(!preg_match('/^\d*$/D',$n))return ['problem'=>'shop_number'];
    if(strlen($n)!==$digits)return ['problem'=>strlen($n)<$digits?'too_short':'too_long','digits'=>strlen($n)];
    return ['number'=>$starts.'-'.$n];
}
function cash_count(array $p):array {
    $counted=$p['coins']??0;
    foreach($p['notes'] as $unit=>$n){
        if(!is_int($n)||$n<0||!is_int($unit)||$unit<=0||$unit>1000000||$n>1000000)throw new DomainException('Enter the number of notes.');
        $counted+=$unit*100*$n;
    }
    $gap=$counted-$p['cash_due'];
    $left_the_hub=$p['cash_due']+($p['mobile']??0)+($p['came_back']??0);
    return compact('counted','gap','left_the_hub');
}
function rider_pay(array $p):array {
    $parcels=$p['parcels']*$p['per_parcel'];
    $fuel=(int)round($p['km']*$p['per_km']);
    $to_pay=$parcels+$fuel+($p['bonus']??0)-($p['cash_held']??0);
    return compact('parcels','fuel','to_pay');
}
function statement_line(array $p):array {
    $cash_fee=pct($p['cash'],1);
    $back=$p['returned']??false;$fee=$p['return_fee']??125;
    $should_pay=$p['cash']-$p['fee_used']-$cash_fee-($back?$fee:0);
    $gap=$should_pay-$p['they_paid'];
    $says=match(true){
        abs($gap)<10=>'Matches',
        !$p['they_paid']=>!empty($p['marked_returned'])&&!empty($p['delivered'])?'Marked returned, customer has it':'Delivered, never in a payout',
        $gap===$p['fee_used']=>'Delivery fee taken twice',
        isset($p['charged_kg'],$p['weight_kg'])&&$p['charged_kg']>$p['weight_kg']=>"Charged for {$p['charged_kg']} kg, yours says {$p['weight_kg']} kg",
        !empty($p['other_city'])&&!empty($p['city'])=>'Other-city fee, address is in '.$p['city'],
        !$back&&$gap===$fee=>'Return fee on a delivered order',
        default=>'Look at this one'
    };
    return compact('cash_fee','should_pay','gap','says');
}
function merchant_statement(array $p):array {
    $returns_and_extras=$p['returns']*$p['return_fee']+$p['third_tries']*$p['third_try_fee']+$p['hand_carried']*$p['hand_carried_fee'];
    $taken_off=$p['delivery_and_weight']+$p['cash_fee']+$returns_and_extras+($p['held']??0);
    $you_get=$p['collected']-$taken_off;
    return compact('returns_and_extras','taken_off','you_get');
}
function hold_part(array $p):array {
    if($p['unclear']<0||$p['unclear']>$p['line'])throw new DomainException('The amount held must fit within this line.');
    return ['pay_now'=>$p['line']-$p['unclear'],'held'=>$p['unclear']];
}
function who_must_say_yes(array $p,array $roles):array {
    if($p['made_by']===$p['asked_yes_from'])return ['refused'=>'the person who made it cannot approve it'];
    return ['two_people'=>$p['amount']>($roles['two_people_over'][$p['action']]??PHP_INT_MAX)];
}
function how_much_to_buy(array $p):array {
    $round=$p['round_to']??1;
    if(!is_int($round)||$round<1)throw new DomainException('Enter the pack size.');
    $need=$p['a_day']*($p['days_to_arrive']+$p['days_until_next_look']);
    $buy=max(0,(int)ceil(($need+$p['spare']-$p['in_stock']-$p['coming'])/$round)*$round);
    return compact('need','buy');
}
function days_left(array $p):array {return ['days'=>$p['a_day']>0?(int)round($p['in_stock']/$p['a_day']):null];}
function coverage(array $p):array {
    return ['missed'=>$p['planned']-$p['visited'],'percent'=>$p['planned']?(int)round(100*$p['visited']/$p['planned']):0];
}
function check_far_from_address(array $p):array {
    $over=$p['over_m']??500;$better=$p['better_than_m']??50;$times=$p['times']??3;
    $counts=[];$why=[];$out=['flagged'=>[]];
    foreach($p['rows'] as $row){
        if(isset($p['as_of'],$row['at'])){
            $age=strtotime($p['as_of'])-strtotime($row['at']);
            if($age<0||$age>7*86400)continue;
        }
        $key=$row['rider'];
        $counts[$key]??=['total'=>0,'weak'=>0,'good'=>0];
        ++$counts[$key]['total'];
        if($row['metres_away']>$over)++$counts[$key][$row['accuracy_m']<$better?'good':'weak'];
        else $why[$key]=$row['metres_away'].' is not over '.$over;
    }
    foreach($counts as $key=>$r){
        if($r['good']>=$times)$out['flagged'][]=$key;
        elseif($r['weak'])$out['why_not_'.$key]=$r['weak']===1&&$r['total']===3?'one of its three has a weak signal':$r['weak'].' with a weak signal';
        else $out['why_not_'.$key]=$why[$key]??('Only '.$r['good'].' of '.$times);
    }
    return $out;
}
function apply(string $name,array $input,array $card,array $roles):array {
    return match($name){
        'price_of_a_parcel'=>price_of_a_parcel($input,$card),
        'place_many_orders'=>place_many_orders($input,$card),
        'who_must_say_yes'=>who_must_say_yes($input,$roles),
        'statement_line'=>statement_line($input),
        'cash_count'=>cash_count($input),'rider_pay'=>rider_pay($input),'merchant_statement'=>merchant_statement($input),
        'what_an_answer_costs'=>what_an_answer_costs($input),'typed_number'=>typed_number($input),'tracking_shows'=>tracking_shows($input),
        'check_far_from_address'=>check_far_from_address($input),'hold_part'=>hold_part($input),'coverage'=>coverage($input),
        'how_much_to_buy'=>how_much_to_buy($input),'days_left'=>days_left($input),
        default=>throw new DomainException('Unknown business rule.')
    };
}

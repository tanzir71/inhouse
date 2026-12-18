<?php
declare(strict_types=1);
namespace Inhouse;
use Inhouse\Rules;

function pickupItems(Database $db,array $pickup):array {
    return $db->all('SELECT id,code,status,merchant_id,hub_id,held_by_kind,held_by_id FROM parcel WHERE pickup_id=? AND merchant_id=? AND closed_at IS NULL ORDER BY code',[$pickup['id'],$pickup['merchant_id']]);
}
function bookPickup(Context $c,array $merchant,string $hub,array $i,?string $batch=null):array {
    $db=$c->db;
    $today=(new \DateTimeImmutable('now',new \DateTimeZone(company($db)['zone'])))->format('Y-m-d');
    $day=$i['day']??$today;
    if($day<$today||gmdate('w',strtotime($day))==='0')bad('Pick an open day from Monday to Saturday.');
    $slot=$i['slot']??null;
    [$from,$to]=match($slot){'am'=>['09:00','12:00'],'noon'=>['12:00','15:00'],'pm'=>['15:00','18:30'],default=>[$i['from_time'],$i['to_time']]};
    if($to<=$from)bad('Choose an end time after the start.');
    if(isset($i['rider'])&&!$db->value('SELECT 1 FROM rider WHERE person_id=? AND hub_id=? AND paused_at IS NULL',[$i['rider'],$hub]))missing();
    $old=$slot&&!$batch?$db->one("SELECT * FROM pickup WHERE merchant_id=? AND day=? AND slot=? AND state='planned' AND import_id IS NULL",[$merchant['id'],$day,$slot]):null;
    if($old&&decode($old['scanned']))bad('The rider has already started scanning.');
    $cancel=!empty($i['cancel']);
    if(!$old&&$cancel)missing();
    $values=['merchant_id'=>$merchant['id'],'hub_id'=>$hub,'day'=>$day,'slot'=>$slot,'from_time'=>$from,'to_time'=>$to,'rider_id'=>$i['rider']??$old['rider_id']??null,
        'expected'=>$i['parcels']??0,'address'=>$i['address']??$old['address']??$merchant['name'],'state'=>$cancel?'cancelled':'planned','import_id'=>$batch];
    $r=$old?$c->update('pickup',$old['id'],$values):$c->add('pickup',$values);
    if(!$batch){
        $rows=$db->all("SELECT id,pickup_id FROM parcel WHERE merchant_id=? AND hub_id=? AND status='new' AND closed_at IS NULL AND (pickup_id IS NULL OR pickup_id=?) ORDER BY pickup_id IS NULL,made_at,code",[$merchant['id'],$hub,$r['id']]);
        foreach($rows as $j=>$p){
            $next=!$cancel&&$j<($i['parcels']??count($rows))?$r['id']:null;
            if($next!==$p['pickup_id'])$c->update('parcel',$p['id'],['pickup_id'=>$next]);
        }
    }
    return $r;
}
function pickups(Context $c):mixed {
    $i=$c->input;$db=$c->db;
    [$scope,$args]=$c->scope('k.hub_id','k.merchant_id','k.rider_id');
    if($c->name==='parcels.list_pickups'){
        $filters=["($scope)"];
        foreach(['state'=>'state','day'=>'day','hub'=>'hub_id'] as $key=>$field)if(isset($i[$key])){$filters[]="k.$field=?";$args[]=$i[$key];}
        $rows=$db->all('SELECT k.*,m.name,d.name AS rider FROM pickup k JOIN merchant m ON m.id=k.merchant_id LEFT JOIN person d ON d.id=k.rider_id WHERE '.implode(' AND ',$filters).' ORDER BY day,from_time',$args);
        return array_map(function($r)use($db){
            $items=pickupItems($db,$r);
            return fields($r,['id','name','rider','day','from_time','to_time','address','slot','state','version'])+
                ['items'=>array_column($items,'code'),'scans'=>decode($r['scanned']),'merchant'=>$r['merchant_id'],'hub'=>$r['hub_id'],'parcels'=>$r['expected']?:count($items),
                'left_behind'=>decode($r['left_behind']),'count'=>$r['shop_count'],'note'=>$r['state']];
        },$rows);
    }
    if($c->name!=='parcels.hand_over'){
        $merchant=shop($c,$i['merchant']??null);
        $place=hub($c,$i['hub']??null);
        return bookPickup($c,$merchant,$place['id'],$i);
    }
    $pickup=$db->one("SELECT k.* FROM pickup k WHERE ($scope) AND k.id=?",[...$args,$i['pickup']])??missing();
    $c->guard($pickup);$c->version($pickup);
    if($pickup['state']!=='planned')bad('This hand-over has closed.');
    $items=pickupItems($db,$pickup);
    $codes=array_column($items,'code');
    $scans=decode($pickup['scanned']);$left=array_unique($i['left_behind']??[]);
    if(array_diff($left,$codes)||array_intersect($left,$scans)||array_diff($scans,$codes)||$i['count']>count($items))bad('Choose only the parcels that were left behind.');
    $remaining=array_values(array_diff($codes,$scans,$left));
    $done=!$remaining&&count($scans)===$i['count']&&count($items)>0;
    if($done)foreach($items as $p){
        if($p['status']!=='new')fail('conflict','One of these parcels has already moved.');
        if(in_array($p['code'],$left,true))$c->update('parcel',$p['id'],['pickup_id'=>null]);
        else moveParcel($c,$p,'picked_up','rider',$pickup['rider_id'],['picked_up_at'=>now()],'Handed over');
    }
    $c->update('pickup',$pickup['id'],['shop_count'=>$i['count'],'taken'=>count($scans),'left_behind'=>encode(array_values($left)),
        'state'=>$done?'done':'planned','closed_by'=>$done?$c->who['id']:null]);
    return ['done'=>$done,'scanned'=>count($scans),'remaining'=>$remaining];
}
function problems(Context $c):array {
    $db=$c->db;$i=$c->input;
    if($c->name==='parcels.list_problems'){
        [$scope,$args]=parcelScope($c);
        $state=match($i['state']){'waiting'=>'b.answered_at IS NULL','answered'=>"b.answered_at IS NOT NULL AND b.answer<>'bring_back'",'coming_back'=>"b.answer='bring_back'"};
        if(isset($i['why'])){$state.=' AND b.why=?';$args[]=$i['why'];}
        $items=$db->all('SELECT b.*,p.code FROM problem b JOIN parcel p ON b.parcel_id=p.id WHERE ('.$scope.') AND '.$state.' AND p.closed_at IS NULL ORDER BY b.answer_by',$args);
        return array_map(function($issue)use($c){
            $p=parcel($c,$issue['code']);
            $names=$c->may('parcels.read_names',$p)&&(!isset($c->who['assistant'])||$c->who['assistant']['names_and_phones']);
            return fields($issue,['id','why','answer','cost','answered_at'])+['parcel'=>$issue['code'],'order'=>parcelView($c,$p),
                'reason'=>$names?$issue['found']:str_replace('_',' ',$issue['why']),'due'=>$issue['answer_by']];
        },$items);
    }
    $answer=$i['answer'];$result=[];
    if($answer==='fix_phone'&&empty($i['phone'])||$answer==='fix_address'&&empty($i['address']))bad('Enter the missing detail.');
    if(isset($i['day'])&&($i['day']<gmdate('Y-m-d')||gmdate('w',strtotime($i['day']))==='0'))bad('Pick an open day for delivery.');
    foreach(many($i['parcels']) as $id){
        $p=parcel($c,$id);
        $issue=$db->one('SELECT * FROM problem WHERE parcel_id=? AND answered_at IS NULL ORDER BY opened_at LIMIT 1',[$p['id']]);
        $back=$answer==='bring_back';
        if(!$issue&&(!$back||$p['return_requested']))fail('conflict','Someone already answered. Open the list again.');
        $fee=Rules\what_an_answer_costs(['tries_used'=>$p['tries'],'answer'=>$answer]);
        if(isset($fee['refused']))bad('Three delivery attempts have already been used.');
        $cost=$fee['cost'];
        $changes=match($answer){'fix_phone'=>['phone'=>phone($i['phone'])],'fix_address'=>['address'=>$i['address']],
            'bring_back'=>['return_requested'=>1],default=>['want_day'=>$i['day']??null,'want_slot'=>$i['slot']??null]};
        if($p['status']==='failed'||$back&&$p['status']==='at_hub')moveParcel($c,$p,$back?'returning':'at_hub','hub',$p['hub_id'],$changes,str_replace('_',' ',$answer));
        else $c->update('parcel',$p['id'],$changes);
        $r=['answer'=>$answer,'answer_day'=>$i['day']??null,'answer_slot'=>$i['slot']??null,'cost'=>$cost,'answered_at'=>now(),
            'answered_by'=>$c->who['id'],'answered_by_kind'=>isset($c->who['merchant'])?'merchant':'staff'];
        if($issue)$c->update('problem',$issue['id'],$r);
        else $c->add('problem',$r+['parcel_id'=>$p['id'],'why'=>'asked','found'=>'Return to shop','opened_at'=>now(),'answer_by'=>now()]);
        $db->sql('UPDATE return_ask SET answer=?,answered_by=?,answered_at=? WHERE parcel_id=? AND answer IS NULL',[$back?'yes':'no',$c->who['id'],now(),$p['id']]);
        $result[]=compact('id','cost');
    }
    return $result;
}

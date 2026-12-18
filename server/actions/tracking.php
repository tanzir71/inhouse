<?php
declare(strict_types=1);
namespace Inhouse;
use Inhouse\Rules;

const TRACK_STATUS=['new'=>'To pick up','picked_up'=>'Picked up','at_hub'=>'At last hub','between_hubs'=>'On the road','on_run'=>'Out for delivery',
    'delivered'=>'Delivered','failed'=>'Couldn’t deliver','returning'=>'Returning','returned'=>'Returned','cancelled'=>'Cancelled','missing'=>'Missing'];
const TRACK_SLOTS=['am'=>'9 am to noon','noon'=>'Noon to 3 pm','pm'=>'3 to 6 pm','evening'=>'6 to 9 pm'];
function trackingView(Context $c,array $p,string $mode):array {
    if($p['hidden']||$p['made_at']<=now(-90*86400)||$p['closed_at'])missing();
    $db=$c->db;
    $zone=new \DateTimeZone(company($db)['zone']);
    $time=(new \DateTimeImmutable($p['done_at']??$p['eta']??'now'))->setTimezone($zone);
    $today=(new \DateTimeImmutable('now',$zone))->format('Y-m-d');
    $date=$p['done_at']?$time->format('Y-m-d'):($p['want_day']??$time->format('Y-m-d'));
    $result=['place'=>TRACK_STATUS[$p['status']],'area'=>$p['area'],'day'=>$date===$today?'today':$date];
    if($mode==='number')return $result;
    $page=$db->row('merchant_page',$p['merchant_id'],'merchant_id');
    $show=decode($page['show']??null);
    $result['first_name']=preg_split('/\s+/u',trim($p['recipient']))[0];
    $street='';
    foreach(explode(',',$p['address']) as $part){
        if(preg_match('/\b(?:road|street|rd|avenue|lane|st|ave|drive|way|boulevard|blvd|highway|hwy|close|crescent)\b/iu',$part,$match,PREG_OFFSET_CAPTURE)){
            $street=substr($part,0,$match[0][1]+strlen($match[0][0]));
            $street=trim(preg_replace('/^\s*\d+\w*\s+/','',$street));
            if(preg_match('/(?:\b(?:house|door|apt|flat|room|apartment|unit|suite|floor|gate|block)\b|#|\d{6})/iu',$street))$street='';
            break;
        }
    }
    $result['street']=$street?:$p['area'];
    $result['hour']=$p['done_at']?$time->format('g:i a'):(TRACK_SLOTS[$p['want_slot']??'']??($p['eta']?$time->format('g:i a'):'Time pending'));
    $result['stops_left']=0;
    if(($show['amount']??$show['to_pay']??true)!==false)$result['to_pay']=$p['paid_first']?0:$p['cash'];
    if($p['status']==='on_run'&&!empty($p['run_id'])){
        $result['stops_left']=(int)$db->value('SELECT count(*) FROM stop WHERE run_id=? AND n<? AND done_at IS NULL',[$p['run_id'],$p['stop']]);
        $result['rider_first_name']=explode(' ',trim($p['rider_name']??''))[0];
        $result['rider_phone']=$db->value("SELECT phone FROM person WHERE id=? AND state='active'",[$p['rider_id']])?:null;
        if($p['eta']&&strtotime($p['eta'])<time()-1800)$result['hour']='Running late · expected by '.(new \DateTimeImmutable('+1 hour',$zone))->format('g:i a');
    }
    if($mode==='code'&&$p['status']==='delivered'){
        $result['photo']=$p['photo_id']??null;
        $result['signature']=$p['signature']??null;
    }
    $result=fields($result,Rules\tracking_shows(['opened_by'=>$mode])['shows']);
    if(!empty($show['contents'])||!empty($show['inside']))$result['contents']=$p['contents'];
    if($page)$result['brand']=fields($page,['name','address','line','colour'])+['languages'=>decode($page['languages']),'show'=>(object)$show];
    return $result;
}
function publicLimit(Context $c,string $kind,int $units=1):string {
    $db=$c->db;
    $hash=$db->hash('visitor',$c->options['address']??'local');
    $db->sql('DELETE FROM public_look WHERE at<?',[now(-86400)]);
    $row=$db->one('SELECT COALESCE(sum(asked),0) AS n,COALESCE(sum(not_found),0) AS missed,max(at) AS latest FROM public_look WHERE who_hash=? AND kind=? AND at>?',[$hash,$kind,now(-3600)]);
    $max=$db->setting('tracking_limits',[])+['number'=>60,'misses'=>20,'send_code'=>5,'try_code'=>25,'phone'=>3];
    $n=(int)$row['n'];
    $stop=$kind==='number'?($row['missed']>=$max['misses']||$n+$units>$max['number']&&strtotime($row['latest']??'1970-01-01')+min(3600,5*max(1,$n+$units-$max['number']))>time()):$n+$units>$max[$kind];
    if($stop)fail('over_limit','Please wait before looking again.');
    return $hash;
}
function registerLook(Database $db,string $hash,string $kind,int $units=1,int $notFound=0):void {
    $db->add('public_look',['who_hash'=>$hash,'kind'=>$kind,'at'=>now(),'asked'=>$units,'not_found'=>$notFound]);
}
function publicParcel(Database $db,?string $number,?string $phone=null):?array {
    if(!$number&&!$phone)return null;
    $field=$number?'p.code':'p.phone';
    return $db->one(PARCEL_SELECT.PARCEL_FROM." WHERE $field=? AND p.hidden=0 AND p.made_at>? AND p.closed_at IS NULL ORDER BY p.made_at DESC LIMIT 1",
        [$number?:phone($phone),now(-90*86400)]);
}
function trackNumbers(Context $c):array {
    $numbers=$c->input['numbers'];many($numbers,50);
    $hash=publicLimit($c,'number',count($numbers));
    $results=[];$misses=0;
    foreach($numbers as $typed){
        $number=Rules\typed_number(compact('typed'))['number']??null;
        $row=publicParcel($c->db,$number);
        $results[]=$row?trackingView($c,$row,'number'):null;
        if(!$row)++$misses;
    }
    registerLook($c->db,$hash,'number',count($numbers),$misses);
    return $results;
}
function trackCode(Context $c,bool $request):array {
    $db=$c->db;$i=$c->input;
    $kind=$request?'send_code':'try_code';
    $hash=publicLimit($c,$kind);
    registerLook($db,$hash,$kind);
    $p=publicParcel($db,$i['parcel']??null,$i['phone']??null);
    $previous=$p?$db->one('SELECT * FROM track_code WHERE parcel_id=? ORDER BY rowid DESC LIMIT 1',[$p['id']]):null;
    $blocked=$previous&&$previous['blocked_until']>now();
    if($request){
        $max=$db->setting('tracking_limits',[])['phone']??3;
        if($p&&!$blocked&&limit($db,'tracking-phone',$p['phone'],$max,3600)){
            $id=uid();$code=code();
            $db->sql('UPDATE track_code SET used_at=? WHERE parcel_id=? AND used_at IS NULL',[now(),$p['id']]);
            $db->add('track_code',['id'=>$id,'parcel_id'=>$p['id'],'phone_hash'=>$db->hash('phone',$p['phone']),
                'code_hash'=>$db->hash('code-'.$id,$code),'made_at'=>now(),'ends_at'=>now(300)]);
            queueNotice($db,$p['phone'],'Your parcel code is '.$code.'. It lasts five minutes.','code');
        }
        return ['say'=>'If the number is on a parcel, a code is on its way.'];
    }
    $fail=['opened'=>false,'say'=>'This code did not work. Check the six numbers or request another code.'];
    if(!$previous||$blocked||$previous['used_at']||$previous['ends_at']<=now()||$previous['tries']>=5||
        !hash_equals($previous['phone_hash'],$db->hash('phone',$p['phone'])))return $fail;
    if(!hash_equals($previous['code_hash'],$db->hash('code-'.$previous['id'],$i['code']))){
        $attempts=$previous['tries']+1;
        $db->update('track_code',$previous['id'],['tries'=>$attempts,'blocked_until'=>$attempts>=5?now(3600):null]);
        return $fail;
    }
    $db->update('track_code',$previous['id'],['used_at'=>now()]);
    return ['opened'=>true,'parcel'=>$p['code'],'link'=>makeLink($db,'customer',$p['id'],null,900,true)];
}
function tracking(Context $c):mixed {
    $db=$c->db;$i=$c->input;
    if($c->name==='parcels.make_links'){
        $links=[];
        foreach(many($i['parcels']) as $number){
            $p=parcel($c,$number);
            if($p['hidden'])missing();
            $links[]=['parcel'=>$number,'link'=>makeLink($db,'customer',$p['id'],null,604800)];
        }
        return $links;
    }
    if(!empty($c->options['dry_run']))denied('Open the customer page to continue.');
    if($c->name==='parcels.track_number')return trackNumbers($c);
    if(in_array($c->name,['parcels.send_track_code','parcels.open_with_code'],true))return trackCode($c,$c->name==='parcels.send_track_code');
    $link=$c->who['link']??missing();
    if($link['kind']!=='customer')missing();
    $p=parcel($c,$link['about_id'],true);
    if($p['hidden']||$p['made_at']<=now(-90*86400))missing();
    $id=$p['id'];
    if($c->name==='parcels.open_tracking_link')return ['number'=>$p['code'],'shop'=>$p['merchant_name']]+trackingView($c,$p,$link['proof']?'code':'link');
    if($c->name==='parcels.pick_time'){
        $today=(new \DateTimeImmutable('now',new \DateTimeZone(company($db)['zone'])))->format('Y-m-d');
        if(in_array($p['status'],['delivered','returning','returned','cancelled'],true)||$i['day']<$today||$i['day']>Rules\arrival($today,5)||gmdate('w',strtotime($i['day']))==='0')bad('Choose an available delivery time.');
        if(($i['instructions']??'')==='guard'&&$p['cash']&&!$p['paid_first'])bad('The courier needs to confirm payment first.');
        $values=['want_day'=>$i['day'],'want_slot'=>$i['slot'],'instructions'=>$i['instructions']??'call','who_takes'=>encode($i['who']??[]),'note'=>$i['note']??null];
        $problem=$db->one('SELECT * FROM problem WHERE parcel_id=? AND answered_at IS NULL ORDER BY opened_at DESC LIMIT 1',[$id]);
        if($problem){
            if($p['tries']>=3)bad('Please contact the courier about this parcel.');
            $c->update('problem',$problem['id'],['answer'=>'customer_picks','answer_day'=>$i['day'],'answer_slot'=>$i['slot'],'answered_by_kind'=>'customer','answered_at'=>now()]);
        }
        $c->update('parcel',$id,$values);
        return fields($i,['day','slot']);
    }
    if($c->name==='parcels.say_how'){
        if($p['status']!=='delivered')bad('You can rate the delivery after it arrives.');
        $data=['how'=>$i['how'],'text'=>$i['text']??null,'at'=>now()];
        if($db->row('how_it_went',$id,'parcel_id'))$c->update('how_it_went',$id,$data,'parcel_id');
        else $c->add('how_it_went',['parcel_id'=>$id]+$data,'parcel_id');
    }else{
        $return=$c->name==='parcels.ask_to_return';
        if($return){
            $days=$db->value('SELECT return_days FROM merchant_page WHERE merchant_id=?',[$p['merchant_id']])?:7;
            if(!$p['done_at']||$p['done_at']<now(-86400*$days)||$db->value('SELECT id FROM return_ask WHERE parcel_id=?',[$id]))bad('Ask the shop about this return.');
            $c->add('return_ask',['parcel_id'=>$id,'why'=>$i['why'],'at'=>now()]);
        }
        $c->add('problem',['parcel_id'=>$id,'why'=>'asked','found'=>$return?'Return requested · '.$i['why']:$i['text'],'opened_at'=>now(),'answer_by'=>now(86400)]);
    }
    return ['saved'=>true];
}

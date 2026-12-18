<?php
declare(strict_types=1);
namespace Inhouse;
use Inhouse\Rules;

function parcels(Context $c):mixed {
    return match(substr($c->name,8)){
        'list_orders'=>orderList($c),'track'=>trackOrder($c),'read_names'=>readNames($c),
        'read_file'=>readOrders($c),'add_order'=>addOrders($c),'undo_import'=>reverseOrders($c),
        'change_order','change_cash','return_parcel','mark_paid'=>editOrder($c),
        'find_many'=>findOrders($c),'price_order'=>priceOrder($c),'print_labels'=>labels($c),
        'list_pickups','add_pickup','ask_pickup','hand_over'=>pickups($c),
        'list_problems','answer_problem'=>problems($c),
        'list_runs','plan_run','undo_plan','assign_rider','send_runs','record_try'=>dispatchRuns($c),
        'list_cash','count_cash','close_cash','bank_cash'=>cash($c),
        'list_riders','pause_rider','scan','list_hubs','close_bag','send_bag','trace'=>depot($c),
        'list_merchants','add_merchant','shop_page','set_shop_page','set_merchant_can','invite_merchant',
        'answer_shop_request','set_shop_person','remove_shop_person','make_shop_key','stop_shop_key','set_shop_news','set_shop_sheet'=>merchants($c),
        'list_messages','set_message','answer_customer','message_customers'=>messages($c),
        'make_links','open_tracking_link','track_number','send_track_code','open_with_code','say_how','ask_shop','ask_to_return','pick_time'=>tracking($c),
        default=>denied()
    };
}
function many(array $values,int $max=500):array {
    if(!$values||count($values)>$max||!array_is_list($values))bad("Choose one to $max records.");
    foreach($values as $id)if(!is_string($id)||trim($id)===''||strlen($id)>180)bad('Use a valid number for every row.');
    return array_values(array_unique($values));
}
function shop(Context $c,?string $asked=null):array {
    $id=$c->shopId($asked);
    return $c->db->one('SELECT * FROM merchant WHERE id=? AND off_at IS NULL',[$id])??missing();
}
function hub(Context $c,?string $asked=null):array {
    $id=$asked??$c->db->setting('default_place');
    $row=$c->db->one('SELECT * FROM place WHERE id=? AND closed_at IS NULL',[$id])??missing();
    if(empty($c->who['merchant'])&&!isset($c->who['link']))$c->guard(null,0,$id);
    return $row;
}
function liveRates(Database $db,?int $version=null):array {
    $rate=$version?$db->row('rate_version',(string)$version,'version'):$db->one("SELECT * FROM rate_version WHERE state='live' AND (from_on IS NULL OR from_on<=?) ORDER BY from_on DESC, version DESC LIMIT 1",[gmdate('Y-m-d')]);
    return ['card'=>decode($rate['card']??null,contract('rules')),'version'=>$rate['version']??null];
}
const PARCEL_FROM=" FROM parcel p JOIN merchant m ON m.id=p.merchant_id LEFT JOIN place h ON p.hub_id=h.id
    LEFT JOIN stop s ON s.rowid=(SELECT max(s1.rowid) FROM stop s1 INNER JOIN run r1 ON s1.run_id=r1.id WHERE s1.parcel_id=p.id AND r1.state<>'closed')
    LEFT JOIN run r ON r.id=s.run_id LEFT JOIN person d ON d.id=r.rider_id
    LEFT JOIN try a ON a.rowid=(SELECT max(a1.rowid) FROM try a1 WHERE a1.parcel_id=p.id) ";
const PARCEL_SELECT='SELECT p.*,m.name AS merchant_name,m.plan,h.name AS hub_name,r.id AS run_id,r.code AS run_code,r.rider_id,d.name AS rider_name,
    s.id AS stop_id,s.n AS stop,s.eta,s.done_at AS tried_at,a.result,a.paid_by,a.reason,a.photo_id,a.signature,a.at AS attempted_at ';
function parcelScope(Context $c):array {
    $link=$c->who['link']??null;
    if($link)return match($link['kind']){
        'rider'=>['r.id=? AND r.rider_id=?',[$link['about_id'],$c->who['id']]],
        'customer'=>['p.id=?',[$link['about_id']]],
        default=>missing()
    };
    return $c->scope('p.hub_id','p.merchant_id','r.rider_id');
}
function parcel(Context $c,string $id,bool $internal=false):array {
    [$scope,$args]=parcelScope($c);
    $field=$internal?'p.id':'p.code';
    $row=$c->db->one(PARCEL_SELECT.PARCEL_FROM." WHERE ($scope) AND $field=? AND p.closed_at IS NULL",[...$args,$id])??missing();
    $c->guard($row);
    return $row;
}
function parcelView(Context $c,array $row,bool $rider=false):array {
    $names=$rider||$c->may('parcels.read_names',$row)&&(!isset($c->who['assistant'])||$c->who['assistant']['names_and_phones']);
    $out=fields($row,['their_number','area','merchant_name','plan','status','shelf','cash','tries','version','zone','stop','result','paid_by','rider_name','changed_by','changed_at','attempted_at','return_requested']);
    $out+=['id'=>$row['code'],'merchant'=>$row['merchant_id'],'hub'=>$row['hub_id'],'hubs'=>[$row['hub_name']??''],
        'price'=>$row['charge'],'weight_g'=>$row['weighs_g']??$row['said_g'],'paid'=>(bool)$row['paid_first'],'run'=>$row['run_code']??null,
        'rider'=>$row['rider_id']??null,'tried_run'=>!empty($row['tried_at'])?$row['run_code']:null,
        'day'=>$row['want_day'],'slot'=>$row['want_slot'],'time'=>$row['eta']??$row['want_slot'],'created_at'=>$row['made_at'],
        'info'=>$row['reason']??null,'held_by'=>match($row['held_by_kind']){
            'merchant'=>$row['merchant_name']??'Shop','rider'=>$row['rider_name']??'Rider','customer'=>'Customer',default=>$row['hub_name']??'Hub'
        }];
    if($names)$out+=fields($row,['phone','recipient','address','landmark','note','pieces','contents','lat','lng'])+['items'=>decode($row['items'])];
    else $out+=['phone'=>'Hidden','recipient'=>'Hidden','address'=>'Hidden'];
    if(isset($c->who['merchant']))unset($out['rider'],$out['changed_by'],$out['hubs'],$out['shelf']);
    return $out;
}
function orderList(Context $c):array {
    [$scope,$args]=parcelScope($c);$i=$c->input;
    $where=["($scope)",'p.closed_at IS NULL'];
    foreach(['hub'=>'p.hub_id=?','status'=>'p.status=?','merchant'=>'p.merchant_id=?','from'=>'p.made_at>=?','to'=>'substr(p.made_at,1,10)<=?'] as $key=>$predicate){
        if(isset($i[$key])){$where[]=$predicate;$args[]=$i[$key];}
    }
    if(!empty($i['over_a_day'])){$where[]='p.made_at<=?';$args[]=now(-86400);}
    $sql=PARCEL_SELECT.PARCEL_FROM.' WHERE '.implode(' AND ',$where).' ORDER BY p.made_at DESC,p.code DESC';
    $rows=[];$text=trim($i['text']??'');
    foreach($c->db->sql($sql,$args) as $row){
        $p=parcelView($c,$row);
        if($text!==''&&stripos(implode(' ',fields($p,['id','their_number','recipient','phone','area','merchant_name','address','run'])),$text)===false)continue;
        $rows[]=$p;
    }
    return ['rows'=>$rows,'total'=>count($rows),'cash'=>array_sum(array_column($rows,'cash')),'areas'=>$c->db->setting('areas')];
}
function findOrders(Context $c):array {
    $numbers=$c->input['numbers'];many($numbers);
    [$scope,$args]=parcelScope($c);
    $out=[];
    foreach($numbers as $value){
        $key=strtoupper(trim($value));$matches=[];
        $keys=['p.their_number=? COLLATE NOCASE'=>$key,'p.code=?'=>$key];
        if($c->may('parcels.read_names')&&(!isset($c->who['assistant'])||$c->who['assistant']['names_and_phones']))$keys['p.phone=?']=phone($value);
        foreach($keys as $sql=>$arg){
            $records=$c->db->all(PARCEL_SELECT.PARCEL_FROM." WHERE ($scope) AND p.closed_at IS NULL AND $sql ORDER BY p.made_at DESC LIMIT 100",[...$args,$arg]);
            if($records){$matches=array_map(fn($p)=>parcelView($c,$p),$records);break;}
        }
        $out[]=['number'=>$value,'matches'=>$matches];
    }
    return $out;
}
function readNames(Context $c):array {
    $row=parcel($c,$c->input['parcel']);
    return fields(parcelView($c,$row),['recipient','phone','address','landmark']);
}
function history(Context $c,array $p):array {
    $rows=$c->db->all('SELECT at,kind AS status,to_kind AS holder,note AS event,weight_g FROM custody WHERE parcel_id=? ORDER BY at,rowid',[$p['id']]);
    return $rows;
}
function trackOrder(Context $c):array {
    $p=parcel($c,$c->input['parcel']);
    if(isset($c->who['link']))return trackingView($c,$p,$c->who['link']['proof']?'code':'link');
    return ['parcel'=>parcelView($c,$p),'history'=>history($c,$p)];
}
function moveParcel(Context $c,array $p,string $status,string $kind,?string $to,array $changes=[],string $note=''):array {
    if($p['status']!==$status&&!in_array($status,contract('rules')['parcel_states'][$p['status']]??[],true))bad('That step does not follow this parcel status.');
    $saved=$c->update('parcel',$p['id'],['status'=>$status,'held_by_kind'=>$kind,'held_by_id'=>$to]+$changes);
    $c->add('custody',['parcel_id'=>$p['id'],'at'=>now(),'kind'=>$status,'from_kind'=>$p['held_by_kind'],'from_id'=>$p['held_by_id'],'to_kind'=>$kind,'to_id'=>$to,'note'=>$note,
        'weight_g'=>$changes['weighs_g']??null,'by'=>$c->who['id']??'link']);
    if($p['status']!==$status){
        if(in_array($status,['on_run','failed','delivered'],true)&&($o=$c->db->one('SELECT * FROM shop_order WHERE parcel_id=?',[$p['id']]))){
            $c->update('shop_order',$o['id'],['state'=>match($status){'on_run'=>'on_the_way','failed'=>'confirmed',default=>'delivered'}]);
            if($status==='delivered'&&$o['state']!=='delivered'){
                $shop=$c->db->row('shop',$o['shop_id']);
                $c->update('shop',$shop['id'],['owes'=>$shop['owes']-$o['total']]);
                postMoney($c,$o['total'],$shop['name'],'Collections','Delivery '.$p['code'],$o['id']);
            }
        }
        parcelNews($c,$saved,$status);
        $step=$status==='on_run'?'on_the_way':$status;
        $rule=$c->db->row('message_rule',$step,'step');
        if($rule&&$rule['is_on']&&!$saved['hidden']){
            $text=$rule['text'];
            if($base=$c->db->setting('public_url'))$text.=' '.rtrim($base,'/').'/#/t/'.makeLink($c->db,'customer',$saved['id'],null,604800);
            queueCustomer($c,$saved,$text,$step,$rule);
        }
    }
    return $saved;
}
function priceOrder(Context $c):array {
    $plan=isset($c->who['merchant'])?shop($c)['plan']:'standard';
    $zone=$c->db->setting('areas')[$c->input['area']]??bad('Choose a delivery area.');
    if($c->input['service']==='same_day'&&$zone==='next_day_city')$zone='same_day_city';
    return Rules\price_of_a_parcel(['zone'=>$zone,'plan'=>$plan]+$c->input,liveRates($c->db)['card']);
}
function shapeOrder(array $p):array {
    $result=[];
    foreach(['their_number','recipient','phone','address','area','contents','note','landmark'] as $field){
        $v=$p[$field]??($field==='recipient'?($p['name']??''):'');
        if(!is_string($v)||strlen($v)>1500)bad('Enter plain text for '.str_replace('_',' ',$field).'.');
        $result[$field]=trim($v);
    }
    $result['their_number']=strtoupper($result['their_number']);
    $result['phone']=phone($result['phone']);
    $paid=($p['paid']??false)===true;
    return $result+['weight_g'=>$p['weight_g']??0,'cash'=>$paid?0:($p['cash']??0),'pieces'=>is_int($p['pieces']??null)?max(1,$p['pieces']):1,'paid'=>$paid];
}
function orderError(array $row,array $areas):?string {
    return Rules\order_problem($row,$areas)??($row['recipient']===''?'recipient':(strlen($row['address'])<=3?'address':null));
}
function mapOrder(array $cells,array $columns,array $areas):array {
    $p=[];
    foreach($cells as $n=>$value){
        $key=$columns[$n]??'';
        if(in_array($key,['their_number','recipient','phone','address','area','contents','landmark','note','kg','cash','pieces','paid'],true))$p[$key]=trim((string)$value);
    }
    $p['paid']=in_array(strtolower($p['paid']??''),['yes','1','true','y'],true);
    $p['weight_g']=is_numeric($p['kg']??'1')?(int)round((float)($p['kg']??1)*1000):0;
    $p['pieces']=(int)($p['pieces']??1);
    try{$p['cash']=Rules\cents($p['cash']??0);}catch(\DomainException){$p['cash']=-1;}
    foreach(array_keys($areas) as $name)if(strcasecmp($p['area']??'',$name)===0)$p['area']=$name;
    return shapeOrder($p);
}
function readOrders(Context $c):array {
    $file=privateFile($c->db,$c->who,$c->input['file'],'orders');
    $columns=$c->input['columns']??[];$m=shop($c,$columns['merchant']??null);
    $rows=sheetRows($file['path']);
    array_shift($rows);
    $seen=[];$out=[];$areas=$c->db->setting('areas');$card=liveRates($c->db)['card'];
    foreach($rows as $cells){
        $p=mapOrder($cells,$columns,$areas);
        $key=$p['their_number'];
        $duplicate=isset($seen[$key])||(bool)$c->db->value('SELECT 1 FROM parcel WHERE merchant_id=? AND their_number=?',[$m['id'],$key]);
        $issue=orderError($p,$areas);
        if(!$issue&&$p['cash']>=2000000)$issue='cash';
        if(!$duplicate&&!$issue){
            $p['price']=Rules\price_of_a_parcel($p+['zone'=>$areas[$p['area']],'plan'=>$m['plan']],$card)['total'];
            $seen[$key]=true;
        }
        $out[]=$p+['merchant'=>$m['id'],'duplicate'=>$duplicate,'issue'=>$issue];
    }
    return $out;
}
function addOrders(Context $c):array {
    $input=$c->input;$db=$c->db;$from=$input['orders'];
    if(!$from||count($from)>500||!array_is_list($from))bad('Send one to 500 rows at a time.');
    $m=shop($c,$c->who['merchant']??$from[0]['merchant']??null);
    $hub=hub($c,isset($c->who['merchant'])?null:($from[0]['hub']??null));
    $areas=$db->setting('areas');
    if(($input['service']??'')==='same_day')foreach($areas as $name=>$zone)if($zone==='next_day_city')$areas[$name]='same_day_city';
    $rate=liveRates($db);
    $seen=$rows=$fix=$already=$valid=[];
    foreach($from as $item){
        if(!is_array($item))bad('Each order needs named fields.');
        if(isset($item['merchant'])&&$item['merchant']!==$m['id'])missing();
        $p=shapeOrder($item);
        $key=$p['their_number'];
        if(isset($seen[$key])||$db->value('SELECT 1 FROM parcel WHERE merchant_id=? AND their_number=?',[$m['id'],$key])){
            $already[]=$key;
            continue;
        }
        if($problem=orderError($p,$areas)){$fix[]=['their_number'=>$key,'field'=>$problem];continue;}
        $seen[$key]=true;
        $valid[]=$p;
        $rows[$key]=$p;
    }
    $out=Rules\place_many_orders(['orders'=>$valid,'areas'=>$areas,'plan'=>$m['plan']],$rate['card']);
    $out['fix']=$fix;$out['already_here']=$already;$out['added']=[];
    if(!$valid)return $out;
    $fileId=$input['file_id']??null;
    if($fileId)privateFile($db,$c->who,$fileId,'orders');
    else{
        $fileId=uid();
        $db->add('file',['id'=>$fileId,'name'=>'Typed orders','path'=>'','kind'=>'virtual','bytes'=>0,'sha256'=>digest(encode($valid)),
            'added_by'=>$c->who['id'],'added_at'=>now(),'merchant_id'=>$m['id']]);
    }
    $kind=isAssistant($c->who,$c->via)?'assistant':(isset($c->who['key'])?'key':(isset($input['file_id'])?'file':(isset($c->who['merchant'])?'page':'staff')));
    $batch=$c->add('import',['kind'=>$kind,'file_id'=>$fileId,'columns'=>'{}','merchant_id'=>$m['id'],'hub_id'=>$hub['id'],'added'=>count($valid),'skipped'=>count($fix)+count($already),'by'=>$c->who['id'],'at'=>now()]);
    $out['import']=$batch['id'];
    $pickup=null;
    if(!empty($input['pickup'])){
        if(!$c->may('parcels.ask_pickup',null))denied();
        $request=validate(catalog()['parcels.ask_pickup']['input'],$input['pickup']);
        $pickup=bookPickup($c,$m,$hub['id'],$request+['parcels'=>count($valid)],$batch['id']);
    }
    foreach($out['orders'] as $accepted){
        $p=$rows[$accepted['their_number']];
        $code='TC-'.str_pad((string)$db->serial('parcel',10000),5,'0',STR_PAD_LEFT);
        if(strlen($code)>8)bad('Choose a new parcel number prefix.');
        $row=$c->add('parcel',fields($p,['their_number','recipient','phone','address','area','contents','landmark','pieces','note','cash'])+[
            'code'=>$code,'merchant_id'=>$m['id'],'said_g'=>$p['weight_g'],'zone'=>$areas[$p['area']],'service'=>$input['service']??'next_day',
            'charge'=>$accepted['price'],'rate_version'=>$rate['version'],'came_by'=>$kind,'paid_first'=>(int)$p['paid'],'hub_id'=>$hub['id'],
            'held_by_id'=>$m['id'],'made_at'=>now(),'import_id'=>$batch['id'],'pickup_id'=>$pickup['id']??null]);
        $c->add('custody',['parcel_id'=>$row['id'],'at'=>now(),'kind'=>'new','to_kind'=>'merchant','to_id'=>$m['id'],'by'=>$c->who['id']]);
        parcelNews($c,$row,'made');
        $out['added'][]=['id'=>$code,'their_number'=>$p['their_number']];
    }
    $c->says='Added '.count($valid).' orders from '.$m['name'];
    return $out;
}
function reverseOrders(Context $c):array {
    [$scope,$args]=$c->scope('hub_id','merchant_id');
    $batch=$c->db->one("SELECT * FROM import WHERE ($scope) AND id=?",[...$args,$c->input['import']])??missing();
    $c->guard($batch);
    if($batch['undone_at']||$batch['at']<=now(-3600))fail('too_late','The first hour has passed, or this sheet was already undone.');
    $rows=$c->db->all('SELECT * FROM parcel WHERE import_id=? AND merchant_id=?',[$batch['id'],$batch['merchant_id']]);
    foreach($rows as $row){
        if($row['status']!=='new')fail('too_late','One or more orders have moved.');
        $c->update('parcel',$row['id'],['status'=>'cancelled','their_number'=>null,'closed_at'=>now()]);
    }
    foreach($c->db->all('SELECT id FROM pickup WHERE import_id=? AND merchant_id=?',[$batch['id'],$batch['merchant_id']]) as $r)$c->update('pickup',$r['id'],['state'=>'cancelled']);
    $c->update('import',$batch['id'],['undone_at'=>now()]);
    return ['removed'=>count($rows)];
}
function editOrder(Context $c):array {
    $i=$c->input;$p=parcel($c,$i['parcel']);$merchant=isset($c->who['merchant']);
    $c->version($p,parcelView($c,$p));
    $allowed=['recipient','phone','address','landmark','area','contents','note','pieces','weight_g','status'];
    if($c->name==='parcels.return_parcel'){
        moveParcel($c,$p,'returning',$p['held_by_kind'],$p['held_by_id'],['return_requested'=>1],$i['why']);
    }elseif($c->name==='parcels.mark_paid'){
        if($merchant||$p['paid_first']||$p['cash']!==$i['amount']||in_array($p['status'],['cancelled','delivered','returned'],true))bad('Check the unpaid amount before marking this as paid.');
        $c->update('parcel',$p['id'],['paid_first'=>1,'paid_reference'=>$i['reference']]);
    }else{
        if(in_array($p['status'],['cancelled','delivered','returned','returning'],true))bad('This order cannot be changed now.');
        if($c->name==='parcels.change_cash'){
            $c->guard($p,$i['amount']);
            if($p['paid_first'])bad('This parcel was already paid for.');
            if($merchant&&$p['status']!=='new'&&!$c->approver)$c->waiting='The courier must approve this change.';
            if($merchant&&isset($c->approver['merchant']))denied('A courier must check this amount.');
            $values=['cash'=>$i['amount']];
        }else{
            $values=fields($i['changes'],$allowed);
            if(!$values)bad('Choose a field to change.');
            if($merchant&&$p['status']==='on_run'&&array_diff(array_keys($values),['phone','note']))bad('Only the phone and note can change once a rider has it.');
            foreach($values as $key=>$value)if(!in_array($key,['pieces','weight_g'],true)&&(!is_string($value)||strlen($value)>1500))bad('Check the value for '.$key.'.');
            if(isset($values['phone']))$values['phone']=phone(validate(['type'=>'string','format'=>'phone'],$values['phone'],'phone'));
            foreach(['pieces','weight_g'] as $key)if(isset($values[$key])&&(!is_int($values[$key])||$values[$key]<1))bad('Enter a positive quantity.',$key);
            if(isset($values['weight_g'])){$values['said_g']=$values['weight_g'];unset($values['weight_g']);}
            if(isset($values['area']))$values['zone']=$c->db->setting('areas')[$values['area']]??bad('Choose a delivery area.');
        }
        $next=$values+$p;
        $values['charge']=Rules\price_of_a_parcel(['weight_g'=>$next['weighs_g']??$next['said_g']]+$next,liveRates($c->db,$p['rate_version'])['card'])['total'];
        if(isset($values['status'])){
            $status=$values['status'];unset($values['status']);
            if(!in_array($status,['cancelled','picked_up','at_hub','between_hubs'],true)||$merchant&&($status!=='cancelled'||$p['status']!=='new'))bad('Use the delivery, pickup or return page for this change.');
            moveParcel($c,$p,$status,$status==='cancelled'?'merchant':'hub',$status==='cancelled'?$p['merchant_id']:$p['hub_id'],$values);
        }else $c->update('parcel',$p['id'],$values);
    }
    $c->says='Changed '.$p['code'];
    return parcelView($c,parcel($c,$p['code']));
}
function labels(Context $c):array {
    $rows=[];
    foreach(many($c->input['parcels']) as $number){
        $p=parcel($c,$number);
        $copy=(int)$c->db->value('SELECT count(*) FROM label_print WHERE parcel_id=?',[$p['id']])+1;
        $c->add('label_print',['parcel_id'=>$p['id'],'label'=>$c->input['label'],'copy'=>$copy,'by'=>$c->who['id'],'at'=>now()]);
        $rows[]=parcelView($c,$p);
    }
    return ['parcels'=>$rows,'label'=>$c->input['label']];
}

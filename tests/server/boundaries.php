<?php
declare(strict_types=1);
namespace Inhouse;

function boundaries(Database $db,array $shop,string $parcel):void {
    foreach(['http://store.example','https://localhost/','https://127.0.0.1/','https://192.168.0.1/'] as $url){
        try{externalAddress($url);verify(false,'Unsafe callback');}catch(ActionError $e){}
    }
    $public=fn(array $numbers,string $address='customer')=>act($db,'parcels.track_number',compact('numbers'),[],compact('address'));
    $summary=passed($public([$parcel]),'Public status')[0];
    verify(array_keys($summary)===['place','area','day'],'Summary only');
    $new=passed(act($db,'parcels.make_links',['parcels'=>[$parcel]],$shop),'One customer link')[0];
    $auth=['link'=>digest($new['link'])];
    $detail=passed(act($db,'parcels.open_tracking_link',[],$auth),'Open the link');
    verify($detail['first_name']==='Private'&&$detail['to_pay']===50100,'Link can see amount');
    foreach(['signature','photo','phone','address','recipient','rider_phone','rider_first_name'] as $key)verify(!array_key_exists($key,$detail),'Private '.$key);
    $db->sql('UPDATE link SET ends_at=? WHERE token_hash=?',[now(-60),$auth['link']]);
    verify(!act($db,'parcels.open_tracking_link',[],$auth)['ok'],'Expired tracking link');
    $id=$db->value('SELECT id FROM parcel WHERE code=?',[$parcel]);
    $db->update('parcel',$id,['hidden'=>1]);
    $hidden=passed($public([$parcel]),'Hidden number');
    $unused=passed($public(['TC-00000']),'Unknown number');
    verify(encode($hidden)===encode($unused)&&$hidden===[null],'Hidden matches missing');
    $db->update('parcel',$id,['hidden'=>0]);
    for($batch=0;$batch<10;$batch++){
        $numbers=array_map(fn(int $n)=>'TC-'.(10000+$batch*50+$n),range(1,50));
        $answer=$public($numbers,'burst');
        verify($batch===0?$answer['ok']:($answer['code']??'')==='over_limit','Slow repeated lookups');
    }
    for($j=0;$j<2;$j++)passed(act($db,'parcels.send_track_code',compact('parcel'),[]),'Request a code');
    verify((int)$db->value('SELECT count(*) FROM track_code WHERE parcel_id=? AND used_at IS NULL',[$id])===1,'One active tracking code');
    sendDue($db);
    $text=file_get_contents($db->data.'/outgoing/setup-messages.txt');
    preg_match_all('/Your parcel code is (\d{6})/',$text,$m);
    $code=end($m[1]);
    verify(is_string($code),'Tracking code queued');
    $wrong=$code==='000000'?'111111':'000000';
    for($i=0;$i<6;$i++){
        $reply=passed(act($db,'parcels.open_with_code',['parcel'=>$parcel,'code'=>$i===5?$code:$wrong],[]),'Check the code');
        verify(!$reply['opened'],'Five mistakes lock the parcel');
    }
    $spec=['look_at'=>'parcels','last_days'=>1,'steps'=>[['field'=>'status','op'=>'eq','value'=>'delivered'],['group'=>'subject','order'=>'times','minimum'=>1]]];
    $day=$db->value('SELECT substr(at,1,10) FROM try LIMIT 1');
    $result=runBoundedQuery($db,$spec,$day,$day);
    verify(count($result['matches'])===1&&$result['matches'][0]['amount']===50100,'Isolated read returns the delivery');
    $spec['steps'][0]['value']="Shop's order; special terms";
    verify(!runBoundedQuery($db,$spec,$day,$day)['matches'],'Text remains a comparison value');
    $spec['steps'][0]['field']='private notes';
    try{compileCheck($spec);verify(false,'Unlisted field');}catch(ActionError $e){}
}

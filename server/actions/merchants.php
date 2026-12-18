<?php
declare(strict_types=1);
namespace Inhouse;

function merchantList(Context $c):array {
    $i=$c->input;
    [$scope,$args]=$c->scope('p.hub_id','m.id','r.rider_id');
    $default=decode($c->db->value('SELECT permissions FROM merchant_can WHERE merchant_id IS NULL')?:'{}');
    $where=["($scope)",'m.off_at IS NULL'];
    if(isset($i['text'])){$where[]='instr(lower(m.name),lower(?))>0';$args[]=$i['text'];}
    if(isset($i['plan'])){$where[]='m.plan=?';$args[]=$i['plan'];}
    $sql='SELECT m.*,count(p.id) AS weekly,sum(p.status="returned") AS returns,sum(p.status="delivered" AND p.tries<=1) AS firsts,
        sum(p.status="delivered") AS delivered,x.permissions FROM merchant m LEFT JOIN merchant_can x ON x.merchant_id=m.id
        LEFT JOIN parcel p ON p.merchant_id=m.id AND p.made_at>=? AND p.closed_at IS NULL
        WHERE '.implode(' AND ',$where).' GROUP BY m.id ORDER BY m.name';
    $rows=$c->db->all($sql,[now(-604800),...$args]);
    return array_map(function($r)use($default){
        return fields($r,['id','name','owner','phone','plan','weekly'])+['status'=>$r['state'],'back'=>$r['weekly']?(int)round(100*$r['returns']/$r['weekly']).'%':'',
            'first'=>$r['delivered']?(int)round(100*$r['firsts']/$r['delivered']).'%':'','paid'=>$r['pays_out'],'source'=>'Orders','defaults'=>(object)$default,'can'=>$r['permissions']?decode($r['permissions']):null];
    },$rows);
}
function getShopPage(Context $c):array {
    $m=shop($c,$c->input['merchant']??null);$db=$c->db;$id=$m['id'];
    $row=$db->row('merchant_page',$id,'merchant_id')??['name'=>$m['name'],'line'=>'','colour'=>'#1d4f91','address'=>''];
    $out=fields($row,['name','address','colour','line','phone','hours','logo_file','version'])+['plan'=>$m['plan'],'show'=>(object)decode($row['show']??null),
        'languages'=>decode($row['languages']??null,['English']),'messages'=>(object)decode($row['messages']??null),'can'=>(object)($c->who['rules']??[])];
    $out+=['people'=>[],'keys'=>[],'activity'=>[],'news'=>[]];
    if($c->may('parcels.set_shop_person')){
        $out['people']=$db->all('SELECT p.id,p.name,p.phone,m.can,(SELECT max(seen_at) FROM session WHERE person_id=p.id) AS last FROM person p JOIN merchant_person m ON p.id=m.person_id WHERE m.merchant_id=? AND m.left_at IS NULL',[$id]);
        foreach($out['people'] as &$p){
            $p['grants']=$db->all('SELECT role_id AS role FROM grant_ WHERE person_id=? AND ended_at IS NULL',[$p['id']]);
            $p['person_can']=decode($p['can']);unset($p['can']);
        }
        unset($p);
        $out['activity']=$db->all('SELECT l.n AS id,l.says,l.at,l.result FROM log l JOIN merchant_person m ON l.person_id=m.person_id WHERE m.merchant_id=? ORDER BY l.n DESC LIMIT 15',[$id]);
    }
    if($c->may('parcels.stop_shop_key')){
        $out['keys']=$db->all('SELECT id,name,kind,can,a_day,assistant_until AS until,last_used_at AS last_at,last_used_at AS last,used AS orders FROM shop_key WHERE merchant_id=? AND stopped_at IS NULL',[$id]);
        foreach($out['keys'] as &$key)$key['can']=decode($key['can']);
        unset($key);
        $out['requests']=[];
        if(!empty($c->who['shop_owner'])&&!isAssistant($c->who,$c->via)){
            $pending=$db->all('SELECT s.*,k.name FROM shop_batch_review s LEFT JOIN shop_key k ON k.id=s.key_id WHERE s.merchant_id=? AND s.person_id=? AND s.decision IS NULL AND s.ends_at>? AND (s.key_id IS NULL OR k.stopped_at IS NULL AND k.assistant_until>?) ORDER BY s.ends_at LIMIT 10',[$id,$c->who['id'],now(),now()]);
            foreach($pending as $r)$out['requests'][]=fields($r,['id','name','ends_at'])+['input'=>decode($db->open($r['input'])),'quote'=>decode($db->open($r['quote']))];
        }
        $out['news']=$db->all('SELECT url,events,is_on AS "on",last_ok_at,fails FROM shop_news WHERE merchant_id=?',[$id]);
        foreach($out['news'] as &$r)$r['events']=decode($r['events']);
        unset($r);
        $out['sheet']=$db->one('SELECT last_at,next_at,last_result FROM shared_sheet WHERE merchant_id=? AND stopped_at IS NULL',[$id]);
    }
    return $out;
}
function setShopPage(Context $c):array {
    $i=$c->input;$db=$c->db;
    $m=shop($c,$i['merchant']??null);
    $id=$m['id'];$row=$db->row('merchant_page',$id,'merchant_id');
    $slug=strtolower(trim($i['address']??$row['address']??''));
    $reserved=explode(' ','api app demo docs m t r v c o q mcp trial data install server setup tools assets track parcels pay plan checks visits access guide sign-in admin lib');
    if(!preg_match('/^[a-z][a-z0-9-]{2,29}$/D',$slug)||in_array($slug,$reserved,true)||$db->value('SELECT 1 FROM merchant_page WHERE address=? AND merchant_id<>?',[$slug,$id]))bad('Choose another shop address.');
    $colour=$i['colour']??$row['colour']??'#1d4f91';
    if(!preg_match('/^#[0-9a-f]{6}$/iD',$colour))bad('Choose a six digit colour.');
    $data=['name'=>trim($i['name']??$row['name']??$m['name']),'colour'=>$colour,'address'=>$slug,'line'=>$i['line']??$row['line']??''];
    if($data['name']===''||strlen($data['name'])>100||strlen($data['line'])>200)bad('Use a short shop name and a short line.');
    foreach(['show','messages'] as $key)if(isset($i[$key])){
        foreach($i[$key] as $v)if(!is_bool($v))bad('Choose on or off.');
        $data[$key]=encode((object)$i[$key]);
    }
    if(isset($i['languages']))$data['languages']=encode(array_values(array_intersect(['English','Swahili'],$i['languages'])));
    if(isset($i['logo']))$data['logo_file']=privateFile($db,$c->who,$i['logo'],'brand')['id'];
    if($row)$c->update('merchant_page',$id,$data,'merchant_id');
    else $c->add('merchant_page',['merchant_id'=>$id]+$data,'merchant_id');
    return $data;
}
function setMerchantCan(Context $c):array {
    $i=$c->input;$id=$i['merchant']??null;$db=$c->db;
    if($id)shop($c,$id);
    $valid=array_column(contract('roles')['roles'],null,'id')['merchant']['can'];
    foreach($i['can'] as $key=>$value)if(!in_array($key,$valid,true)||!is_bool($value))bad('Choose a permission for this shop.');
    $row=$db->one('SELECT rowid,* FROM merchant_can WHERE merchant_id IS ?',[$id]);
    $data=['permissions'=>encode((object)$i['can']),'changed_by'=>$c->who['id']];
    if($row)$c->update('merchant_can',(string)$row['rowid'],$data,'rowid');
    else{
        $rowid=(string)$db->serial('merchant_can');
        $c->add('merchant_can',['rowid'=>$rowid,'merchant_id'=>$id]+$data,'rowid');
    }
    return ['merchant'=>$id,'can'=>$i['can']];
}
function createShopPerson(Context $c,array $m,string $name,string $number,string $role,array $rights,bool $owner=false):string {
    $db=$c->db;
    $number=phone($number);
    if($db->value('SELECT 1 FROM person WHERE phone=?',[$number]))bad('This phone already belongs to an account.');
    $person=$c->add('person',['name'=>$name,'phone'=>$number,'state'=>'invited','company_id'=>$c->who['company']]);
    $id=$person['id'];
    $c->add('merchant_person',['person_id'=>$id,'merchant_id'=>$m['id'],'is_owner'=>(int)$owner,'can'=>encode($rights),'added_by'=>$c->who['id'],'added_at'=>now()],'person_id');
    $c->add('grant_',['person_id'=>$id,'role_id'=>$role,'given_at'=>now(),'given_by'=>$c->who['id']]);
    queueNotice($db,$number,'Your shop account for '.$m['name'].' is ready. Open the courier workspace and sign in with this phone.','invitation');
    return $id;
}
function shopPerson(Context $c):array {
    $i=$c->input;$db=$c->db;
    $m=shop($c,$i['merchant']??null);$id=$i['person']??null;
    if($id){
        $row=$db->one('SELECT * FROM merchant_person WHERE person_id=? AND merchant_id=? AND left_at IS NULL',[$id,$m['id']])??missing();
        if($row['is_owner']||$c->who['id']===$id)denied('The owner keeps control of this account.');
    }
    if($c->name==='parcels.remove_shop_person'){
        $c->update('merchant_person',$id,['left_at'=>now()],'person_id');
        $c->update('person',$id,['state'=>'left','left_on'=>gmdate('Y-m-d')]);
        revoke($db,$id);
        $db->sql('UPDATE grant_ SET ended_at=? WHERE person_id=? AND ended_at IS NULL',[now(),$id]);
        return ['removed'=>$id];
    }
    $can=many($i['can']);$role=null;
    foreach(contract('roles')['roles'] as $r)if(str_starts_with($r['id'],'merchant_')&&!array_diff($can,$r['can'])&&!array_diff($r['can'],$can))$role=$r['id'];
    if(!$role)bad('Choose a packing, customer or accounts role.');
    foreach($can as $right){
        $allowed=false;
        foreach(catalog() as $a)if($a['needs']===$right&&$c->may($a['name'])){$allowed=true;break;}
        if(!$allowed)denied('You cannot give a permission you do not have.');
    }
    if(!$id){
        if(empty($i['phone'])||empty($i['name']))bad('Enter a name and a phone number.');
        $id=createShopPerson($c,$m,$i['name'],$i['phone'],$role,$can);
    }else{
        $p=fields($i,['name','phone']);
        if(isset($p['phone']))$p['phone']=phone($p['phone']);
        $c->update('person',$id,$p);
        $c->update('merchant_person',$id,['can'=>encode($can)],'person_id');
        $db->sql('UPDATE grant_ SET ended_at=? WHERE person_id=? AND ended_at IS NULL',[now(),$id]);
        $c->add('grant_',['person_id'=>$id,'role_id'=>$role,'given_at'=>now(),'given_by'=>$c->who['id']]);
        revoke($db,$id);
    }
    return compact('id','role');
}
function shopKey(Context $c):array {
    $i=$c->input;$db=$c->db;$m=shop($c);
    if(!$c->who['shop_owner']||isset($c->who['key'])||isAssistant($c->who,$c->via))denied('The shop owner must manage keys in person.');
    if($c->name==='parcels.stop_shop_key'){
        $key=$db->one('SELECT * FROM shop_key WHERE id=? AND merchant_id=? AND stopped_at IS NULL',[$i['key'],$m['id']])??missing();
        $c->update('shop_key',$key['id'],['stopped_at'=>now()]);
        $db->sql('UPDATE shared_sheet SET stopped_at=? WHERE key_id=?',[now(),$key['id']]);
        return ['stopped'=>$key['id']];
    }
    $secret=token();
    if($c->name==='parcels.set_shop_news'){
        externalAddress($i['url']);
        $events=many($i['events'],20);
        if(array_diff($events,['made','picked_up','at_hub','between_hubs','on_run','failed','returning','returned','delivered','cancelled']))bad('Choose the events to send.');
        $db->sql('UPDATE shop_news SET is_on=0 WHERE merchant_id=?',[$m['id']]);
        $row=$c->add('shop_news',['merchant_id'=>$m['id'],'url'=>$i['url'],'secret'=>$db->seal($secret),'events'=>encode($events),'is_on'=>(int)$i['on']]);
        return ['id'=>$row['id'],'secret'=>$secret];
    }
    $isSheet=$c->name==='parcels.set_shop_sheet';
    $can=$isSheet?['parcels.orders.add']:many($i['can']);
    if(array_diff($can,contract('roles')['shop_keys']['may_have']))denied();
    foreach($can as $perm){
        $ok=false;
        foreach(catalog() as $a)if($a['needs']===$perm&&$c->may($a['name']))$ok=true;
        if(!$ok)denied();
    }
    if($isSheet)externalAddress($i['url']);
    $key=$c->add('shop_key',['merchant_id'=>$m['id'],'name'=>$i['name']??'Order sheet','kind'=>$isSheet?'sheet':'site',
        'assistant_until'=>!$isSheet&&!empty($i['assistant'])?now(90*86400):null,'key_hash'=>digest($secret),'ends_with'=>substr($secret,-4),'can'=>encode($can),'a_day'=>$i['a_day']??2000,
        'made_by'=>$c->who['id'],'made_at'=>now()]);
    if($isSheet){
        $old=$db->one('SELECT * FROM shared_sheet WHERE merchant_id=?',[$m['id']]);
        $data=['merchant_id'=>$m['id'],'url'=>$db->seal($i['url']),'key_id'=>$key['id'],'next_at'=>now(),'stopped_at'=>null];
        if($old){
            $c->update('shop_key',$old['key_id'],['stopped_at'=>now()]);
            $c->update('shared_sheet',$old['id'],$data);
        }else $c->add('shared_sheet',$data);
        return ['id'=>$key['id']];
    }
    return ['id'=>$key['id'],'secret'=>$secret];
}
function merchants(Context $c):mixed {
    $i=$c->input;
    switch($c->name){
        case 'parcels.list_merchants':return merchantList($c);
        case 'parcels.add_merchant':
            if(!in_array($i['plan'],['small_shop','large_shop','standard'],true))bad('Choose a rate plan.');
            return $c->add('merchant',['name'=>$i['name'],'phone'=>phone($i['phone']),'plan'=>$i['plan'],'state'=>'Waiting','joined_on'=>gmdate('Y-m-d')]);
        case 'parcels.invite_merchant':
            $list=many($i['merchants']);
            foreach($list as $id){
                $m=shop($c,$id);
                if(!$c->db->value('SELECT 1 FROM merchant_person WHERE merchant_id=? AND is_owner=1 AND left_at IS NULL',[$id])){
                    createShopPerson($c,$m,$m['owner']?:$m['name'],$m['phone'],'merchant',[],true);
                }
                $c->update('merchant',$id,['invited_at'=>now(),'state'=>'Invited']);
            }
            return ['invited'=>count($list)];
        case 'parcels.answer_shop_request':return answerBatch($c);
        case 'parcels.shop_page':return getShopPage($c);
        case 'parcels.set_shop_page':return setShopPage($c);
        case 'parcels.set_merchant_can':return setMerchantCan($c);
        case 'parcels.set_shop_person':
        case 'parcels.remove_shop_person':return shopPerson($c);
        default:return shopKey($c);
    }
}
function queueCustomer(Context $c,array $p,string $text,string $step='manual',?array $rule=null):void {
    $db=$c->db;
    $channels=decode($rule['channels']??null,['SMS']);
    $message=$c->add('message',['parcel_id'=>$p['id'],'merchant_id'=>$p['merchant_id'],'step'=>$step,'channel'=>$channels[0]??'SMS',
        'way'=>'out','text'=>$text,'at'=>now(),'state'=>'waiting']);
    $at=now();
    if($step!=='on_the_way'&&isset($rule['quiet_from'],$rule['quiet_to'])){
        $date=new \DateTimeImmutable('now',new \DateTimeZone(company($db)['zone']));
        $time=$date->format('H:i');
        $from=$rule['quiet_from'];$to=$rule['quiet_to'];
        if($from>$to?($time>=$from||$time<$to):($time>=$from&&$time<$to)){
            $resume=$date->modify(($time>=$to?'tomorrow ':'today ').$to);
            $at=gmdate('Y-m-d\TH:i:s\Z',$resume->getTimestamp());
        }
    }
    queueNotice($db,$p['phone'],$text,'parcel',null,$message['id'],$at);
}
function messages(Context $c):mixed {
    $db=$c->db;$i=$c->input;
    if($c->name==='parcels.list_messages'){
        [$scope,$args]=$c->scope('p.hub_id','p.merchant_id');
        if(isset($i['parcel'])){$scope.=' AND p.code=?';$args[]=$i['parcel'];}
        if(!empty($i['needs_person']))$scope.=" AND m.state='needs_person'";
        $messages=$db->all("SELECT m.id,p.code AS parcel,m.state,m.at,m.text FROM message m JOIN parcel p ON p.id=m.parcel_id WHERE $scope ORDER BY m.at DESC LIMIT 250",$args);
        $rules=isset($c->who['merchant'])?[]:$db->all('SELECT step,is_on AS "on",text,channels,quiet_from,quiet_to FROM message_rule');
        foreach($rules as &$rule)$rule['channels']=decode($rule['channels']);
        return compact('rules','messages');
    }
    if($c->name==='parcels.set_message'){
        $data=fields($i,['text','quiet_from','quiet_to']);
        if(isset($i['channels']))$data['channels']=encode($i['channels']);
        if(isset($i['on']))$data['is_on']=(int)$i['on'];
        return $c->update('message_rule',$i['step'],$data,'step');
    }
    $ids=many($i['parcels']??[$i['parcel']]);
    foreach($ids as $code)queueCustomer($c,parcel($c,$code),$i['text']);
    return ['queued'=>count($ids)];
}

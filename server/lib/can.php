<?php
declare(strict_types=1);
namespace Inhouse;

function phone(string $s):string {
    return preg_replace('/[\s()\-]/','',trim($s));
}
function validate(array $schema,mixed $value,string $field='input'):mixed {
    $label=ucfirst(str_replace('_',' ',$field));
    $type=$schema['type']??null;
    $valid=match($type){
        'object'=>is_array($value)&&(!$value||!array_is_list($value)),
        'array'=>is_array($value)&&array_is_list($value),
        'boolean'=>is_bool($value),'integer'=>is_int($value),
        'number'=>is_int($value)||is_float($value)&&is_finite($value),
        'string'=>is_string($value)&&strlen($value)<65536,
        null=>true,default=>false
    };
    if(!$valid)bad("$label has the wrong type.",$field);
    if(isset($schema['enum'])&&!in_array($value,$schema['enum'],true))bad("$label is not one of the choices.",$field);
    if($type==='object'){
        $properties=$schema['properties']??[];
        foreach($schema['required']??[] as $key)if(!isset($value[$key])||$value[$key]==='')bad('Enter '.str_replace('_',' ',$key).'.',$key);
        foreach($value as $key=>$item){
            if(in_array($key,['prototype','constructor','__proto__'],true)||!isset($properties[$key])&&($schema['additionalProperties']??true)===false)bad("Unexpected field in $label.",$field);
            if(isset($properties[$key]))$value[$key]=validate($properties[$key],$item,(string)$key);
        }
        foreach($properties as $key=>$prop)if(!array_key_exists($key,$value)&&array_key_exists('default',$prop))$value[$key]=$prop['default'];
    }elseif($type==='array'){
        if(isset($schema['items']))foreach($value as $index=>$item)$value[$index]=validate($schema['items'],$item,$field);
    }elseif($type==='string'){
        if(isset($schema['pattern'])&&!preg_match('~'.$schema['pattern'].'~Du',$value))bad("Check the format of $field.",$field);
        $ok=match($schema['format']??null){
            'id','file'=>trim($value)!==''&&strlen($value)<=256&&!preg_match('/[\x00-\x1f]/',$value),
            'phone'=>preg_match('/^\+?[0-9]{8,15}$/D',phone($value)),
            'time'=>preg_match('/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/D',$value),
            'date'=>preg_match('/^\d{4}-\d\d-\d\d$/D',$value)&&\DateTimeImmutable::createFromFormat('!Y-m-d',$value)?->format('Y-m-d')===$value,
            'date-time'=>preg_match('/^\d{4}-\d\d-\d\dT\d\d:\d\d/',$value)&&strtotime($value)!==false,
            'email'=>filter_var($value,FILTER_VALIDATE_EMAIL)!==false,
            default=>true
        };
        if(!$ok)bad("Check the format of $field.",$field);
    }elseif(in_array($type,['integer','number'],true)){
        if($value<($schema['minimum']??-9007199254740991)||$value>($schema['maximum']??9007199254740991))bad("$label is outside its allowed range.",$field);
    }
    return $value;
}
function personnel(Database $db,string $id):array {
    $p=$db->one("SELECT id,company_id AS company,name,state,phone,language FROM person WHERE id=? AND state='active' AND (left_on IS NULL OR left_on>?)",[$id,gmdate('Y-m-d')]);
    if(!$p)denied('Your access has ended. Ask the owner to review it.');
    $p['grants']=$db->all('SELECT g.id,g.role_id AS role,g.place_id AS place,r.scope,r.can,r.limits FROM grant_ g JOIN role r ON g.role_id=r.id WHERE g.person_id=? AND g.ended_at IS NULL AND (g.until_at IS NULL OR g.until_at>?) AND r.off_at IS NULL',[$id,now()]);
    foreach($p['grants'] as &$grant){
        $grant['can']=decode($grant['can']);$grant['limits']=decode($grant['limits']);
    }
    unset($grant);
    $p['role']=$p['grants'][0]['role']??'';
    $shop=$db->one('SELECT m.merchant_id,m.can,m.is_owner,m.left_at,s.name FROM merchant_person m JOIN merchant s ON s.id=m.merchant_id WHERE m.person_id=? AND s.off_at IS NULL',[$id]);
    if($shop){
        if($shop['left_at'])denied();
        $p['merchant']=$shop['merchant_id'];
        $p['shop_name']=$shop['name'];
        $p['shop_owner']=(bool)$shop['is_owner'];
        if(!$shop['is_owner'])$p['person_can']=decode($shop['can']);
        $p['rules']=[];
        foreach($db->all('SELECT permissions FROM merchant_can WHERE merchant_id IS NULL OR merchant_id=? ORDER BY merchant_id IS NOT NULL',[$p['merchant']]) as $row)$p['rules']=array_replace($p['rules'],decode($row['permissions']));
    }elseif($db->value('SELECT 1 FROM merchant_person WHERE person_id=?',[$id]))denied();
    return $p;
}
function identity(Database $db,array $auth):array {
    if(isset($auth['link'])){
        $link=$db->one('SELECT * FROM link WHERE token_hash=? AND ends_at>? AND revoked_at IS NULL',[$auth['link'],now()]);
        if(!$link)missing();
        if($link['kind']==='rider'&&!$db->value("SELECT 1 FROM run WHERE id=? AND state IN ('sent','out','back') AND rider_id=?",[$link['about_id'],$link['person_id']]))missing();
        if($link['kind']==='visits'&&!$db->value('SELECT 1 FROM route WHERE id=? AND person_id=? AND sent_at IS NOT NULL',[$link['about_id'],$link['person_id']]))missing();
        $p=$link['person_id']?personnel($db,$link['person_id']):['id'=>null,'name'=>'Visitor'];
        return $p+['link'=>$link];
    }
    if(isset($auth['bearer'])){
        $key=$db->one('SELECT * FROM shop_key WHERE key_hash=? AND stopped_at IS NULL',[$auth['bearer']]);
        if($key){
            $p=personnel($db,$key['made_by']);
            if(($p['merchant']??null)!==$key['merchant_id'])denied();
            if($key['assistant_until']&&($key['assistant_until']<=now()||empty($p['shop_owner'])))denied('This assistant key has ended.');
            $key['can']=decode($key['can']);
            return $p+['key'=>$key];
        }
        $bot=$db->one('SELECT * FROM assistant WHERE key_hash=? AND stopped_at IS NULL AND until_at>?',[$auth['bearer'],now()]);
        if(!$bot||!$bot['acts_for'])denied('This key has expired or been turned off.');
        $bot['can']=decode($bot['can']);
        return personnel($db,$bot['acts_for'])+['assistant'=>$bot];
    }
    if(isset($auth['session'])){
        $s=$db->one('SELECT * FROM session WHERE id_hash=? AND ends_at>? AND revocation IS NULL AND (shared_device=0 OR seen_at>?)',[$auth['session'],now(),now(-1200)]);
        if(!$s)denied('Sign in again to continue.');
        return personnel($db,$s['person_id'])+['session'=>$s['id_hash']];
    }
    if(isset($auth['internal_person']))return personnel($db,$auth['internal_person']);
    return ['id'=>null,'name'=>'Visitor'];
}
function isAssistant(array $who,string $via):bool {
    return isset($who['assistant'])||isset($who['key']['assistant_until'])||in_array($via,['browser_tool','mcp'],true);
}
function scopeAllows(array $who,array $grant,?array $row,?string $place):bool {
    return match($grant['scope']){
        'all'=>true,
        'own'=>!$place||$grant['place']===$place,
        'own_run'=>!$row||($row['rider_id']??$row['rider']??null)===$who['id'],
        'own_route'=>!$row||($row['assigned_to']??$row['person_id']??null)===$who['id'],
        'own_records'=>!$row||(isset($who['merchant'])?($row['merchant_id']??$row['merchant']??null)===$who['merchant']:($row['person_id']??$row['owner_id']??null)===$who['id']),
        default=>false
    };
}
function can(array $who,array $action,?array $row=null,?string $place=null,int $amount=0,string $via='page'):array {
    $rules=contract('roles');$name=$action['name'];$permission=$action['needs'];
    $yes=['ok'=>true];$no=['ok'=>false,'code'=>'not_allowed'];$outside=['ok'=>false,'code'=>'not_found'];
    if($action['places']==='anyone'&&in_array($name,$rules['links']['anyone'],true))return $yes;
    if(isset($who['link'])){
        $link=$who['link'];
        if(!in_array($name,$rules['links'][$link['kind']]??[],true))return $outside;
        if($row&&!in_array($link['about_id'],[$row['id']??null,$row['run_id']??null,$row['route_id']??null,$row['count_id']??null],true))return $outside;
        return $yes;
    }
    if(empty($who['id']))return $no;
    if($row&&isset($row['company_id'])&&$row['company_id']!==$who['company'])return $outside;
    $assistant=isAssistant($who,$via);
    if($assistant&&(in_array($name,$rules['assistants']['never'],true)||in_array($name,['parcels.answer_shop_request','access.undo','access.resolve_conflict','access.set_map'],true)))return $no;
    if($assistant&&isset($who['merchant'])&&(!in_array($permission,$rules['shop_keys']['may_have'],true)||($action['kind']!=='read'&&$name!=='parcels.add_order')||$name==='parcels.add_order'&&empty($who['shop_owner'])))return $no;
    if(isset($who['assistant'])&&!in_array($name,$who['assistant']['can'],true))return $no;
    if(isset($who['merchant'])){
        if($row&&($row['merchant_id']??$row['merchant']??null)!==$who['merchant'])return $outside;
        if(($who['rules'][$permission]??true)===false||isset($who['person_can'])&&!in_array($permission,$who['person_can'],true))return $no;
        if(($assistant||isset($who['key']))&&in_array($permission,$rules['shop_keys']['never'],true))return $no;
    }
    if(isset($who['key'])){
        if(!in_array($permission,$rules['shop_keys']['may_have'],true)||!in_array($permission,$who['key']['can'],true)||in_array($name,['parcels.make_links','parcels.mark_paid'],true))return $no;
    }
    $conflict=['pay.approve_run'=>'made_by','pay.release_line'=>'held_by','pay.change_account'=>'typed_by','access.answer'=>'asked_by','checks.decide'=>'about_id'];
    if($row&&isset($conflict[$name])&&($row[$conflict[$name]]??null)===$who['id'])return $no;
    $place=$row['place_id']??$row['hub_id']??$place;
    $held=false;$scope=false;
    foreach($who['grants']??[] as $grant){
        if(!in_array($permission,$grant['can'],true))continue;
        $held=true;
        if(!scopeAllows($who,$grant,$row,$place))continue;
        $scope=true;
        if($action['asks_a_person']&&$amount>($grant['limits']['approve_money']??PHP_INT_MAX))continue;
        if($assistant&&$action['asks_a_person'])return $yes+['waiting'=>'A person must confirm this action.'];
        return $yes;
    }
    if(!$held)return $no;
    if(!$scope)return $outside;
    return $yes+['waiting'=>'The amount is above your approval limit.','limit'=>true];
}
function insist(array $verdict):void {
    if($verdict['ok'])return;
    if($verdict['code']==='not_found')missing();
    denied();
}
function within(array $who,array $action,string $placeColumn,?string $merchantColumn=null,?string $riderColumn=null,?string $personColumn=null):array {
    // Column expressions are fixed by the calling action. Bound values always come from the account.
    if(isset($who['link']))missing();
    $ors=[];$params=[];
    foreach($who['grants']??[] as $role){
        if(!in_array($action['needs'],$role['can'],true))continue;
        if($role['scope']==='all'&&!isset($who['merchant']))return ['1',[]];
        [$column,$id]=match($role['scope']){
            'own'=>[$placeColumn,$role['place']],
            'own_run'=>[$riderColumn,$who['id']],
            'own_route'=>[$personColumn,$who['id']],
            'own_records'=>isset($who['merchant'])?[$merchantColumn,$who['merchant']]:[$personColumn,$who['id']],
            default=>[null,null]
        };
        if($column&&$id){$ors[]=$column.'=?';$params[]=$id;}
    }
    return [$ors?'('.implode(' OR ',$ors).')':'0',$params];
}

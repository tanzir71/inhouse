<?php
declare(strict_types=1);
namespace Inhouse;

function appKeys(Context $c):array {
    $db=$c->db;$i=$c->input;
    if(isAssistant($c->who,$c->via)||isset($c->who['key']))denied();
    if($c->name==='access.list_apps'){
        $out=[];
        foreach($db->all('SELECT id,name,made_by,made_at,stopped_at,actions FROM app_key ORDER BY made_at DESC') as $key)
            $out[]=array_replace($key,['actions'=>decode($key['actions'])]);
        return $out;
    }
    if($c->name==='access.stop_app'){
        $row=$db->row('app_key',$i['app'])??missing();
        $c->update('app_key',$row['id'],['stopped_at'=>now()]);
        return ['stopped'=>$row['id']];
    }
    if(!trim($i['name'])||!$i['actions']||count($i['actions'])>500)bad('Give the app a name and choose actions.');
    foreach($i['actions'] as $name){
        $action=catalog()[$name]??missing();
        if(in_array($action['places'],['link','anyone'],true)||!$c->may($name))denied('Choose actions you can use at work.');
    }
    $secret=token();
    $key=$c->add('app_key',['name'=>trim($i['name']),'key_hash'=>digest($secret),'actions'=>encode(array_unique($i['actions'])),'made_at'=>now(),'made_by'=>$c->who['id']]);
    return ['id'=>$key['id'],'secret'=>$secret];
}
function appDecision(Database $db,array $auth,array $input):array {
    $hash=$auth['bearer']??denied();
    return $db->atomic(function()use($db,$hash,$input){
        $key=$db->one('SELECT * FROM app_key WHERE key_hash=? AND stopped_at IS NULL',[$hash])??denied();
        $action=$input['action']??'';
        if(!is_string($action)||!in_array($action,decode($key['actions']),true))denied();
        $a=catalog()[$action]??denied();$by=personnel($db,$key['made_by']);
        if(!can($by,catalog()['access.connect_app'])['ok']||!can($by,$a)['ok'])denied();
        $who=personnel($db,validate(['type'=>'string','format'=>'id'],$input['person']??null,'person'));
        $place=isset($input['place'])?validate(['type'=>'string','format'=>'id'],$input['place'],'place'):null;
        if($place&&!$db->value('SELECT 1 FROM place WHERE id=? AND closed_at IS NULL',[$place]))missing();
        $record=fields($input['record']??[],['id','owner_id','person_id','rider_id','merchant_id','made_by','held_by','asked_by','typed_by','about_id','assigned_to']);
        foreach($record as $id)validate(['type'=>'string','format'=>'id'],$id,'record');
        $amount=validate(['type'=>'integer','minimum'=>0],$input['amount']??0,'amount');
        $limit=$db->setting('two_people_over',[])+contract('roles')['two_people_over'];
        $required=['pay.approve_run'=>'made_by','pay.release_line'=>'held_by','pay.change_account'=>'typed_by','access.answer'=>'asked_by','checks.decide'=>'about_id'];
        $ok=false;
        foreach($who['grants'] as $grant){
            if($grant['scope']==='own'&&!$place)continue;
            $decision=can(array_replace($who,['grants'=>[$grant]]),$a,$record,$place,$amount);
            if($decision['ok']&&!isset($decision['waiting'])){$ok=true;break;}
        }
        if(isset($required[$action])&&!isset($record[$required[$action]])||$amount>($limit[$action]??PHP_INT_MAX))$ok=false;
        $logOnly=($input['log_only']??false)===true;
        $out=['ok'=>true,'allowed'=>$ok,'log_only'=>$logOnly];
        journal($db,$who,'access.app_decision',['ok'=>$ok,'code'=>'not_allowed'],['via'=>'system','place'=>$place],[],
            $key['name'].' · '.$action.' · '.($ok?'allowed':'denied').($logOnly?' · log only':''));
        return $out;
    });
}

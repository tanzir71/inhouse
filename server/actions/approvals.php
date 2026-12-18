<?php
declare(strict_types=1);
namespace Inhouse;

function requests(Context $c):array {
    $db=$c->db;$i=$c->input;$who=$c->who;
    if($c->name==='access.ask'){
        $action=catalog()[$i['action']]??missing();
        if(strtotime($i['until'])<=time()||$action['places']==='anyone'||!empty($who['merchant']))bad('Choose an internal action and a future end time.');
        if(isset($i['place'])&&!$db->row('place',$i['place']))missing();
        $saved=$c->add('approval',['action'=>$i['action'],'input'=>$db->seal(encode($i)),'place_id'=>$i['place']??null,'why'=>$i['why'],
            'asked_by'=>$who['id'],'asked_at'=>now(),'needs_from'=>$action['needs'],'ends_at'=>now(259200),
            'context'=>encode(['kind'=>'grant','until'=>gmdate('Y-m-d\TH:i:s\Z',strtotime($i['until']))])]);
        return ['request'=>$saved['id'],'until'=>$saved['ends_at']];
    }
    if($c->name==='access.take_back'){
        $row=$db->row('approval',$i['request'])??missing();
        if($row['asked_by']!==$who['id']||$row['state']!=='waiting')missing();
        $c->update('approval',$row['id'],['state'=>'taken_back']);
        return ['request'=>$row['id'],'state'=>'withdrawn'];
    }
    [$scope,$args]=$c->scope('a.place_id',null,null,'a.asked_by');
    $rows=$db->all("SELECT a.id,a.action,a.context,a.input,a.why AS note,a.amount,a.place_id AS place,a.asked_by,a.asked_by_assistant AS assistant,a.asked_at AS at,
        a.ends_at AS until,a.state,a.answered_by,a.answered_at,a.note AS answer,p.name AS author
        FROM approval a JOIN person p ON a.asked_by=p.id WHERE ($scope) OR a.asked_by=? ORDER BY a.asked_at DESC",[...$args,$who['id']]);
    $out=[];
    foreach($rows as $r){
        $meta=decode($r['context']);$body=$r['input'];unset($r['input'],$r['context']);
        if(isset($who['merchant'])&&($meta['merchant']??null)!==$who['merchant'])continue;
        if(($meta['via']??null)==='browser_tool')$r['assistant']='Browser assistant';
        if(isset($meta['kind'])){$r['kind']=$meta['kind'];$r['grant_until']=$meta['until']??null;}
        $action=catalog()[$r['action']]??null;
        $v=$action?can($who,$action,null,$r['place'],$r['amount']??0):['ok'=>false];
        $r['reviewable']=$v['ok']&&empty($v['waiting'])&&$r['asked_by']!==$who['id']&&$c->may('access.answer',['place_id'=>$r['place'],'asked_by'=>$r['asked_by']]);
        if(!empty($meta['merchant'])&&!$r['reviewable']&&$r['asked_by']!==$who['id'])continue;
        if(!isAssistant($who,$c->via)&&($r['reviewable']||$r['asked_by']===$who['id']))$r['input']=decode($db->open($body));
        $r['state']=match($r['state']){'waiting'=>$r['until']>now()?'waiting':'expired','yes'=>'approved','no'=>'declined','taken_back'=>'withdrawn',default=>'expired'};
        if(!isset($i['state'])||($r['state']==='waiting')===($i['state']==='waiting'))$out[]=$r;
    }
    return $out;
}
function grantRequest(Context $c,array $req,array $meta):array {
    $action=catalog()[$req['action']]??missing();
    $db=$c->db;$recipient=personnel($db,$req['asked_by']);
    if(isset($recipient['merchant'])||$meta['until']<=now())denied();
    $check=can($c->who,$action,null,$req['place_id']);
    insist($check);
    if(!empty($check['waiting']))denied();
    $eligible=[];
    foreach($c->who['grants'] as $g){
        if(!in_array($action['needs'],$g['can'],true))continue;
        if($g['scope']!=='all'&&(!$req['place_id']||$g['scope']!=='own'||$g['place']!==$req['place_id']))continue;
        $eligible[]=$g;
    }
    if(!$eligible)denied('You cannot give access outside your own places.');
    $role=$c->add('role',['name'=>$action['title'],'scope'=>$req['place_id']?'own':'all','can'=>encode([$action['needs']]),'limits'=>encode($eligible[0]['limits'])]);
    $c->add('grant_',['role_id'=>$role['id'],'person_id'=>$recipient['id'],'place_id'=>$req['place_id'],'until_at'=>$meta['until'],'given_by'=>$c->who['id'],'given_at'=>now()]);
    return ['role'=>$role['id'],'granted'=>$recipient['id']];
}
function reviews(Context $c):array {
    $db=$c->db;$i=$c->input;
    if($c->name==='access.start_review'){
        if($i['due']<payDate($db)||$i['who']!=='everyone'&&empty($i['target']))bad('Choose a group and a future date.');
        $review=$c->add('review',['about'=>$i['who'],'due_on'=>$i['due'],'started_by'=>$c->who['id']]);
        [$scope,$args]=$c->scope('g.place_id');
        $subset=match($i['who']){'place'=>'g.place_id=?','role'=>'g.role_id=?',default=>'1'};
        if($subset!=='1')$args[]=$i['target'];
        $grants=$db->all("SELECT g.id,g.person_id,g.role_id FROM grant_ g JOIN person p ON p.id=g.person_id WHERE g.ended_at IS NULL AND ($scope) AND ($subset) AND p.state='active' AND (g.until_at IS NULL OR g.until_at>?) AND NOT EXISTS(SELECT 1 FROM merchant_person m WHERE m.person_id=p.id)",[...$args,now()]);
        if(!$grants)bad('There are no active grants in that group.');
        if($i['who']==='everyone')$db->set('next_review',payDate($db,90));
        foreach($grants as $g){
            $last=$db->value("SELECT max(at) FROM log WHERE person_id=? AND result='done'",[$g['person_id']]);
            $c->add('review_item',['review_id'=>$review['id'],'grant_id'=>$g['id'],'last_used_at'=>$last?:null]);
        }
        return ['id'=>$review['id'],'items'=>count($grants)];
    }
    if($c->name==='access.review'){
        $item=$db->row('review_item',$i['item'])??missing();
        $grant=$db->row('grant_',$item['grant_id'])??missing();
        $c->guard($grant);
        if($item['decided_at'])fail('conflict','Someone already reviewed this grant.');
        if(!$i['keep']){
            if($grant['role_id']==='owner')protectOwner($db,$grant['person_id']);
            $c->update('grant_',$grant['id'],['ended_at'=>now()]);
            revoke($db,$grant['person_id']);
        }
        $saved=$c->update('review_item',$item['id'],['keep'=>(int)$i['keep'],'note'=>$i['note']??null,'decided_by'=>$c->who['id'],'decided_at'=>now()]);
        if(!$db->value('SELECT 1 FROM review_item WHERE review_id=? AND decided_at IS NULL',[$item['review_id']]))$c->update('review',$item['review_id'],['finished_at'=>now()]);
        return $saved;
    }
    [$scope,$args]=$c->scope('g.place_id');
    $out=[];
    foreach($db->all('SELECT * FROM review ORDER BY due_on DESC') as $r){
        if(isset($i['review'])&&$i['review']!==$r['id'])continue;
        $r['items']=$db->all("SELECT v.*,p.name,g.role_id AS role,g.place_id AS place,g.person_id AS person FROM review_item v
            JOIN grant_ g ON v.grant_id=g.id JOIN person p ON g.person_id=p.id WHERE ($scope) AND v.review_id=?",[...$args,$r['id']]);
        foreach($r['items'] as &$item)$item['suggest_keep']=$item['last_used_at']>now(-5184000);
        unset($item);
        $out[]=$r;
    }
    return $out;
}
function assistants(Context $c):array {
    $db=$c->db;$i=$c->input;
    $all=in_array('all',array_column($c->who['grants'],'scope'),true);
    if($c->name==='access.connect_assistant'){
        if(isAssistant($c->who,$c->via)||isset($c->who['key']))denied();
        $owner=personnel($db,$i['acts_for']);
        if(isset($owner['merchant']))denied('Connect a shop assistant in the shop.');
        if(!$all&&$owner['id']!==$c->who['id'])denied();
        $rights=many($i['can']);
        foreach($rights as $name){
            $action=catalog()[$name]??missing();
            if(in_array($name,contract('roles')['assistants']['never'],true)||!can($owner,$action,null,null,0,'mcp')['ok']||!$c->may($name))denied('Choose actions that both people are allowed to use.');
        }
        $end=min(strtotime($i['until'].' 23:59:59 UTC'),time()+90*86400);
        if($end<=time())bad('Choose a future date up to 90 days away.');
        $secret=token();
        $key=$c->add('assistant',['name'=>$i['name'],'acts_for'=>$owner['id'],'key_hash'=>digest($secret),'key_ends'=>substr($secret,-4),
            'can'=>encode($rights),'names_and_phones'=>(int)($i['names_and_phones']??false),'a_day'=>$i['a_day']??200,'until_at'=>gmdate('Y-m-d\TH:i:s\Z',$end)]);
        return ['id'=>$key['id'],'secret'=>$secret,'until'=>$key['until_at']];
    }
    $rows=$all?$db->all('SELECT * FROM assistant'):$db->all('SELECT * FROM assistant WHERE acts_for=?',[$c->who['id']]);
    $out=[];
    foreach($rows as $r){
        if(isset($i['assistant'])&&$r['id']!==$i['assistant'])continue;
        if($c->name==='access.stop_assistant'){
            if(empty($i['assistant'])&&empty($i['all']))bad('Choose an assistant to stop.');
            $c->update('assistant',$r['id'],['stopped_at'=>now()]);
            $db->sql("UPDATE approval SET state='taken_back' WHERE asked_by_assistant=? AND state='waiting'",[$r['id']]);
            $out[]=$r['id'];
        }else $out[]=fields($r,['id','name','acts_for','key_ends','names_and_phones','used','last_used_at'])+
            ['can'=>decode($r['can']),'daily_limit'=>$r['a_day'],'until'=>$r['until_at'],'revoked'=>(bool)$r['stopped_at']];
    }
    return $out;
}

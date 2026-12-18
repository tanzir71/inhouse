<?php
declare(strict_types=1);
namespace Inhouse;

function chainHash(Database $db,array $entry):string {
    unset($entry['undone_by'],$entry['hash']);
    ksort($entry);
    return $db->hash('chain',encode($entry));
}
function intact(Database $db):bool {
    $prev='';$n=0;
    foreach($db->sql('SELECT * FROM log ORDER BY n') as $row){
        if($row['n']!==++$n||$prev!==$row['prev_hash']||!hash_equals(chainHash($db,$row),$row['hash']))return false;
        $prev=$row['hash'];
    }
    return $db->setting('log_head','')===$prev;
}
function journal(Database $db,array $who,string $name,array $answer,array $options=[],array $changes=[],?string $description=null):array {
    $task=catalog()[$name]??null;
    $prev=$db->one('SELECT n,hash FROM log ORDER BY n DESC LIMIT 1');
    $id=uid();$n=($prev['n']??0)+1;
    $result=$answer['ok']?'done':match($answer['code']){'waiting'=>'waiting','failed'=>'failed',default=>'refused'};
    $undo=($task['undo']??null)&&$changes&&$answer['ok']&&empty($who['link'])&&!in_array($name,['pay.hold_line','pay.came_back'],true)?now(in_array($name,['access.change_role','access.set_limits'],true)?604800:3600):null;
    $first=$changes?reset($changes):[];
    $place=$first['after']['hub_id']??$first['after']['place_id']??$options['place']??null;
    $author=$who['name']??'Visitor';
    if(isset($who['assistant']))$author=$who['assistant']['name'].', for '.$author;
    if(isset($who['key']['assistant_until']))$author=$who['key']['name'].', for '.$author;
    if(($options['via']??'')==='browser_tool')$author='Browser assistant, for '.$author;
    $says=$author.' · '.($description??$task['title']??'Unknown action');
    $entry=['id'=>$id,'n'=>$n,'at'=>now(),'action'=>$name,'about_kind'=>$first['table']??null,'about_id'=>$first['id']??null,
        'about_code'=>$first['after']['code']??null,'place_id'=>$place,'person_id'=>$who['id']??null,'assistant_id'=>$who['assistant']['id']??null,
        'via'=>isset($who['link'])?'link':($options['via']??'page'),'result'=>$result,'says'=>$says,'why'=>$options['why']??'',
        'before'=>$changes?$db->seal(encode(array_map(fn($c)=>fields($c,['id','table','pk','before']),array_values($changes)))):null,
        'after'=>$changes?$db->seal(encode(array_map(fn($c)=>$c['after'],array_values($changes)))):null,
        'undo_until'=>$undo,'undone_by'=>null,'prev_hash'=>$prev['hash']??''];
    $entry['hash']=chainHash($db,$entry);
    $db->add('log',$entry);
    $db->set('log_head',$entry['hash']);
    foreach($changes as $change)$db->add('action_scope',['log_id'=>$id,'table_name'=>$change['table'],'record_id'=>$change['id'],
        'merchant_id'=>$change['after']['merchant_id']??$who['merchant']??null,'place_id'=>$change['after']['hub_id']??$place]);
    return $answer+['log'=>$n,'undo_until'=>$undo];
}
function undo(Context $c):array {
    $db=$c->db;$input=$c->input;
    $entry=$db->one('SELECT * FROM log WHERE n=? OR id=?',[$input['entry'],$input['entry']])??missing();
    if(!$entry['undo_until']||$entry['undo_until']<=now()||$entry['undone_by'])fail('too_late','This change can no longer be undone.');
    $action=catalog()[$entry['action']]??missing();
    if(!$action['undo'])denied();
    $before=decode($db->open($entry['before']));
    $after=decode($db->open($entry['after']));
    $check=catalog()[$action['undo']]??missing();
    foreach(array_reverse($before,true) as $i=>$item){
        $table=$item['table'];$pk=$item['pk'];$id=$item['id'];
        $current=$db->row($table,$id,$pk)??missing();
        if($current!==$after[$i])fail('conflict','A later change was saved. Nothing was undone.');
        foreach([$action,$check] as $required){
            $decision=can($c->who,$required,$current,$entry['place_id'],0,$c->via);
            insist($decision);
            if(isset($decision['waiting']))denied();
        }
        if($entry['action']==='pay.hold_line')denied('Use the hold release page so a second person can decide.');
        $values=$item['before'];
        if(!$values){
            $values=match($table){
                'merchant','role'=>['off_at'=>now()],
                'place'=>['closed_at'=>now()],
                'person'=>['state'=>'left','left_on'=>gmdate('Y-m-d')],
                'grant_'=>['ended_at'=>now()],
                'merchant_person'=>['left_at'=>now()],
                'pickup'=>['state'=>'cancelled'],
                'parcel'=>['status'=>'cancelled','closed_at'=>now(),'their_number'=>null],
                'import'=>['undone_at'=>now()],
                'message_rule','shop_news'=>['is_on'=>0],
                'approval'=>['state'=>'taken_back'],
                'custody'=>null,
                default=>fail('too_late','Open the original page to reverse this change.')
            };
        }
        if($values!==null){
            unset($values[$pk],$values['version']);
            $c->update($table,$id,$values,$pk);
        }
    }
    $db->update('log',$entry['id'],['undone_by'=>(string)(1+(int)$db->value('SELECT max(n) FROM log'))]);
    $c->says='Undid '.$entry['action'];
    return ['undone'=>$entry['n']];
}

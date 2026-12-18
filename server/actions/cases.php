<?php
declare(strict_types=1);
namespace Inhouse;

function caseOverview(Database $db,array $r):array {
    $person=$r['about_kind']==='person'?$r['about_id']:null;
    $name=$person?$db->value('SELECT name FROM person WHERE id=?',[$person]):$r['about_id'];
    $owner=$db->value('SELECT name FROM person WHERE id=?',[$r['owner_id']]);
    $decided=$r['decided_by']?$db->value('SELECT name FROM person WHERE id=?',[$r['decided_by']]):null;
    return ['id'=>$r['code'],'rule'=>$r['rule_id'],'title'=>$db->value('SELECT name FROM rule WHERE id=?',[$r['rule_id']]),'owner'=>$owner?:'Reviewer',
        'state'=>$r['state']==='decided'?'decided':'open','name'=>$name?:'Former team member','flagged_person'=>$person,'times'=>count(decode($r['rows'])),
        'place'=>$db->value('SELECT name FROM place WHERE id=?',[$r['place_id']]),'answered'=>(bool)$r['reply_at'],'decided_by'=>$decided,
        'deadline'=>$r['told_at']?gmdate('Y-m-d\TH:i:s\Z',strtotime($r['told_at'])+172800):null]
        +fields($r,['version','amount','opened_at','told_at','decided_at','result','why','escalated_at']);
}
function casePayment(Database $db,array $r):?array {
    if($r['about_kind']!=='person')return null;
    return $db->one("SELECT l.id,l.amount FROM pay_line l JOIN pay_run b ON l.pay_run_id=b.id
        WHERE l.owner_kind='rider' AND l.owner_id=? AND b.state IN ('draft','questions','asked','approved') AND l.amount>0
        AND l.state IN ('ready','approved','held') ORDER BY b.to_on DESC LIMIT 1",[$r['about_id']]);
}
function askForReply(Context $c,array $r,?string $text=null):array {
    $db=$c->db;
    if($r['state']==='decided'||$r['about_kind']!=='person')bad('Choose an open case with a person attached.');
    $p=personnel($db,$r['about_id']);
    $text=trim($text??'')?:count(decode($r['rows'])).' records matched this check. Please review the details and tell us what happened.';
    if(strlen($text)>2000)bad('Use a short question.');
    $db->sql("UPDATE link SET revoked_at=? WHERE kind='answer' AND about_id=?", [now(),$r['id']]);
    $link=makeLink($db,'answer',$r['id'],$p['id'],172800);$until=now(172800);
    $hist=decode($r['history']);
    $hist[]=['at'=>now(),'text'=>$text,'person'=>$c->who['name']];
    $c->update('case_',$r['id'],['question'=>$text,'history'=>encode($hist),'told_at'=>now(),'state'=>'asked','escalated_at'=>null]);
    if(($url=$db->setting('public_url'))&&$p['phone'])queueNotice($db,$p['phone'],'Please review case '.$r['code'].' and give your side within two days. '.rtrim($url,'/').'/#/q/'.$link,'case');
    return compact('link','until');
}
function checkAnswer(Context $c):array {
    $db=$c->db;$i=$c->input;$link=$c->who['link']??missing();
    if($link['kind']!=='answer')missing();
    $r=$db->row('case_',$link['about_id'])??missing();
    $c->guard($r);
    if($r['about_kind']!=='person'||$r['about_id']!==$c->who['id'])missing();
    if($c->name==='checks.open_question'){
        $view=caseOverview($db,$r);
        $evidence=array_map(fn($e)=>fields($e,['ref','day','distance','status']),decode($r['rows']));
        return fields($view,['id','state','deadline','owner','why'])+['question'=>$r['question'],'reply'=>$link['used_at']?$r['reply']:null]+compact('evidence');
    }
    if($r['state']!=='asked'||$link['used_at'])bad('This question has already been answered or closed.');
    if(!trim($i['text'])||strlen($i['text'])>8000)bad('Write an answer up to 8,000 bytes.');
    if(isset($i['photo']))privateFile($db,$c->who,$i['photo'],'answer');
    $history=decode($r['history']);
    $history[]=['at'=>now(),'person'=>$c->who['name'],'text'=>trim($i['text'])];
    $c->update('case_',$r['id'],['reply'=>trim($i['text']),'reply_at'=>now(),'reason'=>$i['reason']??null,'photo_id'=>$i['photo']??null,'history'=>encode($history),'state'=>'open']);
    $db->update('link',$link['token_hash'],['used_at'=>now()],'token_hash');
    return ['id'=>$r['code']];
}
function reviewCase(Context $c):array {
    $db=$c->db;$i=$c->input;
    [$scope,$args]=$c->scope('place_id',null,null,'owner_id');
    if($c->name==='checks.list_cases'){
        $where=match($i['state']??''){'open'=>"state<>'decided'",'decided'=>"state='decided'",default=>'1'};
        $rows=$db->all("SELECT * FROM case_ WHERE ($scope) AND $where AND amount>=? AND (? IS NULL OR rule_id=?) ORDER BY opened_at DESC,id DESC LIMIT 10000",
            [...$args,$i['over'],$i['check']??null,$i['check']??null]);
        return array_map(fn($r)=>caseOverview($db,$r),$rows);
    }
    $r=$db->one('SELECT * FROM case_ WHERE code=? OR id=?',[$i['case'],$i['case']])??missing();
    $c->guard($r,$i['amount']??0);$c->version($r);
    if($c->name==='checks.get_case'){
        $past=$db->all("SELECT * FROM case_ WHERE ($scope) AND rule_id=? AND id<>? AND state='decided' ORDER BY decided_at DESC LIMIT 4",[...$args,$r['rule_id'],$r['id']]);
        $held=(int)$db->value('SELECT coalesce(sum(unclear),0) FROM hold WHERE case_id=? AND released_at IS NULL',[$r['id']]);
        return caseOverview($db,$r)+fields($r,['reply','reply_at','question','reason','summary','summary_by'])+
            ['alternatives'=>decode($r['could_be']),'evidence'=>decode($r['rows']),'history'=>decode($r['history']),'held'=>$held,
            'available'=>casePayment($db,$r)['amount']??0,'photo'=>$r['photo_id'],'priorCases'=>array_map(fn($p)=>caseOverview($db,$p),$past)];
    }
    if($c->name==='checks.tell_person')return askForReply($c,$r,$i['text']??null);
    if($r['about_id']===$c->who['id'])denied('Another person must decide this case.');
    $again=$c->name==='checks.reopen';
    if(($r['state']==='decided')!==$again)bad('The case has already changed.');
    if($c->name==='checks.hold_pay'){
        $payment=casePayment($db,$r)??bad('There is no open payment to hold.');
        $held=(int)$db->value('SELECT coalesce(sum(unclear),0) FROM hold WHERE case_id=? AND released_at IS NULL',[$r['id']]);
        if($held+$i['amount']>$r['amount'])bad('Only hold the amount still in question.');
        $why='Case '.$r['code'].'. '.(trim($c->options['why']??'')?:'The records are being reviewed.');
        $h=holdPay($c,['line'=>$payment['id'],'case'=>$r['id'],'amount'=>$i['amount'],'until'=>$i['until'],'why'=>$why]);
        $contact=askForReply($c,$r,$why.' The payment is on hold until '.$i['until'].'. Please give your side.');
        return ['id'=>$h['id']]+$contact;
    }
    if(!trim($i['why']))bad('Explain this decision.');
    $history=decode($r['history']);
    $history[]=['person'=>$c->who['name'],'at'=>now(),'text'=>trim($i['why']),'result'=>$i['result']??'reopened'];
    $values=$again?['state'=>'open','reopened_from'=>$r['id'],'result'=>null,'why'=>null,'decided_at'=>null,'decided_by'=>null]:
        ['state'=>'decided','result'=>$i['result'],'why'=>trim($i['why']),'decided_at'=>now(),'decided_by'=>$c->who['id']];
    if(!$again&&$i['tell_person']&&$r['about_kind']==='person'){
        $phone=$db->value("SELECT phone FROM person WHERE id=? AND state='active'",[$r['about_id']]);
        if($phone)queueNotice($db,$phone,'Case '.$r['code'].' was decided. '.$i['why'].' Contact the reviewer if you disagree.','decision');
    }
    return caseOverview($db,$c->update('case_',$r['id'],$values+['history'=>encode($history)]));
}

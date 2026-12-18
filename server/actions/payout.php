<?php
declare(strict_types=1);
namespace Inhouse;

function payFormats(Database $db):array {
    $default=['name','account','amount','reference'];
    return ['bank_csv'=>$db->setting('bank_csv',$default),'mobile_money_csv'=>$db->setting('mobile_money_csv',$default)];
}
function payoutColumns(Context $c):array {
    $i=$c->input;$columns=$i['columns'];
    if(!array_is_list($columns)||count($columns)!==4||array_diff(['name','account','amount','reference'],$columns))bad('Use each column once.');
    $c->db->set($i['format'],$columns);
    return ['columns'=>$columns];
}
function payHolds(Context $c):array {
    $db=$c->db;$i=$c->input;
    $data=$db->all("SELECT h.id,h.owner_id AS person,h.owner_kind AS kind,h.amount,h.unclear AS remaining,h.why,h.held_by,p.name AS holder,h.outcome AS note,
        substr(h.held_at,1,10) AS since,h.until_on AS until,CASE WHEN h.released_at IS NULL THEN 'waiting' ELSE 'let_go' END AS state,
        coalesce(m.name,d.name,h.owner_id) AS name FROM hold h LEFT JOIN person p ON p.id=h.held_by LEFT JOIN merchant m ON m.id=h.owner_id LEFT JOIN person d ON d.id=h.owner_id
        WHERE (? IS NULL OR h.owner_id=?) ORDER BY h.until_on",[$i['who']??null,$i['who']??null]);
    return array_values(array_filter($data,fn($r)=>!isset($i['state'])||$i['state']===$r['state']));
}
function resetPayApproval(Context $c,string $id,?string $reason=null):array {
    $db=$c->db;$r=$db->row('pay_run',$id)??missing();
    if(!in_array($r['state'],['approved','draft','questions','asked'],true))bad('The payment has left. Make a correcting entry instead.');
    $total=(int)$db->value('SELECT sum(amount) FROM pay_line WHERE pay_run_id=?',[$id]);
    foreach($db->all("SELECT id FROM pay_line WHERE pay_run_id=? AND state='approved'",[$id]) as $row)$c->update('pay_line',$row['id'],['state'=>'ready','account_id'=>null]);
    return $c->update('pay_run',$id,['total'=>$total,'state'=>'questions','approved_by'=>null,'second_by'=>null,'approved_at'=>null,'exports'=>'[]',
        'review_until'=>$reason?now(86400):$r['review_until'],'reason'=>$reason]);
}
function editPayLine(Context $c,array $line,array $parts,?string $why=null):array {
    $net=$parts['gross']-$parts['held'];
    if($net<0)bad('Keep enough to cover the held amount.');
    $updated=$c->update('pay_line',$line['id'],['amount'=>$net,'parts'=>encode(['net'=>$net]+$parts),'state'=>$net?'ready':'held','changed_by_hand'=>$why??$line['changed_by_hand'],'account_id'=>null]);
    resetPayApproval($c,$line['pay_run_id']);
    return payLineView($updated);
}
function holdPay(Context $c,array $i):array {
    $db=$c->db;$line=null;
    if(!trim($i['why'])||$i['until']<=payDate($db)||$i['until']>payDate($db,7))bad('Give a reason and a date in the next seven days.');
    if(str_starts_with($i['line'],'due-')){
        $m=substr($i['line'],4);
        $row=owedToMerchants($c,null,null,$m)[0]??missing();
        $kind='merchant';$id=$m;$net=$row['net'];
    }else{
        $line=$db->row('pay_line',$i['line'])??missing();
        $id=$line['owner_id'];$kind=$line['owner_kind'];$net=$line['amount'];
        $c->guard($line);
    }
    $amount=$i['amount']??$net;
    if(!is_int($amount)||$amount<=0||$amount>$net)bad('Only hold money that is ready to pay.');
    if($line){
        $parts=decode($line['parts']);$parts['held']+=$amount;
        editPayLine($c,$line,$parts);
    }
    return $c->add('hold',['pay_line_id'=>$line['id']??null,'owner_kind'=>$kind,'owner_id'=>$id,'why'=>$i['why'],'amount'=>$amount,'unclear'=>$amount,
        'held_by'=>$c->who['id'],'held_at'=>now(),'until_on'=>$i['until'],'case_id'=>$i['case']??null]);
}
function releasePay(Context $c):array {
    $db=$c->db;$i=$c->input;
    $h=$db->row('hold',$i['line'])??missing();
    $amount=$i['amount']??$h['unclear'];
    $c->guard($h,$amount);$c->version($h);
    if($amount<=0||$amount>$h['unclear']||!trim($i['note']))bad('Choose a held amount and say what changed.');
    if($h['pay_line_id']){
        $line=$db->row('pay_line',$h['pay_line_id'])??missing();
        $run=$db->row('pay_run',$line['pay_run_id'])??missing();
        $parts=decode($line['parts']);
        if(in_array($run['state'],['sent','arrived','part_back'],true)){
            makePay($c,['name'=>$parts['name'],'kind'=>$line['owner_kind'],'person'=>$line['owner_id'],'gross'=>$amount,'held'=>0,'net'=>$amount,'released'=>$h['id']]);
        }else{
            $parts['held']-=$amount;
            editPayLine($c,$line,$parts);
        }
    }
    $remaining=$h['unclear']-$amount;
    return $c->update('hold',$h['id'],['unclear'=>$remaining,'outcome'=>$i['note'],'released_at'=>$remaining?null:now(),'released_by'=>$c->approver['id']??$c->who['id']]);
}
function changePayLine(Context $c):array {
    $db=$c->db;$i=$c->input;
    $line=$db->row('pay_line',$i['line'])??missing();
    $c->guard($line);$c->version($line);
    if($c->name==='pay.came_back'){
        if(!in_array($line['state'],['sent','arrived'],true))bad('Only a sent payment can come back.');
        postMoney($c,$line['amount'],'Pay due','Bank','Returned · '.$i['why'],$line['id']);
        $c->update('pay_run',$line['pay_run_id'],['state'=>'part_back']);
        $c->update('pay_line',$line['id'],['state'=>'came_back','reference'=>$i['why'].' '.($i['note']??'')]);
        $parts=decode($line['parts']);
        return makePay($c,['name'=>$parts['name'],'kind'=>$line['owner_kind'],'person'=>$line['owner_id'],'gross'=>$line['amount'],'net'=>$line['amount'],'held'=>0,'returned'=>$line['id']]);
    }
    if(!trim($i['why']))bad('Say why the amount changed.');
    return editPayLine($c,$line,['gross'=>$i['amount'],'manual_by'=>$c->who['name']]+decode($line['parts']),$i['why']);
}
function checkedAccount(Database $db,array $l):array {
    $account=accountFor($db,$l['owner_id']);
    if(!$account||$l['account_id']!==$account['id'])bad('Check the payment account and approve the run again.');
    return $account;
}
function reviewPay(Context $c):array {
    $db=$c->db;$i=$c->input;
    $r=$db->row('pay_run',$i['run'])??missing();$id=$r['id'];
    $c->guard($r,$c->name==='pay.approve_run'?$r['total']:0);$c->version($r);
    if($c->name==='pay.send_back'){
        if(!trim($i['why']))bad('Give the person who made it a reason.');
        return resetPayApproval($c,$id,$i['why']);
    }
    $lines=$db->all('SELECT * FROM pay_line WHERE pay_run_id=? AND amount>0 ORDER BY id',[$id]);
    if(!$lines||$r['total']!==array_sum(array_column($lines,'amount')))bad('Review the totals before paying.');
    if($c->name==='pay.approve_run'){
        if(!in_array($r['state'],['questions','asked'],true)||($r['review_until']??now(1))>now())bad('Give people a day to ask questions before approving.');
        if($c->who['id']===$r['made_by']||($c->approver['id']??null)===$r['made_by'])denied('The person who made this run cannot approve it.');
        if($db->value('SELECT 1 FROM question q JOIN pay_line l ON q.pay_line_id=l.id WHERE l.pay_run_id=? AND q.answer IS NULL',[$id]))bad('Answer the open questions before approval.');
        foreach($lines as $l){
            $account=accountFor($db,$l['owner_id']);
            if(!$account)bad('Check the account for '.decode($l['parts'])['name'].' first.');
            $c->update('pay_line',$l['id'],['state'=>'approved','account_id'=>$account['id']]);
        }
        $by=$c->who['id'];$second=$c->approver['id']??null;
        if(isAssistant($c->who,$c->via)&&$second){
            $over=$db->setting('two_people_over',[])+contract('roles')['two_people_over'];
            if($r['total']>$over['pay.approve_run'])denied('Two people must approve this run from their own accounts.');
            $by=$second;$second=null;
        }
        return runSummary($db,$c->update('pay_run',$id,['approved_at'=>now(),'approved_by'=>$by,'second_by'=>$second,'state'=>'approved']));
    }
    $formats=decode($r['exports']);
    if($c->name==='pay.payout_file'){
        if($c->via!=='page'||isset($c->who['assistant'])||isset($c->who['key'])||$c->approver||!empty($c->options['dry_run']))denied('A person must download the payout file from the page.');
        if($r['state']!=='approved')bad('The run needs approval.');
        $columns=payFormats($db)[$i['format']];$rows=[$columns];
        foreach($lines as $l){
            $a=checkedAccount($db,$l);
            if($a['kind'].'_csv'!==$i['format'])continue;
            $values=['name'=>$a['name'],'account'=>$db->open($a['number_secret']),'amount'=>sprintf('%d.%02d',intdiv($l['amount'],100),$l['amount']%100),'reference'=>$l['id']];
            $rows[]=array_map(fn($k)=>$values[$k],$columns);
        }
        if(count($rows)===1)bad('There are no payments for this type of account.');
        $formats[]=$i['format'];
        $c->update('pay_run',$id,['exports'=>encode(array_values(array_unique($formats)))]);
        return compact('rows');
    }
    $state=$i['state'];
    if(!trim($i['reference']))bad('Enter the transfer reference.');
    $changes=['state'=>$state];
    if($state==='sent'){
        if($r['state']!=='approved')bad('The run needs approval.');
        foreach($lines as $l)if(!in_array(checkedAccount($db,$l)['kind'].'_csv',$formats,true))bad('Download all required files before marking this run as sent.');
        postMoney($c,$r['total'],'Bank','Pay due','Pay run · '.$i['reference'],$id);
        $changes['sent_at']=now();
    }elseif(!in_array($r['state'],['sent','part_back'],true))bad('Record the transfer first.');
    foreach($lines as $l){
        if($l['state']==='came_back'){$changes['state']='part_back';continue;}
        $c->update('pay_line',$l['id'],['state'=>$state,'reference'=>$i['reference']]);
    }
    return runSummary($db,$c->update('pay_run',$id,$changes));
}

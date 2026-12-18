<?php
declare(strict_types=1);
namespace Inhouse;
use Inhouse\Rules;

function pay(Context $c):mixed {
    $i=$c->input;$db=$c->db;
    if(isset($c->who['merchant'])&&!in_array($c->name,['pay.explain','pay.ask_about_line','pay.ask_new_account','pay.ask_plan'],true))denied();
    if(!isset($c->who['merchant'])&&!in_array($c->name,['pay.explain','pay.ask_about_line'],true)){
        [$scope]=$c->scope('NULL');
        if($scope!=='1')denied('This payment action requires company-wide access.');
    }
    return match($c->name){
        'pay.match','pay.list_statements','pay.gaps','pay.ignore_gap','pay.send_claim','pay.answer_claim','pay.close_claim'=>statements($c),
        'pay.rates','pay.try_rate','pay.draft_rates','pay.change_rate'=>rateActions($c),
        'pay.ledger','pay.add_correction','pay.close_month'=>ledgerActions($c),
        'pay.list_people'=>payPeople($c),'pay.change_account','pay.ask_new_account'=>paymentDetails($c),
        'pay.ask_about_line','pay.ask_plan','pay.answer_question'=>askPay($c),
        'pay.list_payables'=>owedToMerchants($c,null,$i['due_by']??null,$i['merchant']??null),
        'pay.explain'=>explainPay($c),'pay.list_runs'=>payRuns($c),'pay.make_run'=>makePay($c),
        'pay.list_holds'=>payHolds($c),'pay.hold_line'=>holdPay($c,$i),'pay.release_line'=>releasePay($c),
        'pay.adjust_line','pay.came_back'=>changePayLine($c),
        'pay.payout_columns'=>payoutColumns($c),
        'pay.approve_run','pay.send_back','pay.payout_file','pay.mark_run'=>reviewPay($c),
        default=>denied()
    };
}
function merchantWork(Database $db,?string $from,?string $to,?string $merchant):array {
    return $db->all("SELECT p.id,p.merchant_id,p.code,p.their_number,p.recipient,p.status,p.charge,p.rate_version,p.cash,p.paid_first,p.tries,
        substr(coalesce(p.done_at,p.changed_at,p.made_at),1,10) AS day,m.name,m.owner,m.pays_out,m.plan FROM parcel p JOIN merchant m ON p.merchant_id=m.id
        WHERE p.status IN ('delivered','returned') AND p.hidden=0 AND (? IS NULL OR m.id=?)
        AND NOT EXISTS(SELECT 1 FROM shop_order so WHERE so.parcel_id=p.id)
        AND substr(coalesce(p.done_at,p.changed_at,p.made_at),1,10) BETWEEN ? AND ?
        AND NOT EXISTS(SELECT 1 FROM paid_work w WHERE w.kind='merchant' AND w.source=p.id) ORDER BY day DESC",
        [$merchant,$merchant,$from??'0000-01-01',$to??'9999-12-31']);
}
function merchantPart(array $p):array {
    $collected=$p['status']==='delivered'&&!$p['paid_first']?$p['cash']:0;
    $back=$p['status']==='returned';
    $fee=$back?14000:$p['charge'];
    $net=$collected-$fee;
    $cashFee=$back?0:Rules\pct($collected,1);
    if($p['plan']==='small_shop')$cashFee-=Rules\pct($cashFee,10);
    if($p['plan']==='large_shop')$cashFee-=Rules\pct($cashFee,20);
    return compact('collected','fee','net','cashFee','back');
}
function owedToMerchants(Context $c,?string $from=null,?string $to=null,?string $merchant=null):array {
    $db=$c->db;$people=[];
    foreach(merchantWork($db,$from,$to,$merchant) as $p){
        $m=$p['merchant_id'];
        if(!isset($people[$m])){
            $a=accountFor($db,$m);
            $people[$m]=['id'=>'due-'.$m,'merchant'=>$m,'person'=>$m,'kind'=>'merchant','name'=>$p['name'],'owner'=>$p['owner'],'due'=>$p['day'],
                'frequency'=>$p['pays_out'],'parcels'=>0,'cash'=>0,'fee'=>0,'held'=>0,'sources'=>[],'account'=>$a?$a['kind'].' · '.$a['ends']:'Check account'];
        }
        $part=merchantPart($p);
        $people[$m]['parcels']++;$people[$m]['cash']+=$part['collected'];$people[$m]['fee']+=$part['fee'];
        $people[$m]['sources'][]=$p['id'];
    }
    foreach($people as $id=>&$row){
        $row['gross']=$row['cash']-$row['fee'];
        $row['held']=(int)$db->value("SELECT sum(unclear) FROM hold WHERE owner_kind='merchant' AND owner_id=? AND pay_line_id IS NULL AND released_at IS NULL",[$id]);
        $row['net']=$row['gross']-$row['held'];
    }
    return array_values($people);
}
function merchantMoney(Context $c):array {
    $db=$c->db;$id=$c->shopId($c->input['merchant']??null);
    $lines=[];$a=accountFor($db,$id);
    $s=['collected'=>0,'delivery_and_weight'=>0,'cash_fee'=>0,'returns'=>0,'return_fee'=>14000,'third_tries'=>0,'third_try_fee'=>10000,'hand_carried'=>0,'hand_carried_fee'=>8000];
    $s['held']=(int)$db->value("SELECT sum(unclear) FROM hold WHERE owner_kind='merchant' AND owner_id=? AND pay_line_id IS NULL AND released_at IS NULL",[$id]);
    foreach(merchantWork($db,null,null,$id) as $p){
        $part=merchantPart($p);$s['collected']+=$part['collected'];$s['cash_fee']+=$part['cashFee'];
        if($part['back'])$s['returns']++;
        else $s['delivery_and_weight']+=$part['fee']-$part['cashFee'];
        $item=['id'=>$p['code'],'recipient'=>$c->may('parcels.read_names',$p)?$p['recipient']:'Customer']+
            fields($p,['their_number','status','rate_version'])+fields($part,['collected','fee','net']);
        if(isset($c->input['order'])&&in_array($c->input['order'],[$p['code'],$p['their_number']],true))return $item;
        $lines[]=$item;
    }
    if(isset($c->input['order']))missing();
    $questions=$db->all('SELECT q.id,p.code AS line,q.message AS text,q.state,q.answer FROM shop_request q LEFT JOIN parcel p ON q.parcel_id=p.id WHERE q.merchant_id=? ORDER BY q.asked_at DESC',[$id]);
    return $s+Rules\merchant_statement($s)+compact('lines','questions')+['week'=>'Unpaid work','next'=>'Next approved pay run','account'=>$a?$a['kind'].' ending in '.$a['ends']:null];
}
function riderWork(Database $db,string $from,string $to):array {
    $people=[];
    foreach($db->all("SELECT r.id,r.rider_id,r.km,r.state,p.name,d.per_km,d.per_parcel,h.name AS hub_name,
        (SELECT count(*) FROM try a JOIN stop s ON a.stop_id=s.id WHERE s.run_id=r.id AND a.result='delivered') AS parcels,
        (SELECT sum(max(0,-g.amount)) FROM cash_gap g WHERE g.run_id=r.id AND g.person_id=r.rider_id AND g.settled_at IS NULL) AS gap
        FROM run r JOIN rider d ON r.rider_id=d.person_id JOIN person p ON r.rider_id=p.id JOIN place h ON r.hub_id=h.id
        WHERE r.day BETWEEN ? AND ? AND r.state IN ('back','closed') AND NOT EXISTS(SELECT 1 FROM paid_work w WHERE w.kind='rider' AND w.source=r.id)",[$from,$to]) as $r){
        $id=$r['rider_id'];
        $people[$id]??=fields($r,['name','hub_name','per_parcel','per_km'])+['kind'=>'rider','person'=>$id,'parcels'=>0,'km'=>0,'cash_held'=>0,'bonus'=>0,'held'=>0,'sources'=>[]];
        $people[$id]['parcels']+=$r['parcels'];$people[$id]['km']+=$r['km']??0;$people[$id]['sources'][]=$r['id'];
        $people[$id]['cash_held']+=$r['state']==='back'?amounts($db,$r['id'])['cash_due']:($r['gap']??0);
    }
    foreach($people as &$r){
        $pay=Rules\rider_pay($r);
        $r['fuel']=$pay['fuel'];$r['gross']=$pay['to_pay'];
        $r['held']=(int)$db->value("SELECT sum(unclear) FROM hold WHERE owner_kind='rider' AND owner_id=? AND pay_line_id IS NULL AND released_at IS NULL",[$r['person']]);
        $r['net']=$r['gross']-$r['held'];
    }
    return array_values($people);
}
function makePay(Context $c,?array $released=null):array {
    $db=$c->db;$i=$c->input;
    $from=$released?payDate($db):$i['from'];$to=$released?$from:$i['to'];$kind=$released?$released['kind'].'s':$i['kind'];
    if($from>$to)bad('Choose an end date on or after the start date.');
    $rows=$released?[$released]:match($kind){
        'merchants'=>owedToMerchants($c,$from,$to),
        'riders'=>riderWork($db,$from,$to),
        'partners'=>array_map(fn($r)=>['kind'=>'partner','person'=>$r['owner_id'],'name'=>$r['name'],'gross'=>$r['amount'],'net'=>$r['amount'],'held'=>0,'sources'=>[$r['id']]],
            $db->all("SELECT * FROM partner_due p WHERE due_on BETWEEN ? AND ? AND NOT EXISTS(SELECT 1 FROM paid_work w WHERE w.kind='partner' AND w.source=p.id)",[$from,$to]))
    };
    $rows=array_filter($rows,fn($r)=>$r['gross']>0&&$r['net']>=0);
    if(!$rows)bad('There is no unpaid work for these dates.');
    $r=$c->add('pay_run',['kind'=>$kind,'from_on'=>$from,'to_on'=>$to,'state'=>'questions','made_by'=>$c->who['id'],'made_at'=>now(),
        'total'=>array_sum(array_column($rows,'net')),'rate_version'=>liveRates($db)['version'],'review_until'=>now(86400)]);
    foreach($rows as $row){
        $line=$c->add('pay_line',['pay_run_id'=>$r['id'],'owner_kind'=>$row['kind'],'owner_id'=>$row['person'],'amount'=>$row['net'],
            'parts'=>encode($row),'state'=>$row['net']?'ready':'held']);
        foreach($row['sources']??[] as $source)$c->add('paid_work',['line_id'=>$line['id'],'kind'=>$row['kind'],'source'=>$source]);
        if(!$released)foreach($db->all('SELECT id FROM hold WHERE owner_id=? AND owner_kind=? AND pay_line_id IS NULL AND released_at IS NULL',[$row['person'],$row['kind']]) as $h)$c->update('hold',$h['id'],['pay_line_id'=>$line['id']]);
    }
    return runSummary($db,$r);
}
function runSummary(Database $db,array $r):array {
    return fields($r,['id','kind','total','made_by','version','reason','review_until','approved_by','second_by'])+[
        'state'=>$r['state']==='questions'&&$r['review_until']<=now()?'review':$r['state'],'from'=>$r['from_on'],'to'=>$r['to_on'],'sent'=>$r['sent_at'],
        'title'=>ucfirst($r['kind']).' · '.$r['from_on'].' to '.$r['to_on'],'maker'=>$db->row('person',$r['made_by'])['name']??'Staff',
        'approved'=>$r['approved_by']?($db->row('person',$r['approved_by'])['name']??'Staff'):null,
        'count'=>(int)$db->value('SELECT count(*) FROM pay_line WHERE pay_run_id=?',[$r['id']])];
}
function payRuns(Context $c):array {
    $db=$c->db;$i=$c->input;$out=[];
    foreach($db->sql('SELECT * FROM pay_run ORDER BY rowid DESC') as $r){
        if(isset($i['kind'])&&$r['kind']!==$i['kind']||isset($i['year'])&&(int)substr($r['from_on'],0,4)!==$i['year']||isset($i['state'])&&($i['state']==='paid')!==($r['state']==='arrived'))continue;
        $out[]=runSummary($db,$r);
    }
    return $out;
}
function payLineView(array $l):array {
    $row=decode($l['parts']);unset($row['sources']);
    return ['id'=>$l['id'],'run'=>$l['pay_run_id'],'state'=>$l['state'],'version'=>$l['version'],'net'=>$l['amount'],'why'=>$l['changed_by_hand']] + $row;
}
function explainPay(Context $c):array {
    $db=$c->db;$i=$c->input;
    if(isset($c->who['merchant'])&&!isset($i['run']))return merchantMoney($c);
    [$scope]=$c->scope('NULL');
    $all=$scope==='1'&&!isset($c->who['merchant']);
    if(isset($i['order'])&&$all){
        if(!$c->may('pay.gaps'))denied();
        return statementItem($db->one('SELECT * FROM statement_line WHERE order_no=? ORDER BY rowid DESC LIMIT 1',[$i['order']])??missing());
    }
    if(!isset($i['run'])&&$all)return owedToMerchants($c,null,null,$i['merchant']??null);
    $rows=[];$questions=[];
    foreach($db->all('SELECT * FROM pay_line WHERE (? IS NULL OR pay_run_id=?) AND (? IS NULL OR owner_id=?) ORDER BY rowid DESC',[$i['run']??null,$i['run']??null,$i['person']??$i['merchant']??null,$i['person']??$i['merchant']??null]) as $l){
        if(!$all&&($l['owner_id']!==($c->who['merchant']??$c->who['id'])||isset($c->who['merchant'])!==($l['owner_kind']==='merchant')))continue;
        $rows[]=payLineView($l);
        foreach($db->all("SELECT id,text,answer,CASE WHEN answer IS NULL THEN 'open' ELSE 'answered' END AS state FROM question WHERE pay_line_id=?",[$l['id']]) as $q)$questions[]=$q;
        if($l['owner_kind']==='merchant')foreach($db->all("SELECT id,message AS text,state,answer FROM shop_request WHERE merchant_id=? AND kind<>'account'",[$l['owner_id']]) as $q)$questions[]=$q;
    }
    if(!$all)return ['lines'=>$rows,'questions'=>$questions];
    $r=$db->row('pay_run',$i['run'])??missing();
    return runSummary($db,$r)+['lines'=>$rows,'questions'=>$questions,'formats'=>payFormats($db)];
}

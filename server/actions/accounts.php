<?php
declare(strict_types=1);
namespace Inhouse;
use Inhouse\Rules;

function payDate(Database $db,int $days=0):string {
    $zone=new \DateTimeZone($db->value('SELECT time_zone FROM company LIMIT 1')?:'UTC');
    return (new \DateTimeImmutable('now',$zone))->modify($days.' days')->format('Y-m-d');
}
function postMoney(Context $c,int $amount,string $from,string $to,string $why,?string $source=null):array {
    $db=$c->db;
    $month=substr(payDate($db),0,7);$id=uid();$at=now();
    $from=trim($from);$to=trim($to);
    if(!$from||!$to||$from===$to||!trim($why)||$amount<=0)bad('Use two different accounts, a reason and a positive amount.');
    if($db->row('month_close',$month,'month'))bad('This month is closed. Record a correction next month.');
    foreach([[$from,-$amount],[$to,$amount]] as [$account,$value]){
        if(!$db->row('ledger_account',$account))$c->add('ledger_account',['id'=>$account,'name'=>$account,'kind'=>'asset']);
        $c->add('ledger',['entry_id'=>$id,'at'=>$at,'month'=>$month,'amount'=>$value,'account_id'=>$account,
            'by'=>$c->who['id'],'says'=>$why,'about_kind'=>$c->name,'about_id'=>$source]);
    }
    if((int)$db->value('SELECT sum(amount) FROM ledger WHERE entry_id=?',[$id]))bad('The entry is out of balance.');
    return compact('id','amount','from','to','why');
}
function ledgerActions(Context $c):array {
    $i=$c->input;$db=$c->db;
    if($c->name==='pay.add_correction'){
        $c->guard(null,$i['amount']);
        return postMoney($c,$i['amount'],$i['from_account'],$i['to_account'],$i['why']);
    }
    if($c->name==='pay.close_month'){
        $month=$i['month'];
        if(!preg_match('/^\d{4}-(0[1-9]|1[0-2])$/D',$month)||$month>substr(payDate($db),0,7)||$db->row('month_close',$month,'month'))bad('Choose an open month up to this month.');
        if($db->one('SELECT entry_id FROM ledger WHERE month=? GROUP BY entry_id HAVING sum(amount)<>0',[$month]))bad('Review the unbalanced entries before closing.');
        $totals=$db->all('SELECT account_id,sum(amount) AS balance FROM ledger WHERE month=? GROUP BY account_id',[$month]);
        return $c->add('month_close',['month'=>$month,'closed_at'=>now(),'closed_by'=>$c->who['id'],'totals'=>encode($totals)],'month');
    }
    $needle='%'.($i['text']??'').'%';
    $rows=$db->all("SELECT a.entry_id AS id,substr(a.at,1,10) AS date,substr(a.at,12,5) AS time,a.says AS why,
        f.name AS 'from',t.name AS 'to',b.amount,p.name AS author FROM ledger a JOIN ledger b ON a.entry_id=b.entry_id
        JOIN ledger_account f ON a.account_id=f.id JOIN ledger_account t ON b.account_id=t.id LEFT JOIN person p ON a.by=p.id
        WHERE a.amount<0 AND b.amount>0 AND substr(a.at,1,10) BETWEEN ? AND ? AND (a.says LIKE ? OR f.name LIKE ? OR t.name LIKE ?)
        ORDER BY a.rowid DESC LIMIT 100 OFFSET ?",[$i['from']??'0000-01-01',$i['to']??'9999-12-31',$needle,$needle,$needle,($i['page']-1)*100]);
    foreach($rows as &$r)$r['entries']=[-$r['amount'],$r['amount']];
    return ['rows'=>$rows,'months'=>$db->all('SELECT month,closed_at FROM month_close ORDER BY month DESC LIMIT 12')];
}
function rateView(array $row):array {
    $card=decode($row['card']);
    return ['number'=>$row['version'],'from'=>$row['from_on'],'state'=>$row['state'],'plans'=>decode($row['plans'])]+fields($card,['weight_g','rates']);
}
function rateActions(Context $c):array {
    $db=$c->db;$i=$c->input;
    $n=$i['version']??liveRates($db)['version'];
    $row=$db->row('rate_version',(string)$n,'version')??missing();
    $card=decode($row['card']);
    if($c->name==='pay.rates')return ['current'=>rateView($row),'versions'=>array_map(__NAMESPACE__.'\rateView',$db->all('SELECT * FROM rate_version ORDER BY version DESC'))];
    if($c->name==='pay.try_rate'){
        $plan=isset($i['merchant'])?($db->row('merchant',$c->shopId($i['merchant']))['plan']??missing()):'standard';
        $extras=0;
        foreach($i['extras']??[] as $extra){
            if(!is_int($extra)||$extra<0)bad('Use a positive amount for each extra.');
            $extras+=$extra;
        }
        return Rules\price_of_a_parcel(compact('plan','extras')+$i,$card);
    }
    if($c->name==='pay.change_rate'){
        if($row['state']!=='draft'||$i['from']<payDate($db,14))bad('Choose a draft and give shops 14 days’ notice.');
        $db->update('rate_version',(string)$row['version'],['from_on'=>$i['from'],'state'=>'live'],'version');
        foreach($db->all('SELECT phone FROM merchant WHERE off_at IS NULL AND phone IS NOT NULL') as $m)queueNotice($db,$m['phone'],'New delivery rates start on '.$i['from'].'. Contact the courier for the rate card.','rates');
        $c->says='Scheduled rate card '.$n.' for '.$i['from'];
        return ['from'=>$i['from'],'number'=>$n];
    }
    $next=$card;
    foreach($i['changes'] as $key=>$prices){
        if(!isset($card['rates'][$key])||!is_array($prices)||!array_is_list($prices)||count($prices)!==count($card['weight_g']))bad('Enter a price for each weight.');
        foreach($prices as $price)if(!is_int($price)||$price<0||$price>1000000000)bad('Check the new prices.');
        $next['rates'][$key]=$prices;
    }
    $previous=$proposed=0;
    foreach($db->sql('SELECT p.zone,p.cash,coalesce(p.weighs_g,p.said_g) AS weight_g,m.plan FROM parcel p JOIN merchant m ON p.merchant_id=m.id WHERE p.hidden=0 AND p.made_at>=?',[now(-30*86400)]) as $parcel){
        $previous+=Rules\price_of_a_parcel($parcel,$card)['total'];
        $proposed+=Rules\price_of_a_parcel($parcel,$next)['total'];
    }
    $number=1+(int)$db->value('SELECT max(version) FROM rate_version');
    $c->add('rate_version',['version'=>$number,'card'=>encode($next),'from_on'=>$i['from'],'state'=>'draft','made_by'=>$c->who['id']]+fields($row,['plans','extras','rider']),'version');
    return compact('number','previous','proposed');
}
function accountFor(Database $db,string $id,string $state='in_use'):?array {
    return $db->one('SELECT * FROM pay_account WHERE owner_id=? AND state=?',[$id,$state]);
}
function payPeople(Context $c):array {
    $db=$c->db;$i=$c->input;$rows=[];
    $people=$db->all("SELECT m.id,m.name,m.phone,'merchant' AS kind FROM merchant m WHERE m.off_at IS NULL
        UNION ALL SELECT p.id,p.name,p.phone,CASE WHEN r.person_id IS NULL THEN 'staff' ELSE 'rider' END FROM person p
        LEFT JOIN rider r ON p.id=r.person_id WHERE p.state='active' AND NOT EXISTS(SELECT 1 FROM merchant_person mp WHERE mp.person_id=p.id)
        UNION SELECT owner_id,name,NULL,'partner' FROM partner_due ORDER BY name");
    foreach($people as $p){
        if(isset($i['kind'])&&$p['kind']!==$i['kind'])continue;
        $id=$p['id'];$current=accountFor($db,$id);$a=accountFor($db,$id,'needs_check');
        if(isset($i['needs_check'])&&(bool)$a!==$i['needs_check'])continue;
        if(isAssistant($c->who,$c->via))unset($p['phone']);
        $waiting=null;
        if($a){
            $waiting=fields($a,['id','name'])+['last'=>$a['ends'],'entered_by'=>$a['typed_by'],'name_changed'=>$a['name']!==($current['name']??$p['name']),
                'shared'=>(bool)$db->value("SELECT 1 FROM pay_account WHERE owner_id<>? AND number_hash=? AND state IN ('in_use','needs_check')",[$id,$a['number_hash']])];
        }
        $due=$db->one("SELECT coalesce(sum(l.amount),0) AS amount,min(r.to_on) AS due FROM pay_line l JOIN pay_run r ON l.pay_run_id=r.id WHERE l.owner_id=? AND l.state NOT IN ('sent','arrived')",[$id]);
        $rows[]=$p+$due+['waiting'=>$waiting,'last'=>$current['ends']??null,'method'=>$current['kind']??null];
    }
    return $rows;
}
function paymentDetails(Context $c):array {
    $i=$c->input;$db=$c->db;$who=$c->who['id'];
    if($c->via!=='page'||isset($c->who['key'])||isset($c->who['assistant'])||isset($c->who['merchant'])&&empty($c->who['shop_owner']))denied('The account owner must start this change in person.');
    $id=$i['person']??$c->shopId();
    $merchant=$db->row('merchant',$id);
    $person=$merchant??$db->row('person',$id)??$db->one('SELECT name FROM partner_due WHERE owner_id=?',[$id])??missing();
    $kind=$merchant?'merchant':(isset($person['company_id'])?'person':'partner');
    $a=$i['account'];
    $pending=accountFor($db,$id,'needs_check');
    if(!empty($i['checked_by_call'])){
        if(!$pending||($a['id']??'')!==$pending['id'])bad('Choose an account that still needs a call.');
        $c->guard($pending);
        $current=accountFor($db,$id);
        if($current)$c->update('pay_account',$current['id'],['state'=>'old']);
        $c->update('pay_account',$pending['id'],['state'=>'in_use','called_at'=>now(),'accepted_by'=>$c->approver['id']??$who]);
        foreach($db->all("SELECT * FROM shop_request WHERE account_id=? AND state='call_existing_number'",[$pending['id']]) as $q)$c->update('shop_request',$q['id'],['state'=>'answered']);
        foreach($db->all("SELECT DISTINCT pay_run_id FROM pay_line WHERE owner_id=? AND state='approved'",[$id]) as $r)resetPayApproval($c,$r['pay_run_id']);
        return ['last'=>$pending['ends']];
    }
    if($pending)bad('A new account is already waiting for a call.');
    $number=preg_replace('/[\s+-]/','',(string)($a['number']??''));
    if(!preg_match('/^\d{6,28}$/D',$number))bad('Enter an account number of 6 to 28 digits.');
    $method=$a['method']??(preg_match('/mobile|mpesa|m-pesa/i',$a['service']??'')?'mobile_money':'bank');
    if(!in_array($method,['bank','mobile_money'],true))bad('Choose a bank or mobile money account.');
    $stored=$c->add('pay_account',['owner_kind'=>$kind,'owner_id'=>$id,'kind'=>$method,'name'=>trim($a['name']??$person['name']),
        'number_secret'=>$db->seal($number),'number_hash'=>$db->hash('account',$number),'ends'=>substr($number,-4),'typed_by'=>$who,'state'=>'needs_check']);
    if($merchant)$c->add('shop_request',['merchant_id'=>$id,'kind'=>'account','account_id'=>$stored['id'],'asked_by'=>$who,'asked_at'=>now(),'state'=>'call_existing_number']);
    return ['last'=>$stored['ends'],'state'=>'call_existing_number'];
}
function askPay(Context $c):array {
    $db=$c->db;$i=$c->input;
    if($c->name==='pay.answer_question'){
        if($db->row('shop_request',$i['question'])){
            $q=$db->row('shop_request',$i['question']);
            if($q['kind']==='account'||$q['state']!=='open')missing();
            $c->update('shop_request',$q['id'],['answer'=>$i['text'],'state'=>'answered']);
        }else{
            $q=$db->row('question',$i['question'])??missing();
            $c->update('question',$q['id'],['answer'=>$i['text'],'answered_by'=>$c->who['id']]);
        }
        return ['state'=>'answered'];
    }
    if(!isset($c->who['merchant'])){
        $line=$db->row('pay_line',$i['line']??'')??missing();
        if($line['owner_id']!==$c->who['id']||!in_array($line['state'],['ready','held','question'],true))missing();
        $q=$c->add('question',['pay_line_id'=>$line['id'],'asked_by'=>$c->who['id'],'text'=>$i['text'],'at'=>now()]);
        return ['id'=>$q['id'],'state'=>'open'];
    }
    $id=$c->shopId();$parcel=null;
    if(isset($i['line'])){
        $parcel=$db->one('SELECT id FROM parcel WHERE (id=? OR code=?) AND merchant_id=?',[$i['line'],$i['line'],$id])??missing();
    }
    $q=$c->add('shop_request',['merchant_id'=>$id,'kind'=>isset($i['plan'])?'plan':'line','parcel_id'=>$parcel['id']??null,'message'=>$i['text']??$i['plan'],'asked_by'=>$c->who['id'],'asked_at'=>now(),'state'=>'open']);
    return fields($q,['id','state']);
}

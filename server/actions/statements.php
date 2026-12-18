<?php
declare(strict_types=1);
namespace Inhouse;
use Inhouse\Rules;

function statementKey(string $value):string {
    return preg_replace('/^([A-Z]*)0+(?=\d)/','$1',strtoupper(preg_replace('/[\s-]+/','',$value)));
}
function sheetNumber(mixed $v,bool $weight=false):float|int {
    $v=str_replace(',','',trim((string)$v));
    if(!preg_match('/^-?\d{1,12}(?:\.\d+)?$/D',$v)||!$weight&&(float)$v!==(float)(int)$v)bad('Check the numbers. Amounts must be whole units.');
    return $weight?(float)$v:(int)$v;
}
function moneySheet(Context $c,string $type):array {
    $file=privateFile($c->db,$c->who,$c->input[$type],'statement');
    $sheet=sheetRows($file['path']);
    $options=$c->input['columns']??[];
    $map=$options[$type]??[];
    $start=$map['start']??0;
    if(!is_int($start)||$start<0||!isset($sheet[$start+1]))bad('Check the row with the column names.');
    if(!$map){
        $names=['order'=>['order','reference','ref','order number','order id'],'phone'=>['phone','mobile'],'cash'=>['cash','amount','cash taken','cod'],'city'=>['city','dest'],'date'=>['placed','delivered on','dlv date','date'],'payout'=>['payout','inv'],'state'=>['state','status'],'zone'=>['zone','rate'],'weight'=>['wt','weight','kg','kilos'],'they_paid'=>['paid','net','paid to you'],'fee_used'=>['delivery fee','fee']];
        foreach($sheet[$start] as $n=>$title)foreach($names as $field=>$choices)if(in_array(strtolower($title),$choices,true))$map[$field]=$n;
    }
    foreach($map as $key=>$n)if(!is_int($n)||$n<0||$n>511)bad('Choose a column in the sheet.');
    $out=[];
    foreach(array_slice($sheet,$start+1) as $row){
        if(!array_filter($row,'strlen'))continue;
        $cell=fn($k)=>$row[$map[$k]??-1]??'';
        $order=$cell('order');$phone=preg_replace('/\D/','',$cell('phone'));
        $cash=$cell('cash')!==''?sheetNumber($cell('cash')):null;
        $date=$cell('date');
        if(!$order&&(!$phone||$cash===null))bad('Choose a reference or a phone number and the amount.');
        $returned=(bool)preg_match('/return|undelivered/i',$cell('state'));
        $weight=sheetNumber($cell('weight')?:($cell($type==='orders'?'weight_kg':'charged_kg')?:0),true);
        $data=compact('order','phone','cash','date');
        if($type==='orders'){
            if($cash===null)bad('Enter each amount collected.');
            $out[]=$data+['weight_kg'=>$weight,'city'=>$cell('city'),'returned'=>$returned,'delivered'=>!$returned,
                'fee_used'=>sheetNumber($cell('fee_used')!==''?$cell('fee_used'):($options['fee']??250)),'return_fee'=>sheetNumber($options['return_fee']??125)];
        }else $out[]=$data+['charged_kg'=>$weight,'marked_returned'=>$returned,'other_city'=>(bool)preg_match('/other.city/i',$cell('zone')),
            'they_paid'=>sheetNumber($cell('they_paid')),'payout'=>$cell('payout')];
    }
    if(!$out)bad('Choose a sheet with orders.');
    return $out;
}
function matchMoney(Context $c):array {
    $i=$c->input;$orders=moneySheet($c,'orders');$statement=moneySheet($c,'statement');
    $keys=[];$unmatched=[];$payouts=[];
    $refs=fn($r)=>[$r['order']!==''?'o'.statementKey($r['order']):'',!empty($r['phone'])&&isset($r['cash'])?'p'.$r['phone'].'|'.$r['cash']:''];
    foreach($orders as $index=>$row){
        foreach($refs($row) as $key)if($key!=='')$keys[$key]=array_key_exists($key,$keys)?-1:$index;
        $orders[$index]+=['they_paid'=>0,'charged_kg'=>0,'payouts'=>[],'line_count'=>0,'marked_returned'=>false,'other_city'=>false];
    }
    foreach($statement as $s){
        if($s['payout']!=='')$payouts[$s['payout']]=true;
        [$a,$b]=$refs($s);$index=$keys[$a]??$keys[$b]??-1;
        if($index<0){$unmatched[]=$s;continue;}
        $o=&$orders[$index];
        $o['they_paid']+=$s['they_paid'];$o['line_count']++;
        $o['charged_kg']=max($o['charged_kg'],$s['charged_kg']);
        if($s['marked_returned'])$o['marked_returned']=true;
        if($s['other_city'])$o['other_city']=true;
        if($s['payout']!=='')$o['payouts'][]=$s['payout'];
        if($o['line_count']===1&&$s['date'])$o['date']=$s['date'];
        unset($o);
    }
    $stats=['count'=>count($orders),'paid'=>array_sum(array_column($statement,'they_paid')),'due'=>0,'payouts'=>count($payouts)];
    $rows=[];
    foreach($orders as $r){
        $x=Rules\statement_line($r);
        $stats['due']+=$x['should_pay'];
        if(abs($x['gap'])<10)continue;
        $r['payout']=implode(', ',$r['payouts']);
        $r['reason']=match(true){!$r['they_paid']=>'never_paid',str_contains($x['says'],'twice')=>'charged_twice',str_starts_with($x['says'],'Return fee')=>'return_fee',default=>'paid_less'};
        $rows[]=$r+$x;
    }
    foreach($unmatched as $r)if(abs($r['they_paid'])>=10)$rows[]=$r+['says'=>'Only in their file','reason'=>'in_theirs_only','city'=>'','should_pay'=>0,'gap'=>-$r['they_paid'],'line_count'=>1];
    $record=$c->add('statement',['company_name'=>$i['columns']['title']??'Statement','columns'=>encode($i['columns']??[]),'orders_file'=>$i['orders'],'statement_file'=>$i['statement'],
        'rate_card'=>$i['rate_card']??null,'by'=>$c->who['id'],'state'=>'gaps','at'=>now(),'stats'=>encode($stats)]);
    $ignore=array_column($c->db->all('SELECT says FROM gap_rule'),'says');
    foreach($rows as $r){
        $c->db->add('statement_line',['id'=>uid(),'statement_id'=>$record['id'],'order_no'=>$r['order']?:'Ending '.substr($r['phone'],-4),
            'city'=>$r['city'],'cash'=>($r['cash']??0)*100,'delivered_on'=>$r['date'],'payout'=>$r['payout'],'should_pay'=>$r['should_pay']*100,'they_paid'=>$r['they_paid']*100,
            'gap'=>$r['gap']*100,'reason'=>$r['reason'],'rule'=>$r['says'],'state'=>in_array($r['says'],$ignore,true)?'ignored':'open',
            'detail'=>encode(fields($r,['cash_fee','fee_used','returned','return_fee','weight_kg','charged_kg','line_count']))]);
    }
    return statementSummary($c->db,$record);
}
function statementSummary(Database $db,array $r):array {
    $claim=$db->one('SELECT id AS claim,message FROM claim WHERE statement_id=? ORDER BY rowid DESC LIMIT 1',[$r['id']]);
    return fields($r,['id','at','state'])+['title'=>$r['company_name']]+decode($r['stats'])+($claim??[]);
}
function statementItem(array $line):array {
    return fields($line,['id','city','payout','reason','note'])+['order'=>$line['order_no'],'date'=>$line['delivered_on'],'says'=>$line['rule'],
        'claim'=>$line['claim_id'],'answer'=>$line['state']==='claimed'?'looking':$line['state'],'ignored'=>$line['state']==='ignored']+
        array_map(fn($v)=>(int)($v/100),fields($line,['cash','should_pay','they_paid','gap']))+decode($line['detail']);
}
function statements(Context $c):array {
    $db=$c->db;$i=$c->input;$who=$c->who['id'];
    if($c->name==='pay.match')return matchMoney($c);
    if($c->name==='pay.list_statements'){
        $rows=$db->all('SELECT * FROM statement WHERE (? IS NULL OR state=?) ORDER BY at DESC',[$i['state']??null,$i['state']??null]);
        return array_map(fn($s)=>statementSummary($db,$s),$rows);
    }
    if(isset($i['statement'])){
        $r=$db->row('statement',$i['statement'])??missing();$c->guard($r);
        if($c->name==='pay.gaps'){
            $lines=$db->all('SELECT * FROM statement_line WHERE statement_id=? AND abs(gap)>=? AND (? IS NULL OR reason=?) ORDER BY rowid',[$r['id'],$i['over'],$i['reason']??null,$i['reason']??null]);
            $items=array_map(__NAMESPACE__.'\statementItem',$lines);
            if($days=$db->setting('first_rules',[])['unpaid_days']??null){
                foreach($items as &$row)if($row['reason']==='never_paid'&&$row['date']&&strtotime($row['date'])!==false&&strtotime($row['date'])<=strtotime(payDate($db,-$days))){
                    $row['says']='Follow up now. '.$row['says'];
                    $row['follow_up']=true;
                }
                unset($row);
                usort($items,fn($a,$b)=>($b['follow_up']??false)<=>($a['follow_up']??false));
            }
            return statementSummary($db,$r)+['lines'=>$items];
        }
        if(!$i['lines']||$r['state']!=='gaps'||!trim($i['message']))bad('Choose open lines and a message.');
        $lines=[];$total=0;
        foreach($i['lines'] as $id){
            if(!is_string($id)||isset($lines[$id]))bad('Choose each line once.');
            $l=$db->row('statement_line',$id)??missing();
            if($l['statement_id']!==$r['id']||$l['state']!=='open')missing();
            $lines[$id]=$l;$total+=$l['gap'];
        }
        $claim=$c->add('claim',['statement_id'=>$r['id'],'amount'=>$total,'message'=>$i['message'],'made_by'=>$who,'sent_at'=>now()]);
        foreach($lines as $id=>$line)$c->update('statement_line',$id,['claim_id'=>$claim['id'],'state'=>'claimed']);
        $c->update('statement',$r['id'],['state'=>'claimed']);
        return $claim;
    }
    if(isset($i['line'])){
        $r=$db->row('statement_line',$i['line'])??missing();$c->guard($r);$c->version($r);
        if($c->name==='pay.ignore_gap'){
            if($r['state']!=='open'||!trim($i['why']))bad('Choose an open gap and give a reason.');
            $list=[$r];
            if($i['always']){
                $c->add('gap_rule',['says'=>$r['rule'],'why'=>$i['why'],'by'=>$who]);
                $list=$db->all("SELECT * FROM statement_line WHERE state='open' AND rule=?",[$r['rule']]);
            }
            foreach($list as $l)$c->update('statement_line',$l['id'],['state'=>'ignored','note'=>$i['why']]);
            return ['ignored'=>count($list)];
        }
        if(!$r['claim_id']||$db->row('claim',$r['claim_id'])['closed_at'])bad('Choose an open claim.');
        if(isset($i['file']))privateFile($db,$c->who,$i['file'],'statement');
        return statementItem($c->update('statement_line',$r['id'],['state'=>$i['answer']==='looking'?'claimed':$i['answer'],'note'=>$i['note']??'']));
    }
    $claim=$db->row('claim',$i['claim'])??missing();
    if($claim['closed_at'])bad('This claim is closed.');
    $pending=$db->all("SELECT * FROM statement_line WHERE statement_id=? AND state IN ('claimed','open')",[$claim['statement_id']]);
    if($pending){
        $stats=['count'=>count($pending),'due'=>array_sum(array_column($pending,'should_pay'))/100,'paid'=>array_sum(array_column($pending,'they_paid'))/100,'payouts'=>0];
        $next=$c->add('statement',['company_name'=>'Carried forward · '.$db->row('statement',$claim['statement_id'])['company_name'],'by'=>$who,'at'=>now(),'state'=>'gaps','stats'=>encode($stats)]);
        foreach($pending as $line){
            unset($line['id'],$line['claim_id'],$line['version']);
            $c->add('statement_line',['statement_id'=>$next['id'],'state'=>'open']+$line);
        }
    }
    $c->update('claim',$claim['id'],['closed_at'=>now()]);
    $c->update('statement',$claim['statement_id'],['state'=>'closed']);
    return ['moved'=>count($pending)];
}

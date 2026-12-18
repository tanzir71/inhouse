<?php
declare(strict_types=1);
namespace Inhouse;
use Inhouse\Rules;

function heldCash(Database $db,string $rider):int {
    return (int)$db->value("SELECT coalesce(sum(CASE WHEN p.paid_first=0 AND (s.done_at IS NULL OR EXISTS(SELECT 1 FROM try a WHERE a.stop_id=s.id AND a.result='delivered' AND a.paid_by='cash')) THEN p.cash ELSE 0 END),0)
        FROM stop s JOIN run r ON s.run_id=r.id JOIN parcel p ON p.id=s.parcel_id WHERE r.rider_id=? AND r.state IN ('sent','out','back')",[$rider]);
}
function runScope(Context $c):array {
    if(isset($c->who['link'])){
        $link=$c->who['link'];
        if($link['kind']!=='rider')missing();
        return ['(r.id=? AND r.rider_id=?)',[$link['about_id'],$c->who['id']]];
    }
    return $c->scope('r.hub_id',null,'r.rider_id');
}
function runRow(Context $c,string $code):array {
    [$scope,$args]=runScope($c);
    $r=$c->db->one("SELECT r.*,p.name AS rider_name FROM run r LEFT JOIN person p ON r.rider_id=p.id WHERE ($scope) AND r.code=?",[...$args,$code])??missing();
    $c->guard($r);
    return $r;
}
function runStops(Context $c,array $run):array {
    $c->guard($run);
    return $c->db->all(PARCEL_SELECT.PARCEL_FROM.' WHERE r.id=? AND p.closed_at IS NULL ORDER BY s.n',[$run['id']]);
}
function runView(Context $c,array $run):array {
    $stops=runStops($c,$run);
    $rider=$c->db->row('rider',$run['rider_id'],'person_id')??missing();
    $cash=0;$done=0;$view=[];
    foreach($stops as $p){
        $cash+=$p['paid_first']?0:$p['cash'];
        if($p['tried_at'])++$done;
        $stop=parcelView($c,$p,isset($c->who['link']));
        if(isset($c->who['link']))$stop=fields($stop,['id','address','area','recipient','phone','lat','lng','contents','note','cash','paid','weight_g','merchant_name','status','result','paid_by','tried_run','version','stop','landmark','time','tries']);
        $view[]=$stop;
    }
    return fields($run,['day','state','version','rider_name','back_by','km','minutes'])+['id'=>$run['code'],'hub'=>$run['hub_id'],'rider'=>$run['rider_id'],
        'plan'=>$run['plan_id'],'stops'=>$view,'cash'=>$cash,'done'=>$done,'vehicle'=>$rider['vehicle'],'limit'=>$rider['cash_limit'],'holding'=>heldCash($c->db,$run['rider_id'])];
}
function listRuns(Context $c):array {
    [$scope,$args]=runScope($c);
    $filters=["($scope)"];
    foreach(['hub'=>'hub_id','state'=>'state','day'=>'day','run'=>'code'] as $key=>$col){
        if(isset($c->input[$key])&&($key!=='state'||$c->name==='parcels.list_runs')){$filters[]="r.$col=?";$args[]=$c->input[$key];}
    }
    if(!isset($c->input['state'])||$c->name!=='parcels.list_runs')$filters[]="r.state<>'closed'";
    $sql='SELECT r.*,p.name AS rider_name FROM run r JOIN person p ON p.id=r.rider_id WHERE '.implode(' AND ',$filters).' ORDER BY r.day DESC,r.code';
    $runs=[];$left=[];
    foreach($c->db->all($sql,$args) as $r)$runs[]=runView($c,$r);
    if(isset($c->who['link'])&&!$runs)missing();
    if(!isset($c->who['link'])){
        [$where,$values]=parcelScope($c);
        $left=$c->db->all("SELECT p.code AS id,p.area,p.cash,'Waiting for a run' AS no_run ".PARCEL_FROM." WHERE ($where) AND p.status='at_hub' AND r.id IS NULL AND p.closed_at IS NULL",$values);
    }
    return compact('runs','left');
}
function planRun(Context $c):array {
    $i=$c->input;$db=$c->db;$hub=hub($c,$i['hub']);$id=$hub['id'];
    $zone=new \DateTimeZone(company($db)['zone']);
    $today=(new \DateTimeImmutable('now',$zone))->format('Y-m-d');
    $start=new \DateTimeImmutable($today.' '.$i['leaves_at'],$zone);
    $end=new \DateTimeImmutable($today.' '.($i['back_by']??'21:00'),$zone);
    $minutes=intdiv($end->getTimestamp()-$start->getTimestamp(),60);
    if($minutes<=0)bad('Choose a return time after the start.');
    $riders=$db->all("SELECT d.* FROM rider d JOIN person p ON d.person_id=p.id WHERE p.state='active' AND d.hub_id=? AND d.paused_at IS NULL
        AND NOT EXISTS(SELECT 1 FROM run r WHERE r.rider_id=d.person_id AND r.state IN ('sent','out','back')) ORDER BY d.person_id",[$id]);
    foreach($riders as &$rider)$rider['cash_held']=heldCash($db,$rider['person_id']);
    unset($rider);
    $rows=$db->all("SELECT p.* FROM parcel p WHERE p.status='at_hub' AND p.hub_id=? AND p.closed_at IS NULL AND (p.want_day IS NULL OR p.want_day<=?)
        AND NOT EXISTS(SELECT 1 FROM stop s JOIN run r ON r.id=s.run_id WHERE s.parcel_id=p.id AND r.state IN ('sent','out','back'))
        ORDER BY CASE WHEN p.want_slot IS NOT NULL THEN 0 WHEN p.tries>0 THEN 1 ELSE 2 END,p.made_at,p.code",[$id,$today]);
    $summary=Rules\plan_runs($hub,$rows,$riders,$i['max_parcels'],$minutes);
    $plan=uid();
    if(!$i['dry_run']){
        if(!$summary['runs'])bad('No parcel fits. Add an available rider or change the times.');
        foreach($db->all("SELECT * FROM run WHERE hub_id=? AND state IN ('planned','draft')",[$id]) as $old)$c->update('run',$old['id'],['state'=>'closed','closed_at'=>now()]);
    }
    foreach($summary['runs'] as &$item){
        if(!$i['dry_run']){
            $run=$c->add('run',['code'=>'R-'.$db->serial('run',100),'hub_id'=>$id,'rider_id'=>$item['rider'],'day'=>$today,
                'leaves_at'=>gmdate('Y-m-d\TH:i:s\Z',$start->getTimestamp()),'back_by'=>$end->format('H:i'),'km'=>$item['km'],'minutes'=>$item['minutes'],'plan_id'=>$plan,'state'=>'planned']);
            $item['id']=$run['code'];
            foreach($item['stops'] as $j=>$p){
                $eta=$start->getTimestamp()+(int)(($j+1)*$item['minutes']*60/count($item['stops']));
                $c->add('stop',['run_id'=>$run['id'],'parcel_id'=>$p['id'],'n'=>$j+1,'eta'=>gmdate('Y-m-d\TH:i:s\Z',$eta)]);
            }
        }
        $item['stops']=array_column($item['stops'],'code');
    }
    unset($item);
    $c->says='Planned '.count($summary['runs']).' runs from '.$hub['name'];
    return $summary+['plan'=>$plan];
}
function undoPlan(Context $c):array {
    $db=$c->db;
    $sets=$db->all('SELECT * FROM run WHERE plan_id=?',[$c->input['plan']]);
    if(!$sets)missing();
    $log=$db->one("SELECT l.* FROM log l JOIN action_scope s ON s.log_id=l.id WHERE l.action='parcels.plan_run' AND s.table_name='run' AND s.record_id=? ORDER BY n DESC LIMIT 1",[$sets[0]['id']])??missing();
    if($log['undone_by']||$log['undo_until']<=now())fail('too_late','The plan cannot be undone now.');
    $before=decode($db->open($log['before']));$after=decode($db->open($log['after']));
    foreach($before as $index=>$saved){
        if($saved['table']!=='run')continue;
        $current=$db->row('run',$saved['id'])??missing();$c->guard($current);
        if($current['version']!==$after[$index]['version'])fail('conflict','One of the runs has changed. Plan again.');
        if($saved['before'])$c->update('run',$saved['id'],fields($saved['before'],['state','closed_at']));
        else $c->update('run',$saved['id'],['state'=>'closed','closed_at'=>now()]);
    }
    $db->update('log',$log['id'],['undone_by'=>(string)(1+(int)$db->value('SELECT max(n) FROM log'))]);
    return ['undone'=>$log['n']];
}
function checkRider(Database $db,array $run,int $amount):array {
    $d=$db->one("SELECT d.*,p.name,p.phone FROM rider d JOIN person p ON p.id=d.person_id WHERE d.person_id=? AND d.hub_id=? AND d.paused_at IS NULL AND p.state='active'",[$run['rider_id'],$run['hub_id']])??missing();
    if(heldCash($db,$d['person_id'])+$amount>$d['cash_limit'])bad('This rider would be over the cash limit.');
    return $d;
}
function assignRider(Context $c):array {
    $i=$c->input;$db=$c->db;
    $run=runRow($c,$i['run']);$c->version($run);
    if(!in_array($run['state'],['draft','planned'],true))bad('This run has already left.');
    if(!empty($i['stop'])){
        $dest=isset($i['to_run'])?runRow($c,$i['to_run']):$run;
        $p=parcel($c,$i['stop']);
        if($dest['state']!=='planned'||$p['hub_id']!==$dest['hub_id']||$p['status']!=='at_hub')bad('Choose a planned run at the same hub.');
        if($p['run_id']===$dest['id'])return ['id'=>$dest['code']];
        $view=runView($c,$dest);
        if(count($view['stops'])>=20)bad('Choose a run with space.');
        checkRider($db,$dest,$view['cash']+($p['paid_first']?0:$p['cash']));
        $n=1+(int)$db->value('SELECT max(n) FROM stop WHERE run_id=?',[$dest['id']]);
        if($p['run_id']){
            $old=runRow($c,$p['run_code']);
            if($old['state']!=='planned')bad('The old run has already been sent.');
            $c->update('stop',$p['stop_id'],['run_id'=>$dest['id'],'n'=>$n,'eta'=>null]);
            $c->update('run',$old['id'],[]);
        }else $c->add('stop',['run_id'=>$dest['id'],'parcel_id'=>$p['id'],'n'=>$n]);
        $c->update('run',$dest['id'],[]);
        return ['id'=>$dest['code']];
    }
    $next=$i['rider']??bad('Choose a rider.');
    checkRider($db,['rider_id'=>$next]+$run,runView($c,$run)['cash']);
    $c->update('run',$run['id'],['rider_id'=>$next]);
    return ['id'=>$run['code'],'rider'=>$next];
}
function sendRuns(Context $c):array {
    $db=$c->db;$out=[];
    foreach(many($c->input['runs']) as $code){
        $r=runRow($c,$code);
        $stops=runStops($c,$r);
        if(!$stops||$r['state']!=='planned')bad('Choose a planned run with at least one stop.');
        $d=checkRider($db,$r,array_sum(array_map(fn($p)=>$p['paid_first']?0:$p['cash'],$stops)));
        $token=makeLink($db,'rider',$r['id'],$r['rider_id'],43200);
        foreach($stops as $p){
            if($p['status']!=='at_hub')bad($p['code'].' is no longer at this hub.');
            moveParcel($c,$p,'on_run','rider',$d['person_id'],[],'Sent on '.$code);
        }
        $c->update('run',$r['id'],['state'=>'sent','sent_at'=>now()]);
        if($url=$db->setting('public_url'))queueNotice($db,$d['phone'],'Your run '.$code.' is ready. '.rtrim($url,'/').'/#/r/'.$token,'run');
        $out[]=['id'=>$code,'rider'=>$d['name'],'link'=>$token];
    }
    $c->says='Sent '.count($out).' runs';
    return $out;
}
function recordTry(Context $c):array {
    $db=$c->db;$i=$c->input;
    $p=parcel($c,$i['parcel']);
    $c->version($p,fields($p,['version','status','code']));
    if(!$p['run_id']||$p['tried_at']||$p['status']!=='on_run')fail('conflict','This stop has already changed. Open the run again.');
    $r=runRow($c,$p['run_code']);
    if(!in_array($r['state'],['sent','out'],true))bad('The hub must send this run first.');
    $geo=$i['place']??bad('Save the place where you tried.');
    if(abs($geo['lat'])>90||abs($geo['lng'])>180||$geo['accuracy_m']<0)bad('Check the location for this stop.');
    $done=$i['result']==='delivered';
    if(!$done&&empty($i['reason'])&&empty($i['photo']))bad('Choose a reason or add a photo.');
    if(!empty($i['photo']))privateFile($db,$c->who,$i['photo'],'delivery');
    if($done&&!$p['paid_first']&&$p['cash']>0&&(!in_array($i['paid_by']??'',['cash','mobile','card'],true)||($i['amount']??0)!==$p['cash']))bad('The payment must match the amount due.');
    $away=isset($p['lat'],$p['lng'])?(int)round(Rules\distance($p,$geo)):null;
    $counted=$away===null||$away<=300;
    $tries=$p['tries']+(int)$counted;
    $at=gmdate('Y-m-d\TH:i:s\Z',strtotime($i['at']));
    if(strtotime($at)>time()+300)bad('The attempt time is in the future.');
    $c->add('try',['parcel_id'=>$p['id'],'stop_id'=>$p['stop_id'],'n'=>$tries,'at'=>$at,'result'=>$i['result'],'reason'=>$i['reason']??null,
        'paid_by'=>$done?($p['paid_first']?'prepaid':($i['paid_by']??'none')):'none','amount'=>$done&&!$p['paid_first']?$p['cash']:0,'photo_id'=>$i['photo']??null,
        'metres_away'=>$away,'by'=>$c->who['id'],'sent_at'=>now(),'counted'=>(int)$counted]+fields($geo,['lat','lng','accuracy_m']));
    $next=moveParcel($c,$p,$i['result'],$done?'customer':'rider',$done?null:$r['rider_id'],['tries'=>$tries,'done_at'=>$done?$at:null],$i['reason']??'Delivered');
    $c->update('stop',$p['stop_id'],['done_at'=>$at]);
    if(!$done)$c->add('problem',['parcel_id'=>$p['id'],'why'=>match($i['reason']??null){'nobody_home'=>'nobody_home','wrong_address'=>'cant_reach',default=>'asked'},
        'found'=>str_replace('_',' ',$i['reason']??'Could not deliver'),'opened_at'=>now(),'answer_by'=>now(86400)]);
    $back=!$db->value('SELECT 1 FROM stop WHERE run_id=? AND done_at IS NULL',[$r['id']]);
    $c->update('run',$r['id'],['state'=>$back?'back':'out','returned_at'=>$back?now():null]);
    return ['id'=>$p['code'],'status'=>$next['status'],'version'=>$next['version'],'tries'=>$tries,'marked'=>!$counted,'complete'=>$back];
}
function dispatchRuns(Context $c):mixed {
    return match($c->name){
        'parcels.list_runs'=>listRuns($c),'parcels.plan_run'=>planRun($c),'parcels.undo_plan'=>undoPlan($c),
        'parcels.assign_rider'=>assignRider($c),'parcels.send_runs'=>sendRuns($c),'parcels.record_try'=>recordTry($c)
    };
}

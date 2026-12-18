<?php
declare(strict_types=1);
namespace Inhouse;
use Inhouse\Rules;

function depot(Context $c):mixed {
    $db=$c->db;$i=$c->input;
    if($c->name==='parcels.trace')return history($c,parcel($c,$i['parcel']));
    if($c->name==='parcels.pause_rider'){
        $row=$db->row('rider',$i['rider'],'person_id')??missing();
        $c->guard($row);
        $c->update('rider',$i['rider'],['paused_at'=>$i['paused']?now():null],'person_id');
        return ['id'=>$i['rider'],'paused'=>$i['paused']];
    }
    if($c->name==='parcels.list_riders'){
        [$scope,$params]=$c->scope('d.hub_id',null,'d.person_id');
        if(isset($i['hub'])){$scope.=' AND d.hub_id=?';$params[]=$i['hub'];}
        $rows=$db->all("SELECT d.person_id AS id,p.name,p.phone,d.hub_id AS hub,d.vehicle,d.cash_limit,d.paused_at,h.name AS hub_name
            FROM rider d JOIN person p ON p.id=d.person_id JOIN place h ON h.id=d.hub_id WHERE p.state='active' AND ($scope) ORDER BY p.name",$params);
        $out=[];
        foreach($rows as $r){
            $runs=$db->all("SELECT code FROM run WHERE rider_id=? AND state IN ('sent','out','back')",[$r['id']]);
            $state=$r['paused_at']?'paused':($runs?'working':'off');
            if(isset($i['state'])&&$i['state']!==$state)continue;
            $out[]=$r+['work'=>$runs?implode(', ',array_column($runs,'code')):'Free','state'=>ucfirst($state),'paused'=>!!$r['paused_at'],'cash_held'=>heldCash($db,$r['id'])];
        }
        return $out;
    }
    if($c->name==='parcels.list_hubs')return hubList($c);
    $h=hub($c,$i['hub']);$id=$h['id'];
    if($c->name==='parcels.close_bag'){
        $bag=$db->one("SELECT * FROM bag WHERE code=? AND to_hub=? AND state IN ('open','sent','receiving')",[$i['bag'],$id])??missing();
        $c->guard($bag,0,$id);$c->version($bag);
        $missing=$db->all('SELECT p.* FROM bag_parcel b JOIN parcel p ON p.id=b.parcel_id WHERE b.bag_id=? AND b.scanned_in_at IS NULL',[$bag['id']]);
        if($missing&&(empty($i['why'])||array_diff(array_column($missing,'code'),$i['missing']??[])))bad('List each missing parcel and say what happened.');
        foreach($missing as $p)moveParcel($c,$p,'missing','bag',$bag['id'],[],$i['why']);
        $c->update('bag',$bag['id'],['state'=>$missing?'closed_short':'closed','received_at'=>now(),'received_by'=>$c->who['id']]);
        return ['missing'=>array_column($missing,'code'),'closed'=>true];
    }
    if($c->name==='parcels.send_bag'){
        $other=$db->row('place',$i['destination'])??missing();
        if($other['id']===$id||$other['closed_at']||$other['company_id']!==$c->who['company'])bad('Choose another open hub.');
        $bag=$c->add('bag',['code'=>'B-'.$db->serial('bag',101),'from_hub'=>$id,'to_hub'=>$other['id'],'seal'=>$i['seal'],'sent_at'=>now(),'state'=>'sent']);
        foreach(many($i['parcels']) as $number){
            $p=parcel($c,$number);
            if($p['hub_id']!==$id||$p['status']!=='at_hub'||$p['run_id'])bad('Choose parcels at this hub that have no run.');
            $db->add('bag_parcel',['bag_id'=>$bag['id'],'parcel_id'=>$p['id']]);
            moveParcel($c,$p,'between_hubs','bag',$bag['id'],['hub_id'=>$other['id']],'Sent in '.$bag['code']);
        }
        return ['id'=>$bag['code']];
    }
    $p=parcel($c,$i['parcel']);$c->version($p,parcelView($c,$p));
    if(isset($i['pickup'])){
        $k=$db->one("SELECT * FROM pickup WHERE id=? AND hub_id=? AND merchant_id=? AND state='planned'",[$i['pickup'],$id,$p['merchant_id']])??missing();
        if($p['status']!=='new'||$p['pickup_id']!==$k['id'])bad('This order is not waiting at this pickup.');
        $scans=array_values(array_unique([...decode($k['scanned']),$p['code']]));
        $c->update('pickup',$k['id'],['scanned'=>encode($scans)]);
        return ['parcel'=>$p['code'],'scanned'=>count($scans)];
    }
    if($p['hub_id']!==$id)missing();
    if(isset($i['photo']))privateFile($db,$c->who,$i['photo'],'scan');
    $g=$i['weight_g']??$p['weighs_g']??$p['said_g'];
    $internal=$p['merchant_id']===$db->setting('distribution_merchant');
    $price=$internal?0:Rules\price_of_a_parcel(['weight_g'=>$g]+$p,liveRates($db,$p['rate_version'])['card'])['total'];
    $limit=$db->setting('first_rules',[])['weight_gap_percent']??null;
    if($limit&&abs($p['said_g']-$g)*100>$p['said_g']*$limit){
        $c->add('problem',['parcel_id'=>$p['id'],'why'=>'asked','found'=>'Weight gap above '.$limit.'%. Check both weights.','opened_at'=>now(),'answer_by'=>now(86400)]);
    }
    if($p['status']==='new')$p=moveParcel($c,$p,'picked_up','hub',$id,['picked_up_at'=>now()])+$p;
    if($p['status']==='between_hubs'&&$p['held_by_kind']==='bag'){
        $db->sql('UPDATE bag_parcel SET scanned_in_at=? WHERE bag_id=? AND parcel_id=?',[now(),$p['held_by_id'],$p['id']]);
    }
    $next=moveParcel($c,$p,'at_hub','hub',$id,['hub_id'=>$id,'shelf'=>$i['shelf']??null,'weighs_g'=>$g,'charge'=>$price],$i['damage']??'Scanned in');
    if(!$internal&&$price!==$p['charge']){
        $m=$db->row('merchant',$p['merchant_id']);
        if($m['phone'])queueNotice($db,$m['phone'],'The weight of '.$p['code'].' is now '.$g.' g. The courier charge has changed.','weight');
    }
    return ['id'=>$next['code'],'price'=>$price,'weight_g'=>$g];
}
function hubList(Context $c):array {
    $db=$c->db;
    [$scope,$args]=$c->scope('h.id');
    $hubs=$db->all("SELECT h.id,h.name,h.kind,m.name AS manager,
        (SELECT count(*) FROM parcel WHERE hub_id=h.id AND status='at_hub') AS here,
        (SELECT count(*) FROM parcel WHERE hub_id=h.id AND status='at_hub' AND made_at<?) AS late,
        (SELECT count(*) FROM rider WHERE hub_id=h.id AND paused_at IS NULL) AS riders,
        (SELECT coalesce(sum(amount),0) FROM cash_bag WHERE hub_id=h.id AND state='in_safe') AS held
        FROM place h LEFT JOIN person m ON h.manager_id=m.id WHERE ($scope) AND h.kind IN ('hub','partner') AND h.closed_at IS NULL ORDER BY h.name",[now(-86400),...$args]);
    $bags=$events=[];
    foreach($hubs as &$h){
        $h['kind']=$h['kind']==='hub'?'Hub':'Counter';
        $rows=$db->all('SELECT b.*,h.name AS origin FROM bag b JOIN place h ON b.from_hub=h.id WHERE b.to_hub=? ORDER BY b.sent_at DESC LIMIT 50',[$h['id']]);
        foreach($rows as $bag){
            $items=$db->all('SELECT b.scanned_in_at AS time,p.code AS parcel,m.name AS "from",p.area,p.said_g/1000.0 AS said,p.weighs_g/1000.0 AS weight,p.shelf FROM bag_parcel b JOIN parcel p ON p.id=b.parcel_id JOIN merchant m ON p.merchant_id=m.id WHERE b.bag_id=? ORDER BY b.scanned_in_at DESC',[$bag['id']]);
            $bags[]=['id'=>$bag['code'],'hub'=>$h['id'],'from'=>$bag['origin'],'state'=>str_starts_with($bag['state'],'closed')?'sealed':'open',
                'expected'=>array_column($items,'parcel'),'scans'=>array_values(array_filter($items,fn($r)=>$r['time']))];
        }
        array_push($events,...$db->all("SELECT p.code AS parcel,p.hub_id AS hub,u.at,u.kind AS status,u.note AS event FROM custody u JOIN parcel p ON u.parcel_id=p.id WHERE p.hub_id=? ORDER BY u.at DESC LIMIT 20",[$h['id']]));
    }
    return compact('hubs','bags','events');
}

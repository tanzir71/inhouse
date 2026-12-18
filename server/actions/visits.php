<?php
declare(strict_types=1);
namespace Inhouse;
use Inhouse\Rules;

function visits(Context $c):array {
    return match($c->name){
        'visits.coverage','visits.list_missed','visits.team_today'=>visitSummary($c),
        'visits.list_routes'=>fieldRoutes($c),'visits.send_route'=>sendVisitRoute($c),'visits.change_route'=>editVisitRoute($c),
        'visits.plan_route'=>catchUpRoute($c),'visits.even_out'=>balanceRoutes($c),
        'visits.list_shops','visits.add_shop','visits.join_shops'=>fieldShops($c),
        'visits.list_steps','visits.draft_steps','visits.publish'=>visitSteps($c),
        'visits.list_leave','visits.ask_leave','visits.approve_leave'=>fieldLeave($c),
        'visits.list_tickets','visits.change_ticket'=>fieldTickets($c),
        'visits.check_in','visits.save_visit','visits.reject'=>recordVisit($c),
        'visits.find_photos','visits.review_photo'=>visitPhotos($c),
        default=>denied()
    };
}
function fieldPlace(Context $c):string {
    $place=$c->db->setting('default_place');
    foreach($c->who['grants'] as $g){
        if(!in_array($c->action['needs'],$g['can'],true))continue;
        if($g['scope']!=='all'&&$g['place'])$place=$g['place'];
        break;
    }
    $c->guard(null,0,$place);
    return $place;
}
function fieldStaff(Context $c):array {
    [$where,$args]=$c->scope('g.place_id',null,null,'p.id');
    $people=$c->db->all("SELECT DISTINCT p.id,p.name,g.place_id,h.lat,h.lng FROM person p JOIN grant_ g ON g.person_id=p.id
        LEFT JOIN place h ON h.id=g.place_id JOIN role r ON r.id=g.role_id WHERE ($where) AND p.state='active'
        AND g.ended_at IS NULL AND (g.until_at IS NULL OR g.until_at>?) AND r.off_at IS NULL AND r.can LIKE '%visits.visits.add%' ORDER BY p.name",[...$args,now()]);
    $out=[];
    foreach($people as $row)$out[$row['id']]=$row;
    return array_values($out);
}
function fieldShop(Context $c,string $id):array {
    $shop=$c->db->one('SELECT * FROM shop WHERE id=? AND closed_at IS NULL',[$id])??missing();
    if(isset($c->who['link'])){
        $link=$c->who['link'];
        if($link['kind']!=='visits'||!$c->db->value('SELECT 1 FROM route_stop s JOIN route r ON s.route_id=r.id WHERE s.route_id=? AND s.shop_id=? AND s.day=r.scheduled AND r.person_id=?',[$link['about_id'],$id,$c->who['id']]))missing();
    }else $c->guard(null,0,$shop['place_id']);
    return $shop;
}
function fieldShops(Context $c):array {
    $i=$c->input;$db=$c->db;
    if($c->name==='visits.list_shops'){
        [$scope,$args]=$c->scope('s.place_id');
        $conditions=['s.closed_at IS NULL',"($scope)"];
        if(!empty($i['text'])){$conditions[]="(s.name||' '||s.address||' '||coalesce(s.owner,'')||' '||coalesce(s.phone,'')||' '||s.code) LIKE ?";$args[]='%'.$i['text'].'%';}
        if(isset($i['area'])){$conditions[]='s.area=?';$args[]=$i['area'];}
        if(isset($i['not_seen_days'])){$conditions[]="NOT EXISTS (SELECT 1 FROM visit v WHERE v.shop_id=s.id AND v.state='done' AND v.planned_on>=?)";$args[]=payDate($db,-$i['not_seen_days']);}
        $dupe="EXISTS(SELECT 1 FROM shop b WHERE b.place_id=s.place_id AND b.id<>s.id AND b.closed_at IS NULL AND (lower(b.name)=lower(s.name) OR b.phone=s.phone AND b.phone<>''))";
        if(!empty($i['doubles']))$conditions[]=$dupe;
        $where=implode(' AND ',$conditions);
        $total=$db->value("SELECT count(*) FROM shop s WHERE $where",$args);
        $rows=$db->all("SELECT s.*,$dupe AS similar,(SELECT max(v.planned_on) FROM visit v WHERE v.shop_id=s.id AND v.state='done') AS last
            FROM shop s WHERE $where ORDER BY s.name,s.id LIMIT 100 OFFSET ?",[...$args,($i['page']-1)*100]);
        return compact('rows','total');
    }
    if($c->name==='visits.add_shop'){
        $place=fieldPlace($c);
        if(!trim($i['name'])||!trim($i['address']))bad('Give the shop a name and an address.');
        if(empty($c->options['confirm'])&&$db->value("SELECT 1 FROM shop WHERE closed_at IS NULL AND place_id=? AND (lower(name)=lower(?) OR phone=?)",[$place,$i['name'],$i['phone']??null]))bad('A shop with this name or number already exists. Check the address and confirm.');
        $coords=$i['place']??[];
        if($coords&&!knownPlace($coords))bad('Check the latitude and longitude.');
        return $c->add('shop',['place_id'=>$place,'code'=>'S-'.$db->serial('shop',100)]+fields($i,['name','address','area','phone','owner','kind'])+fields($coords,['lat','lng']));
    }
    $keep=fieldShop($c,$i['keep']);$other=fieldShop($c,$i['join']);
    if($keep['id']===$other['id']||$keep['place_id']!==$other['place_id'])bad('Choose two separate shops in the same place.');
    foreach(['visit','shop_order','ticket'] as $table)foreach($db->all("SELECT id FROM $table WHERE shop_id=?",[$other['id']]) as $r){
        if($table==='visit'&&$db->value("SELECT 1 FROM visit a JOIN visit b ON a.planned_on=b.planned_on AND a.route_id=b.route_id WHERE a.id=? AND b.shop_id=? AND b.state IN ('done','planned')",[$r['id'],$keep['id']]))bad('Resolve overlapping visits on the same route before joining.');
        $c->update($table,$r['id'],['shop_id'=>$keep['id']]);
    }
    $db->sql('UPDATE route_stop SET shop_id=? WHERE shop_id=?',[$keep['id'],$other['id']]);
    $c->update('shop',$other['id'],['closed_at'=>now(),'joined_into'=>$keep['id']]);
    return $c->update('shop',$keep['id'],['owes'=>$keep['owes']+$other['owes']]);
}
function visitSummary(Context $c):array {
    $db=$c->db;$i=$c->input;[$scope,$args]=$c->scope('s.place_id',null,null,'v.person_id');
    $team=$c->name==='visits.team_today';$miss=$c->name==='visits.list_missed';
    $from=$team?($i['day']??payDate($db)):($i['from']??payDate($db,-6));$to=$team?$from:($i['to']??payDate($db));
    $visits=$db->all("SELECT v.id,v.state,v.kind_id,v.planned_on AS day,v.started_at,v.ended_at,v.person_id,v.person_id AS person,v.route_id AS route,
        s.id AS shop,s.name AS shop_name,s.area,s.address,s.lat,s.lng,s.best_time,p.name AS person_name,r.name AS route_name,
        coalesce(v.rejected_why,v.missed_why,v.location_note,'') AS why,
        EXISTS(SELECT 1 FROM photo ph WHERE ph.visit_id=v.id AND ph.state='new') AS flagged
        FROM visit v JOIN shop s ON v.shop_id=s.id JOIN person p ON v.person_id=p.id LEFT JOIN route r ON v.route_id=r.id
        WHERE ($scope) AND v.planned_on BETWEEN ? AND ? AND (? IS NULL OR v.kind_id=?) ORDER BY v.planned_on,v.rowid",
        [...$args,$from,$to,$i['kind']??null,$i['kind']??null]);
    $out=[];$by=$i['by']??'area';
    if($team)foreach(fieldStaff($c) as $p)$out[$p['id']]=$p+['visits'=>[],'route'=>'','last'=>''];
    foreach($visits as $v){
        $v['minutes']=$v['ended_at']?(int)round((strtotime($v['ended_at'])-strtotime($v['started_at']))/60):0;
        $done=$v['state']==='done';
        if($miss){
            if($done||isset($i['area'])&&$i['area']!==$v['area']||isset($i['route'])&&$i['route']!==$v['route'])continue;
            $v['misses']=(int)$db->value("SELECT count(*) FROM visit WHERE shop_id=? AND state<>'done' AND planned_on>coalesce((SELECT max(planned_on) FROM visit WHERE shop_id=? AND state='done'),'')",[$v['shop'],$v['shop']]);
            if($v['misses']>=$i['times_in_a_row'])$out[$v['shop']]=$v;
        }elseif($team){
            $id=$v['person_id'];
            $out[$id]??=['id'=>$id,'name'=>$v['person_name'],'visits'=>[],'last'=>''];
            $out[$id]['visits'][]=$v;$out[$id]['route']=$v['route_name'];
            if($v['started_at'])$out[$id]['last']=max($out[$id]['last'],substr($v['started_at'],11,5).' · '.$v['area']);
        }else{
            $id=$v[$by]??'unassigned';
            $out[$id]??=['id'=>$id,'name'=>$v[$by.'_name']??$id,'planned'=>0,'visited'=>0,'flagged'=>0,'order'=>0,'minutes'=>0,'on_time'=>0];
            $out[$id]['planned']++;
            if($done){
                $out[$id]['visited']++;$out[$id]['minutes']+=$v['minutes'];$out[$id]['flagged']+=$v['flagged'];
                if(substr($v['started_at'],0,10)===$v['day'])$out[$id]['on_time']++;
                $out[$id]['order']+=(int)$db->value("SELECT sum(total) FROM shop_order WHERE shop_id=? AND day=? AND state IN ('accepted','changed','confirmed','on_the_way','delivered')",[$v['shop'],$v['day']]);
            }
        }
    }
    if(!$team&&!$miss)foreach($out as &$r){
        $r+=Rules\coverage($r);
        $r['minutes']=(int)round($r['minutes']/max(1,$r['visited']));
        $r['on_time']=(int)round(100*$r['on_time']/max(1,$r['visited']));
    }
    if($miss)usort($out,fn($a,$b)=>$b['misses']<=>$a['misses']);
    return array_values($out);
}
function fieldLeave(Context $c):array {
    $i=$c->input;$db=$c->db;
    if($c->name==='visits.ask_leave'){
        if($i['to']<$i['from'])bad('Check the last day of leave.');
        $place=isset($c->who['link'])?$db->row('route',$c->who['link']['about_id'])['place_id']:fieldPlace($c);
        return $c->add('leave',['person_id'=>$c->who['id'],'place_id'=>$place,'from_on'=>$i['from'],'to_on'=>$i['to'],'kind'=>$i['kind'],'note'=>$i['note']??'','state'=>'asked']);
    }
    if($c->name==='visits.list_leave'){
        [$where,$args]=$c->scope('l.place_id',null,null,'l.person_id');
        $rows=$db->all("SELECT p.name,l.id,l.person_id,l.from_on AS 'from',l.to_on AS 'to',l.kind,l.note,l.state,l.cover_id AS cover
            FROM leave l JOIN person p ON p.id=l.person_id WHERE ($where) AND l.to_on>=? AND l.from_on<=? ORDER BY l.from_on",[...$args,$i['from']??'',$i['to']??'9999-12-31']);
        return ['rows'=>$rows,'people'=>fieldStaff($c)];
    }
    $r=$db->row('leave',$i['request'])??missing();$c->guard($r);
    if($r['state']!=='asked'||in_array($r['person_id'],[$c->who['id'],$c->approver['id']??null],true))bad('Another person must decide an open request.');
    if(isset($i['cover'])&&($i['cover']===$r['person_id']||!in_array($i['cover'],array_column(fieldStaff($c),'id'),true)))bad('Choose someone else on the team.');
    return $c->update('leave',$r['id'],['state'=>$i['yes']?'yes':'no','cover_id'=>$i['cover']??null,'answered_by'=>$c->approver['id']??$c->who['id']]);
}
function fieldTickets(Context $c):array {
    $db=$c->db;$i=$c->input;
    if($c->name==='visits.list_tickets'){
        [$where,$args]=$c->scope('s.place_id',null,null,'t.opened_by');
        $rows=$db->all("SELECT t.id,t.code,t.kind,t.text,t.state,t.replies,t.shop_id AS shop,s.name AS label,p.name AS found,t.who_id AS who
            FROM ticket t JOIN shop s ON s.id=t.shop_id JOIN person p ON p.id=t.opened_by WHERE $where ORDER BY t.rowid DESC",$args);
        $out=[];
        foreach($rows as $r){
            foreach(['state','kind','who'] as $k)if(isset($i[$k])&&$r[$k]!==$i[$k])continue 2;
            $r['replies']=decode($r['replies']);$out[]=$r;
        }
        return $out;
    }
    if(isset($i['photo']))privateFile($db,$c->who,$i['photo'],'visit');
    if(isset($i['ticket'])){
        $r=$db->row('ticket',$i['ticket'])??missing();$s=fieldShop($c,$r['shop_id']);
        $c->guard($r+['place_id'=>$s['place_id'],'person_id'=>$r['opened_by']]);$c->version($r);
        $replies=decode($r['replies']);
        if(!empty($i['text']))$replies[]=['by'=>$c->who['name'],'text'=>$i['text'],'at'=>now()];
        return $c->update('ticket',$r['id'],['replies'=>encode($replies),'who_id'=>$i['who']??$r['who_id'],'state'=>$i['state']??$r['state']]);
    }
    if(empty($i['shop'])||empty(trim($i['text']??'')))bad('Choose a shop and say what needs fixing.');
    $s=fieldShop($c,$i['shop']);
    if(!isset($c->who['link']))$c->guard(['place_id'=>$s['place_id'],'person_id'=>$c->who['id']]);
    return $c->add('ticket',['code'=>'T-'.$db->serial('ticket',100),'kind'=>$i['kind']??'Other','text'=>$i['text'],'state'=>'open','shop_id'=>$s['id'],
        'opened_by'=>$c->who['id'],'opened_at'=>now(),'who_id'=>$i['who']??null,'photo_id'=>$i['photo']??null,'route_id'=>$c->who['link']['about_id']??null]);
}

<?php
declare(strict_types=1);
namespace Inhouse;
use Inhouse\Rules;

function knownPlace(array $p):bool {
    return isset($p['lat'],$p['lng'])&&is_numeric($p['lat'])&&is_numeric($p['lng'])&&abs((float)$p['lat'])<=90&&abs((float)$p['lng'])<=180;
}
function fieldRouteStats(array $stops):array {
    $last=null;$metres=0;$minutes=0;
    foreach($stops as $s){
        if($last&&knownPlace($s)&&knownPlace($last))$metres+=Rules\distance($last,$s)*1.35;
        $last=$s;$minutes+=$s['minutes']??7;
    }
    $km=round($metres/1000,1);$minutes+=(int)round($metres/100);$hours=round($minutes/60,1);
    return compact('km','minutes','hours')+['too_long'=>$minutes>480];
}
function fieldRoutes(Context $c):array {
    $db=$c->db;$i=$c->input;$link=$c->who['link']??null;
    if($link){
        $scope='r.id=? AND r.person_id=? AND r.sent_at IS NOT NULL';$args=[$link['about_id'],$c->who['id']];
    }else [$scope,$args]=$c->scope('r.place_id',null,null,'r.person_id');
    $list=$db->all("SELECT r.*,p.name AS person FROM route r LEFT JOIN person p ON p.id=r.person_id WHERE $scope ORDER BY r.name",$args);
    $routes=[];
    foreach($list as $r){
        if(isset($i['area'])&&$i['area']!==$r['area'])continue;
        $stops=$db->all("SELECT s.id,s.name,s.address,s.lat,s.lng,s.area,s.phone,s.owner,s.owes,v.id AS visit,coalesce(v.state,'planned') AS state,
            v.started_at AS started,v.steps_version,v.kind_id AS kind,v.rejected_why AS why
            FROM route_stop x JOIN shop s ON x.shop_id=s.id LEFT JOIN visit v ON x.shop_id=v.shop_id AND x.route_id=v.route_id AND x.day=v.planned_on
            WHERE x.route_id=? AND x.day=? AND s.closed_at IS NULL ORDER BY x.n",[$r['id'],$r['scheduled']]);
        foreach($stops as &$s){
            $v=liveVisitSteps($db,$s['kind'],$s['started']?$s['steps_version']:null);
            $s['kind']=$v['kind']??null;$s['step_version']=$v['number']??null;$s['minutes']=$v['minutes']??7;
            if($link)$s['steps']=$v['steps']??[];
            unset($s['steps_version']);
        }
        unset($s);
        $stats=fieldRouteStats($stops);
        if(!empty($i['too_long'])&&!$stats['too_long'])continue;
        $counts=$db->all('SELECT day,count(*) AS n FROM route_stop WHERE route_id=? GROUP BY day ORDER BY day',[$r['id']]);
        $routes[]=fields($r,['id','name','person','person_id','kind','version','area'])+$stats+['day'=>$r['scheduled'],'state'=>$r['sent_at']?'sent':'draft','counts'=>array_column($counts,'n'),'stops'=>$stops];
    }
    if($link&&!$routes)missing();
    return ['routes'=>$routes,'people'=>$link?[]:fieldStaff($c)];
}
function saveFieldRoute(Context $c,?array $r,string $name,string $area,string $person,string $day,array $shops,string $kind='normal'):array {
    $db=$c->db;
    $place=$r['place_id']??$shops[0]['place_id']??fieldPlace($c);
    $staff=array_column(fieldStaff($c),null,'id');
    if(!isset($staff[$person]))bad('Choose a person with access to visits.');
    $worker=personnel($db,$person);
    if(!can($worker,catalog()['visits.save_visit'],['place_id'=>$place,'person_id'=>$person])['ok'])denied('This person cannot visit these shops.');
    if(!trim($name)||!trim($area)||count($shops)>200)bad('Choose the area, route name and up to 200 shops.');
    foreach($shops as $shop)if($shop['place_id']!==$place)bad('Keep a route within one place.');
    $values=['name'=>$name,'kind'=>$kind,'person_id'=>$person,'area'=>$area,'place_id'=>$place,'scheduled'=>$day,'sent_at'=>null];
    if($r){
        $id=$r['id'];$c->guard($r);$c->version($r);
        if($db->value('SELECT 1 FROM visit WHERE route_id=? AND planned_on=? AND started_at IS NOT NULL',[$id,$r['scheduled']]))bad('This route has started. Add a new one.');
        $db->sql("UPDATE link SET revoked_at=? WHERE kind='visits' AND about_id=? AND revoked_at IS NULL",[now(),$id]);
        $db->sql("DELETE FROM visit WHERE route_id=? AND planned_on=? AND state='planned' AND started_at IS NULL",[$id,$r['scheduled']]);
        $db->sql('DELETE FROM route_stop WHERE route_id=? AND day=?',[$id,$day]);
        $next=$c->update('route',$id,$values);
    }else $next=$c->add('route',$values);
    foreach($shops as $n=>$s)$db->add('route_stop',['route_id'=>$next['id'],'shop_id'=>$s['id'],'day'=>$day,'n'=>$n+1]);
    return fields($next,['id','name','version','person_id','area'])+['person'=>$staff[$person]['name'],'state'=>'draft','day'=>$day,'stops'=>$shops]+fieldRouteStats($shops);
}
function editVisitRoute(Context $c):array {
    $db=$c->db;$i=$c->input;$r=$i['route']==='new'?null:($db->row('route',$i['route'])??missing());
    if($r)$c->guard($r);
    $day=$r['scheduled']??payDate($db);
    if(isset($i['day'])){
        $n=array_search($i['day'],['mon','tue','wed','thu','fri','sat','sun'],true);
        $offset=($n+8-(int)gmdate('N',strtotime(payDate($db))))%7;
        $day=payDate($db,$offset);
    }
    $ids=$i['shops']??array_column($db->all('SELECT shop_id FROM route_stop WHERE route_id=? AND day=? ORDER BY n',[$i['route'],$day]),'shop_id');
    $shops=array_map(fn($id)=>fieldShop($c,$id),many($ids,200));
    return saveFieldRoute($c,$r,$i['name']??$r['name']??'',$i['area']??$r['area']??'',$i['person']??$r['person_id']??'',$day,$shops,$r['kind']??'normal');
}
function sendVisitRoute(Context $c):array {
    $db=$c->db;$id=$c->input['route'];$r=$db->row('route',$id)??missing();
    $c->guard($r);$c->version($r);
    if($r['sent_at']||$r['scheduled']<payDate($db))bad('Choose a current unsent route.');
    $person=personnel($db,$r['person_id']);
    if(!can($person,catalog()['visits.save_visit'],$r)['ok'])denied('Choose a person who can visit shops.');
    $checklist=liveVisitSteps($db);
    if(!$checklist)bad('Publish a set of visit steps first.');
    $shops=$db->all('SELECT shop_id FROM route_stop WHERE route_id=? AND day=? ORDER BY n',[$id,$r['scheduled']]);
    if(!$shops)bad('Add shops to the route.');
    foreach($shops as $s){
        fieldShop($c,$s['shop_id']);
        $c->add('visit',['shop_id'=>$s['shop_id'],'planned_on'=>$r['scheduled'],'person_id'=>$r['person_id'],'route_id'=>$id,'kind_id'=>$checklist['kind'],'state'=>'planned']);
    }
    $c->update('route',$id,['sent_at'=>now()]);
    $link=makeLink($db,'visits',$id,$r['person_id'],max(86400,strtotime($r['scheduled'].' +2 days')-time()));
    $url=$db->setting('public_url');
    if($url&&$person['phone'])queueNotice($db,$person['phone'],'Your stops for '.$r['scheduled'].' are ready. '.rtrim($url,'/').'/#/v/'.$link,'visits');
    return ['id'=>$id,'person'=>$person['name'],'link'=>$link];
}
function catchUpRoute(Context $c):array {
    $db=$c->db;$i=$c->input;$day=$i['day'];
    if($day<payDate($db))bad('Choose today or a later date.');
    $shops=[];
    foreach(many($i['shops']) as $id){
        $s=fieldShop($c,$id);
        $s['misses']=$db->value("SELECT count(*) FROM visit WHERE shop_id=? AND state IN ('missed','rejected','planned') AND planned_on>coalesce((SELECT max(planned_on) FROM visit WHERE shop_id=? AND state='done'),'')",[$id,$id]);
        $shops[]=$s;
    }
    usort($shops,fn($a,$b)=>$b['misses']<=>$a['misses']);
    $people=[];$left=[];$routes=[];
    $hours=isset($i['finish_by'])?max(0,min(480,(int)substr($i['finish_by'],0,2)*60+(int)substr($i['finish_by'],3,2)-480)):480;
    foreach(fieldStaff($c) as $p){
        if(!empty($i['people'])&&!in_array($p['id'],$i['people'],true))continue;
        if($db->value("SELECT 1 FROM leave WHERE person_id=? AND state='yes' AND ? BETWEEN from_on AND to_on",[$p['id'],$day]))continue;
        $existing=$db->all('SELECT s.lat,s.lng FROM route_stop rs JOIN shop s ON s.id=rs.shop_id JOIN route r ON rs.route_id=r.id WHERE r.person_id=? AND rs.day=? ORDER BY rs.n',[$p['id'],$day]);
        $p['room']=$hours-fieldRouteStats($existing)['minutes'];
        $p['current']=$existing?end($existing):$p;$p['stops']=[];
        $people[$p['id']]=$p;
    }
    foreach($shops as $shop){
        $best=null;$travel=PHP_INT_MAX;
        foreach($people as $id=>$p){
            if(count($p['stops'])>=16||$p['place_id']&&$p['place_id']!==$shop['place_id'])continue;
            $cost=7+(knownPlace($p['current'])&&knownPlace($shop)?Rules\distance($p['current'],$shop)*.0135:5);
            if($cost<=$p['room']&&$cost<$travel){$best=$id;$travel=$cost;}
        }
        if(!$best){$left[]=$shop;continue;}
        $people[$best]['room']-=$travel;$people[$best]['current']=$shop;$people[$best]['stops'][]=$shop;
    }
    foreach($people as $p){
        $stops=$p['stops'];
        if(!$stops)continue;
        $name=$p['name'].' · Catch-up';$area=$stops[0]['area'];
        $routes[]=$i['dry_run']?compact('name','area','stops','day')+['person'=>$p['name'],'person_id'=>$p['id']]+fieldRouteStats($stops):
            saveFieldRoute($c,null,$name,$area,$p['id'],$day,$stops,'catch_up');
    }
    return compact('routes','left');
}
function balanceRoutes(Context $c):array {
    $db=$c->db;$i=$c->input;$limit=$i['most_hours']*60;$moves=[];$changed=[];
    $routes=array_values(array_filter(fieldRoutes($c)['routes'],fn($r)=>$r['state']==='draft'));
    foreach($routes as $index=>$route){
        while($routes[$index]['minutes']>$limit&&count($routes[$index]['stops'])>1){
            $stop=end($routes[$index]['stops']);$best=null;$least=PHP_INT_MAX;
            foreach($routes as $n=>$p){
                if($index===$n||$p['day']!==$route['day']||$p['minutes']>=$limit)continue;
                $m=fieldRouteStats([...$p['stops'],$stop])['minutes'];
                if($m<=$limit&&$m<$least){$best=$n;$least=$m;}
            }
            if($best===null)break;
            array_pop($routes[$index]['stops']);$routes[$best]['stops'][]=$stop;
            $routes[$index]['minutes']=fieldRouteStats($routes[$index]['stops'])['minutes'];$routes[$best]['minutes']=$least;
            $moves[]=['shop'=>$stop['name'],'from'=>$route['name'],'to'=>$routes[$best]['name']];
            $changed[$index]=$changed[$best]=true;
        }
    }
    if(!$i['dry_run'])foreach(array_keys($changed) as $n){
        $r=$routes[$n];$shops=array_map(fn($s)=>fieldShop($c,$s['id']),$r['stops']);
        saveFieldRoute($c,$db->row('route',$r['id']),$r['name'],$r['area'],$r['person_id'],$r['day'],$shops,$r['kind']);
    }
    return compact('moves');
}

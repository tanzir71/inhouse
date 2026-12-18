<?php
declare(strict_types=1);
namespace Inhouse;

function roleChecks(string $id,string $scope,array $rights,array $limits):array {
    $out=[];
    $add=function(bool $ok,string $name)use(&$out){$out[]=compact('ok','name');};
    $add($id!=='owner','The owner role stays intact');
    $add($scope!=='own_records','Merchant access stays on the shop page');
    $available=array_unique(array_column(array_filter(catalog(),fn($a)=>!in_array($a['places'],['link','anyone'],true)),'needs'));
    $add($rights&&!array_diff($rights,$available),'Every permission belongs to a staff action');
    $add(!array_filter($limits,fn($v)=>!is_int($v)||$v<0||$v>9007199254740991),'Limits are whole, non-negative amounts');
    $add(!array_intersect($rights,['access.roles.approve','access.system.approve']),'Only owners can publish roles and restore backups');
    $add($scope==='all'||!in_array('access.roles.change',$rights,true),'Local roles cannot change global roles');
    $grant=['role'=>$id,'scope'=>$scope,'place'=>'here','can'=>$rights,'limits'=>$limits];
    $profile=['id'=>'subject','grants'=>[$grant]];
    foreach(['pay.approve_run'=>'made_by','pay.release_line'=>'held_by','access.answer'=>'asked_by','checks.decide'=>'about_id','pay.change_account'=>'typed_by'] as $name=>$key){
        $action=catalog()[$name];
        $add(!can($profile,$action,[$key=>'subject'])['ok'],'No self-approval for '.strtolower($action['title']));
    }
    if($scope==='own'){
        $outside=false;
        foreach(catalog() as $a)if($a['places']!=='anyone'&&can($profile,$a,null,'elsewhere')['ok'])$outside=true;
        $add(!$outside,'Other places remain outside this role');
    }
    return $out;
}
function quarterlyReview(Database $db):void {
    $db->atomic(function()use($db){
        $next=$db->setting('next_review');
        if(!$next){$db->set('next_review',payDate($db,90));return;}
        if($next>payDate($db))return;
        $p=$db->one("SELECT p.id,p.phone FROM grant_ g JOIN person p ON p.id=g.person_id WHERE p.state='active' AND g.role_id='owner' AND g.ended_at IS NULL AND (g.until_at IS NULL OR g.until_at>?) LIMIT 1",[now()]);
        if(!$p)return;
        $result=act($db,'access.start_review',['who'=>'everyone','due'=>payDate($db,14)],['internal_person'=>$p['id']],['via'=>'system']);
        if($result['ok']&&$p['phone'])queueNotice($db,$p['phone'],'A new quarterly review is ready. Open Access to review current grants.','review');
    });
}

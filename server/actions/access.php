<?php
declare(strict_types=1);
namespace Inhouse;

function access(Context $c):mixed {
    $i=$c->input;$db=$c->db;
    return match(substr($c->name,7)){
        'list_apps','connect_app','stop_app'=>appKeys($c),
        'list_limits'=>$db->setting('two_people_over',[])+contract('roles')['two_people_over'],
        'set_map'=>setMap($c),
        'resolve_conflict'=>resolveConflict($c),'log'=>listLog($c),'list_actions'=>array_values(array_filter(catalog(),fn($a)=>!isset($i['tool'])||str_starts_with($a['name'],$i['tool'].'.'))),
        'list_roles','draft_role','change_role','set_limits'=>roles($c),
        'list_people','who_can','explain','invite','change_person','remove_person'=>people($c),
        'list_places','change_place'=>places($c),
        'ask','take_back','list_approvals'=>requests($c),
        'start_review','list_reviews','review'=>reviews($c),
        'connect_assistant','stop_assistant','list_assistants'=>assistants($c),
        'system_check'=>systemCheck($db,$i['part']??null),
        'backup'=>!empty($c->options['dry_run'])||$c->waiting?['preview'=>'Create a private backup']:backup($db,true),
        'restore'=>!empty($c->options['dry_run'])||$c->waiting?['preview'=>'Restore into a separate private folder']:restoreBackup($c),
        default=>denied()
    };
}
function setMap(Context $c):array {
    if(!in_array('owner',array_column($c->who['grants'],'role'),true)||isAssistant($c->who,$c->via))denied();
    $url=trim($c->input['url']??'');$credit=trim($c->input['credit']??'');
    if($url){
        if(!preg_match('~^https://[a-zA-Z0-9.-]+/[a-zA-Z0-9_./{}-]+$~D',$url)||!$credit)bad('Enter the HTTPS tile address and map credit.');
        foreach(['{x}','{y}','{z}'] as $key)if(!str_contains($url,$key))bad('Include {x}, {y} and {z} in the tile address.');
    }
    $c->db->set('map_tiles',$url?compact('url','credit'):null);
    return ['configured'=>(bool)$url];
}
function restoreBackup(Context $c):array {
    $db=$c->db;$backup=$db->row('backup',$c->input['backup'])??missing();
    if(!preg_match('/^[A-Z0-9]{26}$/D',$backup['id']))missing();
    $target=$db->data.'/restored-'.uid();
    $result=restore($db->data.'/backups/'.$backup['id'],$db->data.'/secrets.php',$target);
    return fields($result,['counts','restored'])+['directory'=>basename($target)];
}
function listLog(Context $c):array {
    $i=$c->input;$db=$c->db;
    [$scope,$args]=$c->scope('l.place_id',null,null,'l.person_id');
    $where=["($scope)"];
    foreach(['who'=>'l.person_id=?','action'=>'l.action=?','from'=>'l.at>=?','to'=>'l.at<=?','parcel'=>'l.about_code=?'] as $key=>$test)if(isset($i[$key])){$where[]=$test;$args[]=$i[$key];}
    $conditions=implode(' AND ',$where);
    $total=(int)$db->value("SELECT count(*) FROM log l WHERE $conditions",$args);
    $rows=$db->all("SELECT l.n AS id,l.says,l.at,l.action,l.result,l.why,l.via,l.undo_until,l.undone_by,l.person_id AS person,h.name AS place,
        coalesce(a.name || ', for ','') || coalesce(p.name,'Visitor') AS author
        FROM log l LEFT JOIN place h ON l.place_id=h.id LEFT JOIN person p ON p.id=l.person_id LEFT JOIN assistant a ON a.id=l.assistant_id
        WHERE $conditions ORDER BY l.n DESC LIMIT 50 OFFSET ?",[...$args,(($i['page']??1)-1)*50]);
    $conflicts=[];
    if(!isAssistant($c->who,$c->via)&&in_array('owner',array_column($c->who['grants'],'role'),true)){
        foreach($db->all('SELECT * FROM edit_conflict WHERE done_at IS NULL ORDER BY at LIMIT 50') as $r){
            $conflicts[]=fields($r,['id','at','action','who'])+decode($db->open($r['payload']));
        }
    }
    return compact('total','rows','conflicts');
}
function resolveConflict(Context $c):array {
    if(isAssistant($c->who,$c->via)||!in_array('owner',array_column($c->who['grants'],'role'),true))denied();
    $r=$c->db->row('edit_conflict',$c->input['conflict'])??missing();
    if($r['done_at'])fail('too_late','This conflict was already reviewed.');
    $decision=trim($c->input['why']);
    if(!$decision)bad('Record how you resolved the difference.');
    $c->update('edit_conflict',$r['id'],['done_at'=>now(),'done_by'=>$c->who['id'],'decision'=>$decision]);
    $c->says='Resolved a phone conflict for '.$r['action'].'. '.$decision;
    return ['resolved'=>$r['id']];
}
function protectOwner(Database $db,string $person):void {
    $owners=$db->all("SELECT DISTINCT p.id FROM person p JOIN grant_ g ON p.id=g.person_id WHERE g.role_id='owner' AND g.ended_at IS NULL AND (g.until_at IS NULL OR g.until_at>?) AND p.state='active'",[now()]);
    if(count($owners)===1&&$owners[0]['id']===$person)denied('Keep at least one active owner.');
}
function allowedRole(Context $c,string $role,array $places):array {
    $r=$c->db->row('role',$role)??missing();
    if(!$r['version']||$r['off_at']||$r['scope']==='own_records')bad('Choose an active staff role. Invite shop people from their shop page.');
    if(!$places&&$r['scope']!=='all')bad('Choose a place for this role.');
    $owner=in_array('owner',array_column($c->who['grants'],'role'),true);
    if(!$owner){
        if($r['scope']==='all'||$role==='owner')denied('Ask an owner to assign access across all places.');
        foreach(decode($r['can']) as $permission){
            foreach($places?:[null] as $place){
                $ok=false;
                foreach($c->who['grants'] as $grant)if(in_array($permission,$grant['can'],true)&&scopeAllows($c->who,$grant,null,$place))$ok=true;
                if(!$ok)denied('Only give permissions you hold at these places.');
            }
        }
    }
    foreach($places as $id){
        if(!is_string($id)||!$c->db->value('SELECT 1 FROM place WHERE id=? AND closed_at IS NULL AND company_id=?',[$id,$c->who['company']]))missing();
        $c->guard(null,0,$id);
    }
    return $r;
}
function addGrants(Context $c,string $person,string $role,array $places,?string $until=null):void {
    $db=$c->db;
    $r=allowedRole($c,$role,$places);
    if($until&&$until<gmdate('Y-m-d'))bad('Choose a future end date.');
    foreach(array_unique($places?:[null]) as $id)$c->add('grant_',['person_id'=>$person,'place_id'=>$id,'role_id'=>$role,'given_at'=>now(),
        'given_by'=>$c->who['id'],'until_at'=>$until?$until.'T23:59:59Z':null]);
    if($role==='rider'&&$places){
        if($db->row('rider',$person,'person_id'))$c->update('rider',$person,['hub_id'=>$places[0],'paused_at'=>null],'person_id');
        else $c->add('rider',['person_id'=>$person,'hub_id'=>$places[0],'vehicle'=>'Motorbike','per_parcel'=>12000,'per_km'=>800,'cash_limit'=>decode($r['limits'])['cash_in_hand']??6000000],'person_id');
    }elseif($db->row('rider',$person,'person_id'))$c->update('rider',$person,['paused_at'=>now()],'person_id');
}
function staffScope(Context $c,string $id):array {
    $p=$c->db->one('SELECT id,name,phone,state,version,company_id FROM person WHERE company_id=? AND id=?',[$c->who['company'],$id])??missing();
    if($c->db->row('merchant_person',$id,'person_id'))missing();
    $grants=$c->db->all('SELECT g.*,r.scope FROM grant_ g JOIN role r ON r.id=g.role_id WHERE person_id=? AND ended_at IS NULL',[$id]);
    foreach($grants as $grant){
        if(!$grant['place_id']&&!in_array('all',array_column($c->who['grants'],'scope'),true))missing();
        $c->guard($p,0,$grant['place_id']);
    }
    if(!$grants&&!in_array('all',array_column($c->who['grants'],'scope'),true))missing();
    return $p;
}
function people(Context $c):mixed {
    $i=$c->input;$db=$c->db;
    if($c->name==='access.invite'){
        if(!$i['people']||count($i['people'])>500)bad('Invite one to 500 people.');
        allowedRole($c,$i['role'],$i['places']);
        $added=[];
        foreach($i['people'] as $row){
            if(!is_array($row)||!is_string($row['name']??null)||trim($row['name'])==='')bad('Enter each person’s name.');
            $phone=phone(validate(['type'=>'string','format'=>'phone'],$row['phone']??null,'phone'));
            if($db->value('SELECT 1 FROM person WHERE phone=?',[$phone]))bad('One of these numbers is already on file.');
            $email=isset($row['email'])?validate(['type'=>'string','format'=>'email'],$row['email'],'email'):null;
            $p=$c->add('person',['company_id'=>$c->who['company'],'name'=>$row['name'],'phone'=>$phone,'email'=>$email,'state'=>'invited']);
            addGrants($c,$p['id'],$i['role'],$i['places'],$i['until']??null);
            queueNotice($db,$phone,'You have been invited to '.company($db)['name'].'. Use this phone number to sign in.','invitation',$email);
            $added[]=['id'=>$p['id'],'name'=>$p['name']];
        }
        return ['invited'=>$added];
    }
    if($c->name==='access.explain'){
        $p=staffScope($c,$i['person']);
        if($p['state']!=='active')return ['ok'=>false,'reason'=>'This person is not active.'];
        $a=catalog()[$i['action']]??missing();
        $answer=can(personnel($db,$p['id']),$a,null,$i['place']??null);
        return $answer+['reason'=>$answer['ok']?'An active grant covers this action.':'No active grant covers this action here.'];
    }
    if(in_array($c->name,['access.change_person','access.remove_person'],true)){
        $p=staffScope($c,$i['person']);$id=$p['id'];$c->version($p);
        protectOwner($db,$id);
        if($id===$c->who['id'])denied('Ask a different person to change your access.');
        if($c->name==='access.change_person'){
            $role=$i['role']??$db->value('SELECT role_id FROM grant_ WHERE person_id=? AND ended_at IS NULL LIMIT 1',[$id]);
            $locations=$i['places']??array_column($db->all('SELECT place_id FROM grant_ WHERE person_id=? AND ended_at IS NULL AND place_id IS NOT NULL',[$id]),'place_id');
            if(!$role)bad('Choose a role.');
            $db->sql('UPDATE grant_ SET ended_at=? WHERE person_id=? AND ended_at IS NULL',[now(),$id]);
            addGrants($c,$id,$role,$locations,$i['until']??null);
            $c->update('person',$id,[]);
            revoke($db,$id);
            return ['id'=>$id,'role'=>$role,'places'=>$locations];
        }
        $to=staffScope($c,$i['work_goes_to']);
        if($to['id']===$id||$to['state']!=='active')bad('Choose someone active to take the work.');
        $c->update('person',$id,['state'=>'left','left_on'=>$i['last_day']]);
        $db->sql('UPDATE grant_ SET ended_at=? WHERE person_id=? AND ended_at IS NULL',[now(),$id]);
        revoke($db,$id);
        $db->sql('UPDATE passkey SET revoked_at=? WHERE person_id=? AND revoked_at IS NULL',[now(),$id]);
        $db->sql("UPDATE ticket SET who_id=? WHERE who_id=? AND state<>'done'",[$to['id'],$id]);
        $db->sql('UPDATE route SET person_id=?,version=version+1 WHERE person_id=?',[$to['id'],$id]);
        $db->sql("UPDATE visit SET person_id=? WHERE person_id=? AND state='planned'",[$to['id'],$id]);
        $db->sql("UPDATE case_ SET owner_id=? WHERE owner_id=? AND state<>'decided'",[$to['id'],$id]);
        $db->sql("UPDATE approval SET state='taken_back' WHERE asked_by=? AND state='waiting'",[$id]);
        $db->sql("UPDATE run SET rider_id=?,version=version+1 WHERE rider_id=? AND state IN ('draft','planned')",[$to['id'],$id]);
        $db->set('last_pay_'.$id,['by'=>$to['id'],'last_day'=>$i['last_day'],'state'=>'needs_count']);
        return ['removed'=>$id,'work_goes_to'=>$to['id']];
    }
    [$scope,$args]=$c->scope('g.place_id',null,null,'p.id');
    $where=["($scope)",'p.company_id=?','NOT EXISTS(SELECT 1 FROM merchant_person mp WHERE mp.person_id=p.id)'];$args[]=$c->who['company'];
    foreach(['place'=>'g.place_id','role'=>'g.role_id'] as $key=>$col)if(isset($i[$key])){$where[]="$col=?";$args[]=$i[$key];}
    if(isset($i['text'])){$where[]="instr(lower(p.name||' '||coalesce(p.phone,'')),lower(?))>0";$args[]=$i['text'];}
    $rows=$db->all('SELECT DISTINCT p.id,p.name,p.phone,p.state,p.version,p.joined_on,p.left_on,p.language FROM person p LEFT JOIN grant_ g ON g.person_id=p.id AND g.ended_at IS NULL WHERE '.implode(' AND ',$where).' ORDER BY p.name',$args);
    $result=[];
    foreach($rows as $p){
        if($c->name==='access.who_can'){
            if($p['state']!=='active')continue;
            $decision=can(personnel($db,$p['id']),catalog()[$i['action']]??missing(),null,$i['place']??null);
            if($decision['ok'])$result[]=fields($p,['id','name']);
            continue;
        }
        $p['grants']=[];
        foreach($db->all('SELECT id,role_id,place_id,until_at FROM grant_ WHERE person_id=? AND ended_at IS NULL',[$p['id']]) as $g){
            if(!can($c->who,$c->action,null,$g['place_id'])['ok'])continue;
            $p['grants'][]=['id'=>$g['id'],'role'=>$g['role_id'],'places'=>array_values(array_filter([$g['place_id']])),'until'=>$g['until_at']];
        }
        $p['active']=$p['state']==='active';
        if(isset($c->who['assistant'])&&!$c->who['assistant']['names_and_phones']){$p['name']='Hidden';unset($p['phone']);}
        $result[]=$p;
    }
    return $result;
}
function places(Context $c):array {
    $db=$c->db;$i=$c->input;
    if($c->name==='access.list_places'){
        [$where,$args]=$c->scope('id');
        return $db->all("SELECT id,name,area,kind,lat,lng,manager_id,version FROM place WHERE ($where) AND company_id=? AND closed_at IS NULL AND instr(lower(name),lower(?))>0 ORDER BY name",[...$args,$c->who['company'],$i['text']??'']);
    }
    $data=fields($i,['kind','name']);
    if(!trim($i['name']))bad('Give this place a name.');
    if(isset($i['area'])){
        $data['area']=encode($i['area']);
        if(isset($i['area']['lat'],$i['area']['lng'])){
            if(!knownPlace($i['area']))bad('Check the latitude and longitude.');
            $data+=fields($i['area'],['lat','lng']);
        }
    }
    if(isset($i['closed']))$data['closed_at']=$i['closed']?now():null;
    if(!isset($i['place']))return $c->add('place',$data+['company_id'=>$c->who['company']]);
    $row=$db->row('place',$i['place'])??missing();$c->guard($row,0,$row['id']);$c->version($row);
    if(!empty($i['closed'])&&$row['id']===$db->setting('default_place'))bad('Choose another primary workplace first.');
    return $c->update('place',$row['id'],$data);
}
function roles(Context $c):mixed {
    $db=$c->db;$i=$c->input;
    if($c->name==='access.list_roles'){
        $rows=isset($i['role'])?[$db->row('role',$i['role'])??missing()]:$db->all('SELECT * FROM role WHERE off_at IS NULL ORDER BY name');
        return array_map(fn($r)=>fields($r,['id','name','version'])+['where'=>$r['scope'],'can'=>decode($r['can']),'limits'=>decode($r['limits']),
            'draft'=>$db->value('SELECT max(version) FROM role_version WHERE role_id=? AND version>?',[$r['id'],$r['version']])?:null],$rows);
    }
    if($c->name==='access.set_limits'){
        foreach($i['limits'] as $action=>$value)if(empty(catalog()[$action]['asks_a_person'])||!is_int($value)||$value<0)bad('Choose an action and a whole limit.');
        if(!$db->row('setting','two_people_over','name'))$db->set('two_people_over',contract('roles')['two_people_over']);
        $c->update('setting','two_people_over',['value'=>encode($i['limits'])],'name');
        return $i['limits'];
    }
    $id=$i['role']??uid();
    if($id==='owner')denied('The owner role must retain control of the workspace.');
    if($c->name==='access.draft_role'){
        $can=array_keys(array_filter($i['can'],fn($v)=>$v===true));
        if(array_diff($can,array_column(catalog(),'needs')))bad('Choose permissions from the action list.');
        $role=$db->row('role',$id);
        $limits=$i['limits']??decode($role['limits']??'{}');
        $checks=roleChecks($id,$role['scope']??'own',$can,$limits);
        if(in_array(false,array_column($checks,'ok'),true))return ['role'=>$id,'version'=>0,'checks'=>$checks,'can'=>$can];
        if(!$role){
            if(empty($i['name']))bad('Name the role.');
            $role=$c->add('role',['id'=>$id,'name'=>$i['name'],'can'=>'[]','scope'=>'own','version'=>0]);
        }
        $version=max((int)$role['version'],(int)$db->value('SELECT max(version) FROM role_version WHERE role_id=?',[$id]))+1;
        $db->add('role_version',['role_id'=>$id,'version'=>$version,'can'=>encode($can),'limits'=>encode($i['limits']??decode($role['limits'])),'saved_by'=>$c->who['id'],'saved_at'=>now()]);
        return ['role'=>$id,'version'=>$version,'can'=>$can,'checks'=>$checks];
    }
    $r=$db->row('role',$id)??missing();$c->version($r);
    $draft=$db->one('SELECT * FROM role_version WHERE role_id=? AND version=? AND version>?',[$id,$i['version'],$r['version']])??missing();
    if($draft['version']!==(int)$db->value('SELECT max(version) FROM role_version WHERE role_id=?',[$id]))fail('conflict','A later draft exists.');
     $checks=roleChecks($id,$r['scope'],decode($draft['can']),decode($draft['limits']));
    if(in_array(false,array_column($checks,'ok'),true))bad('Resolve all permission issues before saving.');
    $saved=$c->update('role',$id,fields($draft,['can','limits']));
    if($saved['version']!==$draft['version']){
        $db->update('role',$id,['version'=>$draft['version']]);
        $c->changes['role:'.$id]['after']['version']=$draft['version'];
    }
    return ['role'=>$id,'version'=>$draft['version']];
}

<?php
declare(strict_types=1);
namespace Inhouse;
use Inhouse\Rules;

function stepsView(array $r):array {
    return ['id'=>$r['kind_id'].'-'.$r['version'],'kind'=>$r['kind_id'],'number'=>$r['version'],'name'=>$r['name'],'description'=>$r['what_for'],
        'minutes'=>decode($r['words'])['minutes']??7,'steps'=>decode($r['steps']),'state'=>$r['state'],'from'=>$r['from_on']];
}
function liveVisitSteps(Database $db,?string $kind=null,?int $version=null):?array {
    $row=$db->one("SELECT s.*,k.name,k.what_for FROM visit_steps s JOIN visit_kind k ON k.id=s.kind_id WHERE (? IS NULL OR s.kind_id=?)
        AND ((? IS NOT NULL AND s.version=?) OR (? IS NULL AND s.state='live' AND s.from_on<=?)) ORDER BY k.rowid ASC,s.version DESC LIMIT 1",
        [$kind,$kind,$version,$version,$version,payDate($db)]);
    return $row?stepsView($row):null;
}
function visitSteps(Context $c):array {
    $db=$c->db;$i=$c->input;$kind=$i['kind']??null;
    if($c->name==='visits.list_steps'){
        $n=$i['version']??null;
        return array_map(__NAMESPACE__.'\stepsView',$db->all("SELECT s.*,k.name,k.what_for FROM visit_steps s JOIN visit_kind k ON k.id=s.kind_id
            WHERE (? IS NULL OR s.kind_id=?) AND (? IS NULL OR s.version=?) ORDER BY k.rowid,s.version",[$kind,$kind,$n,$n]));
    }
    if($c->name==='visits.publish'){
        $row=$db->one("SELECT * FROM visit_steps WHERE kind_id=? AND version=? AND state='draft'",[$kind,$i['version']])??missing();
        if($i['from']<payDate($db))bad('Choose a start date from today onwards.');
        $db->sql("UPDATE visit_steps SET state='live',from_on=? WHERE kind_id=? AND version=?",[$i['from'],$kind,$row['version']]);
        $c->update('visit_kind',$kind,['live_version'=>$row['version']]);
        foreach(fieldStaff($c) as $p){
            if(isset($i['to_people'])&&!in_array($p['id'],$i['to_people'],true))continue;
            $phone=$db->row('person',$p['id'])['phone'];
            if($phone)queueNotice($db,$phone,'Updated visit steps start on '.$i['from'].'. Open your route with a connection.','visits');
        }
        return ['number'=>$row['version'],'from'=>$i['from']];
    }
    $description=$i['describe']??'';
    $steps=$i['steps']??[];
    if(!$steps)foreach(preg_split('/[.\n]+/',$description) as $text){
        if(!trim($text))continue;
        $steps[]=['id'=>'step-'.count($steps),'type'=>preg_match('/photo/i',$text)?'photo':(preg_match('/count/i',$text)?'number':'text'),'label'=>trim($text),'must'=>true];
    }
    if(!$steps||count($steps)>40||!array_is_list($steps))bad('Choose one to 40 steps.');
    $seen=[];
    foreach($steps as $step){
        $id=$step['id']??'';
        if(!is_string($id)||!preg_match('/^[a-z][a-z0-9-]{0,39}$/iD',$id)||isset($seen[$id])||!is_string($step['label']??null)||!trim($step['label'])||
            !in_array($step['type']??'', ['choice','text','number','photo','yes'],true)||!is_bool($step['must']??null))bad('Give each step a separate name, label and type.');
        $seen[$id]=true;
    }
    if($kind){
        $db->row('visit_kind',$kind)??missing();
        $c->update('visit_kind',$kind,['what_for'=>$description]+fields($i,['name']));
    }else $kind=$c->add('visit_kind',['name'=>$i['name']??'Shop visit','what_for'=>$description])['id'];
    $number=1+(int)$db->value('SELECT max(version) FROM visit_steps WHERE kind_id=?',[$kind]);
    $db->add('visit_steps',['kind_id'=>$kind,'version'=>$number,'steps'=>encode($steps),'words'=>encode(['minutes'=>$i['minutes']??7,'shop_kind'=>$i['shop_kind']??null]),'made_by'=>$c->who['id'],'state'=>'draft']);
    return compact('kind','number');
}
function photoPrint(string $file):string {
    $src=imagecreatefromjpeg($file);
    if(!$src)bad('Take a new photo of the display.');
    $small=imagecreatetruecolor(9,8);
    imagecopyresampled($small,$src,0,0,0,0,9,8,imagesx($src),imagesy($src));
    $print='';
    for($y=0;$y<8;$y++){
        $byte=0;$prev=0;
        for($x=0;$x<9;$x++){
            $p=imagecolorat($small,$x,$y);
            $light=(($p>>16)&255)*299+(($p>>8)&255)*587+($p&255)*114;
            if($x)$byte=($byte<<1)+(int)($prev>$light);
            $prev=$light;
        }
        $print.=sprintf('%02x',$byte);
    }
    imagedestroy($src);imagedestroy($small);
    return $print;
}
function usedBefore(Database $db,string $print):?string {
    foreach($db->sql("SELECT id,print FROM photo WHERE length(print)=16 ORDER BY rowid DESC") as $prior){
        $bits=0;
        for($i=0;$i<16&&$bits<=6;$i++)$bits+=substr_count(decbin(hexdec($prior['print'][$i])^hexdec($print[$i])),'1');
        if($bits<=6)return $prior['id'];
    }
    return null;
}
function validMarks(array $marks):array {
    if(!array_is_list($marks)||count($marks)>1000)bad('Use up to 1,000 marks.');
    foreach($marks as $m){
        if(!is_string($m['tag']??null)||strlen($m['tag'])>140)bad('Name the item you marked.');
        foreach(['x','y'] as $k)if(!is_numeric($m[$k]??null)||$m[$k]<0||$m[$k]>1)bad('Keep marks inside the photo.');
    }
    return $marks;
}
function recordVisit(Context $c):array {
    $i=$c->input;$db=$c->db;$id=$c->who['id'];$link=$c->who['link']??null;
    if($c->name==='visits.reject'){
        $r=$db->row('visit',$i['visit'])??missing();
        $s=fieldShop($c,$r['shop_id']);
        $c->guard($r+['place_id'=>$s['place_id']]);$c->version($r);
        if(!trim($i['why'])||$r['state']!=='done')bad('Choose a completed visit and give a reason.');
        $c->update('visit',$r['id'],['state'=>'rejected','rejected_why'=>$i['why']]);
        $c->add('ticket',['code'=>'T-'.$db->serial('ticket',100),'kind'=>'Visit review','shop_id'=>$s['id'],'text'=>$i['why'],'state'=>'open',
            'opened_by'=>$id,'opened_at'=>now(),'who_id'=>$r['person_id'],'route_id'=>$r['route_id']]);
        $phone=$db->row('person',$r['person_id'])['phone'];
        if($phone)queueNotice($db,$phone,'Visit at '.$s['name'].' needs another look. '.$i['why'].' Reply to your supervisor.','visits');
        return ['id'=>$r['id'],'state'=>'rejected'];
    }
    $s=fieldShop($c,$i['shop']);
    $r=$db->one("SELECT v.* FROM visit v JOIN route r ON v.route_id=r.id AND v.planned_on=r.scheduled
        WHERE v.shop_id=? AND v.person_id=? AND v.state='planned' AND (? IS NULL OR v.route_id=?) ORDER BY v.planned_on LIMIT 1",
        [$s['id'],$id,$link['about_id']??null,$link['about_id']??null])??missing();
    $c->guard($r+['place_id'=>$s['place_id']]);$c->version($r);
    if($c->name==='visits.check_in'){
        if($r['started_at'])bad('You already checked in here.');
        $steps=liveVisitSteps($db,$r['kind_id'])??missing();
        $p=$i['place'];$coords=knownPlace($p)?fields($p,['lat','lng']):[];
        $metres=$coords&&knownPlace($s)?(int)round(Rules\distance($s,$p)):null;
        $accuracy=is_numeric($p['accuracy_m']??null)&&$p['accuracy_m']>=0?$p['accuracy_m']:9999;
        $flags=['far'=>$metres>100,'weak'=>$accuracy>50||!$coords];$flags['marked']=$flags['far']||$flags['weak'];
        $c->update('visit',$r['id'],['started_at'=>$i['at'],'metres_away'=>$metres,'accuracy_m'=>$accuracy,'open_state'=>$i['open'],
            'steps_version'=>$steps['number'],'location_note'=>$p['why']??null,'state'=>$i['open']==='open'?'planned':'missed',
            'missed_why'=>$i['open']==='open'?null:str_replace('_',' ',$i['open'])]+$coords);
        return compact('metres','flags')+['id'=>$r['id'],'number'=>$steps['number']];
    }
    if(!$r['started_at']||$r['started_at']!==$i['started']||strtotime($i['ended'])<strtotime($i['started'])||$r['kind_id']!==$i['kind']||$r['steps_version']!==$i['version'])bad('Use the time and steps from check-in.');
    $steps=liveVisitSteps($db,$r['kind_id'],$r['steps_version'])??missing();$photos=$i['photos']??[];
    $defaults=$db->setting('first_rules',[]);
    if(!empty($defaults['photo_required'])&&!$photos)bad('Take a service photo before finishing.');
    if(count($photos)>40)bad('Limit a visit to 40 photos.');
    $allowed=[];
    foreach($steps['steps'] as $step){
        $k=$step['id'];$v=$i['answers'][$k]??null;
        if($step['type']==='photo')$allowed[]=$k;
        if($step['must']&&($step['type']==='photo'?!in_array($k,array_column($photos,'step'),true):$v===null||$v===''))bad('Finish '.$step['label'].' first.');
        if($step['type']==='number'&&$v!==null&&(!is_int($v)||$v<0))bad('Check the counts.');
    }
    foreach($photos as $p){
        if(!in_array($p['step']??null,$allowed,true)||($p['live']??false)!==true||!is_string($p['file']??null))bad('Take a photo here.');
        $file=privateFile($db,$c->who,$p['file'],'visit');
        $print=photoPrint($file['path']);$previous=usedBefore($db,$print);
        $counted=$p['counted']??0;
        if(!is_int($counted)||$counted<0)bad('Enter the count first.');
        $c->add('photo',['visit_id'=>$r['id'],'file_id'=>$file['id'],'taken_at'=>$i['ended'],'live'=>1,'print'=>$print,'used_before'=>$previous,
            'counted'=>$counted,'marks'=>encode(validMarks($p['marks']??[])),'tag'=>$p['step']]);
    }
    $c->update('visit',$r['id'],['state'=>'done','ended_at'=>$i['ended'],'sent_at'=>now(),'answers'=>encode($i['answers'])]);
    if(($defaults['callback_every']??0)>0&&$db->serial('completed_visits')%$defaults['callback_every']===0){
        $c->add('ticket',['code'=>'T-'.$db->serial('ticket',100),'kind'=>'Call back','shop_id'=>$s['id'],'text'=>'Call to confirm the visit.','state'=>'open',
            'opened_by'=>$id,'opened_at'=>now(),'who_id'=>$db->setting('owner'),'route_id'=>$r['route_id']]);
    }
    return ['id'=>$r['id'],'state'=>'done'];
}
function canReadVisitFile(Database $db,array $who,string $id):bool {
    $row=$db->one('SELECT v.person_id,s.place_id FROM photo p JOIN visit v ON v.id=p.visit_id JOIN shop s ON v.shop_id=s.id WHERE p.file_id=?',[$id]);
    return $row&&can($who,catalog()['visits.find_photos'],$row)['ok'];
}
function visitPhotos(Context $c):array {
    $i=$c->input;$db=$c->db;
    if(isset($c->who['link']))denied('A supervisor reviews the photo.');
    [$scope,$args]=$c->scope('s.place_id',null,null,'v.person_id');
    $select="SELECT p.*,v.planned_on AS day,v.person_id,s.name,s.area,s.id AS shop,s.place_id FROM photo p JOIN visit v ON p.visit_id=v.id JOIN shop s ON s.id=v.shop_id WHERE ($scope)";
    if($c->name==='visits.find_photos'){
        $rows=[];
        foreach($db->sql($select.' ORDER BY p.rowid DESC',$args) as $r){
            if(isset($i['from'])&&$i['from']>$r['day']||isset($i['to'])&&$i['to']<$r['day']||!empty($i['odd'])&&!$r['used_before'])continue;
            foreach(['shop','tag','area'] as $k)if(isset($i[$k])&&$i[$k]!==$r[$k])continue 2;
            $rows[]=fields($r,['id','shop','day','name','area','state','suggested','counted','version'])+
                ['visit'=>$r['visit_id'],'file'=>$r['file_id'],'marks'=>decode($r['marks']),'reason'=>$r['used_before']?'Used before':'Review count'];
        }
        return $rows;
    }
    $r=$db->one($select.' AND p.id=?',[...$args,$i['photo']])??missing();
    $c->guard($r);$c->version($r);
    if($r['state']!=='new')bad('This photo has already been reviewed.');
    $marks=validMarks($i['marks']??decode($r['marks']));
    $state=match($i['result']){'fix_count'=>'fixed','new_photo'=>'asked_again','accept'=>'accepted'};
    $products=array_filter($marks,fn($m)=>!in_array($m['tag'],['Rival strips','Our rack'],true));
    $c->update('photo',$r['id'],['marks'=>encode($marks),'counted'=>$state==='fixed'?count($products):$r['counted'],'state'=>$state,'note'=>$i['note']??null,'reviewed_by'=>$c->who['id']]);
    if($state==='asked_again'){
        $phone=$db->row('person',$r['person_id'])['phone'];
        if($phone)queueNotice($db,$phone,'Take a new photo at '.$r['name'].'. '.($i['note']??''),'visits');
    }
    return ['id'=>$r['id'],'state'=>$state];
}

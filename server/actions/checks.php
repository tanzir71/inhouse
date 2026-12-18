<?php
declare(strict_types=1);
namespace Inhouse;
use Inhouse\Rules;

function checks(Context $c):array {
    return match($c->name){
        'checks.list_files','checks.add_file'=>checkSources($c),
        'checks.list_rules','checks.draft_rule','checks.turn_on','checks.turn_off','checks.run_now','checks.test_rule','checks.accuracy'=>checkRules($c),
        'checks.open_question','checks.answer'=>checkAnswer($c),
        'checks.list_cases','checks.get_case','checks.tell_person','checks.decide','checks.reopen','checks.hold_pay'=>reviewCase($c),
        default=>denied()
    };
}
function checkSources(Context $c):array {
    $db=$c->db;$i=$c->input;
    if($c->name==='checks.list_files'){
        $out=[];
        foreach(['parcels'=>'try','visits'=>'visit','pay'=>'pay_line','plan'=>'stock_move'] as $id=>$table){
            $columns=['day','ref','subject','amount','status','place'];
            if(in_array($id,['visits','parcels'],true))array_push($columns,'accuracy','distance');
            $out[]=['id'=>$id,'name'=>$id,'kind'=>'table','count'=>(int)$db->value('SELECT count(*) FROM '.identifier($table)),'columns'=>$columns,'state'=>'Live'];
        }
        foreach($db->all('SELECT * FROM source WHERE kind=? ORDER BY fresh_at',['file']) as $s){
            $due=['daily'=>86400,'weekly'=>604800][$s['refresh']]??null;
            $out[]=fields($s,['id','name','kind','refresh'])+['last'=>$s['fresh_at'],'count'=>$s['rows'],'columns'=>decode($s['columns']),'hidden'=>count(decode($s['hidden'])),
                'state'=>$due&&$s['fresh_at']<now(-$due)?'Update due':'Added'];
        }
        return $out;
    }
    $rows=sheetRows(privateFile($db,$c->who,$i['file'],'checks')['path']);
    if(count($rows)<2||count($rows)>10001||!trim($i['name']))bad('Name the file and include headings and up to 10,000 rows.');
    $headers=array_map('strtolower',array_shift($rows));
    $keys=array_intersect($headers,['day','ref','subject','amount','status','place','accuracy','distance']);
    if(array_diff(['subject','day'],$keys)||count($keys)!==count(array_unique($keys)))bad('Include day and subject. Use each heading once.');
    $s=$c->add('source',['name'=>trim($i['name']),'kind'=>'file','columns'=>encode(array_values($keys)),'hidden'=>encode(array_keys(array_diff_key($headers,$keys))),
        'rows'=>count($rows),'fresh_at'=>now(),'refresh'=>$i['refresh']]);
    foreach($rows as $index=>$values){
        $line=[];
        foreach($keys as $n=>$key){
            $v=$values[$n]??'';
            if(strlen($v)>400)bad('Use shorter references and labels.');
            if($key==='day')validate(['type'=>'string','format'=>'date'],$v,'day');
            if($key==='amount')$v=Rules\cents($v?:'0');
            if(in_array($key,['accuracy','distance'],true)){
                if($v!==''&&(!is_numeric($v)||!is_finite((float)$v)))bad('Enter metres as a number.');
                $v=$v===''?null:(float)$v;
            }
            $line[$key]=$v;
        }
        if(!trim($line['subject']))bad('Enter a subject on line '.($index+2).'.');
        $db->add('check_entry',['id'=>uid(),'source_id'=>$s['id']]+$line+['ref'=>'Line '.($index+2),'amount'=>0]);
    }
    return fields($s,['id','name','rows']);
}
function checkStats(Database $db,string $id,int $weeks):array {
    $start=payDate($db,1-7*$weeks);$trend=[];$confirmed=$cleared=0;$reasons=[];
    for($j=0;$j<$weeks;$j++)$trend[]=['start'=>gmdate('Y-m-d',strtotime($start)+604800*$j),'confirmed'=>0,'cleared'=>0];
    $waiting=(int)$db->value("SELECT count(*) FROM case_ WHERE rule_id=? AND state<>'decided'",[$id]);
    foreach($db->sql("SELECT decided_at,result,why FROM case_ WHERE rule_id=? AND state='decided' AND result IN ('cleared','confirmed') AND decided_at>=? ORDER BY decided_at DESC",[$id,$start]) as $r){
        $j=min($weeks-1,max(0,intdiv(strtotime($r['decided_at'])-strtotime($start),604800)));
        $trend[$j][$r['result']]++;
        if($r['result']==='confirmed')$confirmed++;
        else{$cleared++;if(count($reasons)<12)$reasons[]=$r['why'];}
    }
    $weak=$weeks>=4&&!array_filter(array_slice($trend,-4),fn($w)=>$w['confirmed']>=$w['cleared']);
    $percent=$confirmed+$cleared?(int)round(100*$confirmed/($confirmed+$cleared)):null;
    return compact('confirmed','cleared','percent','weak','trend','waiting','reasons')+['hours'=>0,'kept'=>0];
}
function ruleDetails(Database $db,array $r):array {
    $last=$db->one("SELECT at,found FROM rule_run WHERE rule_id=? AND kind='real' ORDER BY at DESC LIMIT 1",[$r['id']]);
    return fields($r,['id','name','state','opens_for','version','query','made_by'])+decode($r['steps'])+
        ['when'=>decode($r['when_'],null),'tell_person'=>(bool)$r['tell_person'],'error'=>$r['last_error'],'last'=>$last['at']??null,'found'=>$last['found']??null,
        'owner'=>$db->value('SELECT name FROM person WHERE id=?',[$r['opens_for']?:$r['made_by']])?:'Unassigned','stats'=>checkStats($db,$r['id'],12)];
}
function checkSchedule(Database $db,array $schedule):string {
    $kind=$schedule['kind']??'';
    if(!in_array($kind,['daily','hourly','weekly'],true))bad('Choose how often this check runs.');
    $time=validate(['type'=>'string','format'=>'time'],$schedule['time']??null,'time');
    $clock=new \DateTimeImmutable('now',new \DateTimeZone(company($db)['zone']));
    $at=$clock->setTime($kind==='hourly'?(int)$clock->format('H'):(int)substr($time,0,2),(int)substr($time,3,2));
    if($kind==='weekly'&&$clock->format('N')!=='1')$at=$at->modify('next Monday')->setTime((int)substr($time,0,2),(int)substr($time,3,2));
    if($at<=$clock)$at=$at->modify(match($kind){'weekly'=>'+1 week','daily'=>'+1 day','hourly'=>'+1 hour'});
    return gmdate('Y-m-d\TH:i:s\Z',$at->getTimestamp());
}
function draftCheck(Context $c):array {
    $db=$c->db;$i=$c->input;$name=trim($i['catch']??'');
    if(!$name||strlen($name)>600)bad('Give the check a short name.');
    if(empty($i['steps'])){
        $url=getenv('INHOUSE_CHECK_MODEL')?:bad('Choose steps by hand or connect a model on the server.');
        if(isAssistant($c->who,$c->via)||!empty($c->options['dry_run']))denied();
        $headers=[];$key=getenv('INHOUSE_CHECK_MODEL_TOKEN');
        if($key&&!preg_match('/[\r\n]/',$key))$headers[]='Authorization: Bearer '.$key;
        $reply=transfer($url,encode(['request'=>$name,'look_at'=>$i['look_at']??'parcels','fields'=>CHECK_FIELDS,'operators'=>CHECK_OPS,
            'example'=>[['field'=>'distance','op'=>'gt','value'=>500],['group'=>'subject','minimum'=>3,'order'=>'amount']]]),$headers,16384);
        if($reply['status']!==200)bad('The model was unavailable. Choose the steps by hand.');
        try{$i['steps']=decode($reply['body'])['steps']??[];}catch(\Throwable){bad('The model did not return steps.');}
    }
    $spec=compileCheck($i);
    if(isset($spec['end']['source']))$db->row('source',$spec['end']['source'])??missing();
    $r=$c->add('rule',['name'=>$name,'says'=>$name,'steps'=>encode(fields($spec,['steps','look_at','last_days'])),'query'=>$spec['query'],'state'=>'draft',
        'read_by'=>$c->who['id'],'made_by'=>$c->who['id']]);
    return ruleDetails($db,$r);
}
function checkRules(Context $c):array {
    $db=$c->db;$i=$c->input;
    if($c->name==='checks.list_rules'){
        $rows=$db->all('SELECT * FROM rule WHERE ? IS NULL OR state=? ORDER BY id DESC',[$i['state']??null,$i['state']??null]);
        return array_map(fn($r)=>ruleDetails($db,$r),$rows);
    }
    if($c->name==='checks.draft_rule')return draftCheck($c);
    $r=$db->row('rule',$i['rule'])??missing();$c->guard($r);$c->version($r);
    if($c->name==='checks.accuracy')return checkStats($db,$r['id'],$i['weeks']);
    if($c->name==='checks.turn_on'){
        $owner=personnel($db,$i['opens_for']);
        insist(can($owner,catalog()['checks.get_case']));
        compileCheck(decode($r['steps']));
        $when=fields($i['when'],['kind','time']);
        $saved=$c->update('rule',$r['id'],['state'=>'on','when_'=>encode($when),'opens_for'=>$owner['id'],'tell_person'=>(int)$i['tell_person'],
            'approved_by'=>$c->who['id'],'last_error'=>null,'next_at'=>checkSchedule($db,$when)]);
        return ruleDetails($db,$saved);
    }
    if($c->name==='checks.turn_off'){
        if(!trim($i['why']))bad('Give a reason for stopping the check.');
        $c->says='Stopped '.$r['name'].'. '.$i['why'];
        return ruleDetails($db,$c->update('rule',$r['id'],['state'=>'off','next_at'=>null]));
    }
    $live=$c->name==='checks.run_now';$spec=decode($r['steps']);
    if($live){
        if($r['state']!=='on')bad('Turn on this check first.');
        $owner=personnel($db,$r['opens_for']);
        insist(can(personnel($db,$r['approved_by']),catalog()['checks.turn_on']));
    }
    $result=runBoundedQuery($db,$spec,$live?payDate($db,1-$spec['last_days']):$i['from'],$live?payDate($db):$i['to']);
    $run=$c->add('rule_run',['rule_id'=>$r['id'],'version'=>$r['version'],'at'=>now(),'kind'=>$live?'real':'test',
        'rows_read'=>$result['read'],'found'=>count($result['matches']),'ms'=>$result['ms']]);
    $opened=[];
    foreach($result['matches'] as &$m){
        if($m['person'])$m['name']=$db->value('SELECT name FROM person WHERE id=?',[$m['person']])?:$m['subject'];
        $m['cleared']=(bool)$db->value("SELECT 1 FROM case_ WHERE rule_id=? AND about_id=? AND result='cleared'",[$r['id'],$m['subject']]);
        if(!$live)continue;
        $rows=encode($m['evidence']);
        if($db->value("SELECT 1 FROM case_ WHERE rule_id=? AND about_id=? AND (state<>'decided' OR rows=?)",[$r['id'],$m['subject'],$rows]))continue;
        if(count($opened)>=500)bad('Over 500 cases in one run. Narrow the check first.');
        $place=$m['place_id']?:$db->setting('default_place');
        insist(can($owner,catalog()['checks.get_case'],['place_id'=>$place,'owner_id'=>$owner['id']]));
        $case=$c->add('case_',['code'=>(string)$db->serial('case',1001),'rule_id'=>$r['id'],'run_id'=>$run['id'],'about_id'=>$m['subject'],
            'about_kind'=>$m['person']?'person':'record','amount'=>max(0,$m['amount']),'place_id'=>$place,'rows'=>$rows,'owner_id'=>$owner['id'],'opened_at'=>now(),'state'=>'open',
            'could_be'=>encode($spec['look_at']==='parcels'?['A late update after a phone lost power','A changed meeting point or weak location reading']:['A duplicate entry or a late update','A change agreed with a supervisor'])]);
        $contact=[];
        if($m['person']&&$r['tell_person']&&$db->value("SELECT 1 FROM person WHERE id=? AND state='active'",[$m['person']]))$contact=askForReply($c,$case);
        $opened[]=['id'=>$case['code'],'name'=>$m['name']]+$contact;
    }
    unset($m);
    return $result+compact('opened');
}
function scheduledChecks(Database $db):void {
    foreach($db->all("SELECT * FROM rule WHERE state='on' AND next_at<=? ORDER BY next_at LIMIT 30",[now()]) as $rule){
        $db->atomic(function()use($db,$rule){
            $next=checkSchedule($db,decode($rule['when_']));
            if(!$db->sql("UPDATE rule SET next_at=? WHERE id=? AND state='on' AND next_at=? AND version=?",[$next,$rule['id'],$rule['next_at'],$rule['version']])->rowCount())return;
            $reply=act($db,'checks.run_now',['rule'=>$rule['id']],['internal_person'=>$rule['made_by']],['via'=>'system']);
            if(!$reply['ok']){
                $db->update('rule',$rule['id'],['state'=>'stopped','last_error'=>$reply['say'],'next_at'=>null,'version'=>$rule['version']+1]);
                $db->add('rule_run',['id'=>uid(),'rule_id'=>$rule['id'],'version'=>$rule['version'],'at'=>now(),'kind'=>'real','error'=>$reply['say']]);
                $phone=$db->value("SELECT phone FROM person WHERE id=? AND state='active'",[$rule['opens_for']]);
                if($phone)queueNotice($db,$phone,'A scheduled check stopped. Open Checks to review it.','check_stopped');
            }
        });
    }
    $db->atomic(function()use($db){
        foreach($db->all("SELECT c.id,c.code,p.phone FROM case_ c JOIN person p ON p.id=c.owner_id WHERE c.state='asked' AND c.told_at<=? AND c.reply_at IS NULL AND c.escalated_at IS NULL AND p.state='active'",[now(-172800)]) as $r){
            if($r['phone'])queueNotice($db,$r['phone'],'No reply to case '.$r['code'].' after two days. Please review it.','case_reminder');
            $db->update('case_',$r['id'],['escalated_at'=>now()]);
            journal($db,['name'=>'System'],'system.escalate',['ok'=>true],['via'=>'system'],[],'Sent case '.$r['code'].' to its reviewer after two days without an answer');
        }
    });
}

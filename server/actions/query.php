<?php
declare(strict_types=1);
namespace Inhouse;

const CHECK_FIELDS=['status','amount','distance','accuracy','place','ref','subject','moved'];
const CHECK_OPS=['eq'=>'=','ne'=>'<>','gt'=>'>','lt'=>'<','ge'=>'>=','le'=>'<='];
const CHECK_INPUTS=['parcels','pay','visits','plan','file'];
function compileCheck(array $input):array {
    $look=$input['look_at']??'';$days=$input['last_days']??0;$steps=$input['steps']??[];
    if(!in_array($look,CHECK_INPUTS,true)||!is_int($days)||$days<1||$days>365||!is_array($steps)||!array_is_list($steps)||count($steps)<2||count($steps)>13)bad('Choose a source, a period and up to 12 conditions.');
    $last=array_pop($steps);$group=$last['group']??'';$order=$last['order']??'';$minimum=$last['minimum']??0;
    if(!in_array($group,['subject','place','ref'],true)||!in_array($order,['amount','times','farthest'],true)||!is_int($minimum)||$minimum<1||$minimum>10000)bad('Check how to group and order the matches.');
    $end=compact('group','order','minimum');
    if($look==='file')$end['source']=validate(['type'=>'string','format'=>'id'],$last['source']??null,'source');
    $parts=[];$conditions=[];$args=[];
    foreach($steps as $j=>$step){
        $field=$step['field']??null;$op=$step['op']??null;$value=$step['value']??null;
        if(!in_array($field,CHECK_FIELDS,true)||!is_string($op)||!isset(CHECK_OPS[$op])||!(is_string($value)||is_int($value)||is_float($value))||strlen((string)$value)>400)bad('Only listed fields and comparisons can be used.');
        $number=in_array($field,['amount','accuracy','distance','moved'],true);
        if($number){
            if(!is_numeric($value)||!is_finite((float)$value))bad('Enter a number for '.$field.'.');
            $value+=0;
        }elseif(!in_array($op,['eq','ne'],true))bad('Use is or is not for text.');
        else $value=(string)$value;
        $args[':p'.$j]=$value;
        $conditions[]=compact('field','op','value');
        $parts[]=$field.' '.CHECK_OPS[$op].' '.($number?"CAST(:p$j AS REAL)":":p$j");
    }
    $conditions[]=$end;
    $predicate=implode("\n  AND ",$parts);
    $query="SELECT $group, COUNT(*) AS times,\n       MAX(distance) AS farthest, SUM(amount) AS amount\nFROM $look\nWHERE day BETWEEN :start AND :end\n  AND $predicate\nGROUP BY $group\nHAVING COUNT(*) >= :minimum\nORDER BY $order DESC LIMIT 10000";
    return ['look_at'=>$look,'last_days'=>$days,'steps'=>$conditions]+compact('query','predicate','args','end');
}
function checkProjection(string $kind):string {
    // Never execute text from the saved query, a prompt, filename, heading or file cell.
    return match($kind){
        'parcels'=>"SELECT substr(a.at,1,10) day,p.code ref,r.rider_id subject,r.rider_id person,h.name place,h.id place_id,a.result status,
            p.cash amount,a.metres_away distance,a.accuracy_m accuracy,0 moved FROM try a INDEXED BY checks_parcel JOIN parcel p ON a.parcel_id=p.id
            JOIN stop s ON a.stop_id=s.id JOIN run r ON s.run_id=r.id JOIN place h ON h.id=r.hub_id WHERE a.at>=:start AND a.at<:end AND p.hidden=0",
        'visits'=>"SELECT v.planned_on day,v.id ref,v.person_id subject,v.person_id person,h.name place,h.id place_id,v.state status,
            0 amount,v.metres_away distance,v.accuracy_m accuracy,0 moved FROM visit v INDEXED BY checks_visit LEFT JOIN route r ON v.route_id=r.id
            LEFT JOIN place h ON h.id=r.place_id WHERE v.planned_on>=:start AND v.planned_on<:end",
        'pay'=>"SELECT b.to_on day,l.id ref,l.owner_id subject,CASE WHEN l.owner_kind='rider' THEN l.owner_id END person,h.name place,h.id place_id,l.state status,
            l.amount amount,NULL distance,NULL accuracy,0 moved FROM pay_run b INDEXED BY checks_pay CROSS JOIN pay_line l ON l.pay_run_id=b.id
            LEFT JOIN rider r ON r.person_id=l.owner_id LEFT JOIN place h ON h.id=r.hub_id WHERE b.to_on>=:start AND b.to_on<:end",
        'plan'=>"SELECT substr(m.at,1,10) day,m.id ref,i.code subject,NULL person,h.name place,h.id place_id,m.kind status,
            m.cases*i.cost amount,NULL distance,NULL accuracy,0 moved FROM stock_move m INDEXED BY checks_stock JOIN item i ON m.item_id=i.id
            LEFT JOIN place h ON h.id=coalesce(m.from_place,m.to_place) WHERE m.at>=:start AND m.at<:end",
        'file'=>"SELECT day,ref,subject,NULL person,place,NULL place_id,status,amount,distance,accuracy,0 moved FROM check_entry INDEXED BY checks_file
            WHERE source_id=:source AND day>=:start AND day<:end",
        default=>denied()
    };
}
function checkDeadline(int $deadline):void {
    if(hrtime(true)>=$deadline)bad('This check took ten seconds. Try fewer days.');
}
function queryCheck(string $file,array $spec,string $from,string $to,int $deadline):array {
    $start=hrtime(true);
    validate(['type'=>'string','format'=>'date'],$from,'from');validate(['type'=>'string','format'=>'date'],$to,'to');
    if($from>$to||strtotime($to)-strtotime($from)>365*86400)bad('Choose up to a year of history.');
    $compiled=compileCheck($spec);$cfg=$compiled['end'];
    $ro=new \PDO('sqlite:'.$file,null,null,[\PDO::SQLITE_ATTR_OPEN_FLAGS=>\PDO::SQLITE_OPEN_READONLY,\PDO::ATTR_ERRMODE=>\PDO::ERRMODE_EXCEPTION]);
    $ro->exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=150;');
    $source=checkProjection($compiled['look_at']);
    $stmt=$ro->prepare("SELECT *, (".$compiled['predicate'].") AS matched FROM ($source) LIMIT 10001");
    $args=$compiled['args']+[':start'=>$from,':end'=>gmdate('Y-m-d',strtotime($to)+86400)];
    if(isset($cfg['source']))$args[':source']=$cfg['source'];
    foreach($args as $key=>$value)$stmt->bindValue($key,$value,is_int($value)?\PDO::PARAM_INT:\PDO::PARAM_STR);
    $stmt->execute();$read=0;$groups=[];
    while($row=$stmt->fetch(\PDO::FETCH_ASSOC)){
        checkDeadline($deadline);
        if(++$read>10000)bad('This source has over 10,000 rows in that period. Try fewer days.');
        $key=$row[$cfg['group']];
        if(!$row['matched']||$key===null||$key==='')continue;
        unset($row['matched']);
        $groups[(string)$key][]=$row;
    }
    $matches=[];$freq=[];$size=$compiled['last_days']*86400;
    foreach($groups as $id=>$items){
        checkDeadline($deadline);
        usort($items,fn($a,$b)=>strcmp($a['day'],$b['day']));
        $first=$left=$times=0;
        foreach($items as $j=>$item){
            while(strtotime($item['day'])-strtotime($items[$left]['day'])>=$size)$left++;
            if($j+1-$left>=$times){$first=$left;$times=$j+1-$left;}
        }
        $freq[]=$times;
        if($times<$cfg['minimum'])continue;
        $evidence=array_slice($items,$first,$times);$head=$evidence[0];
        $amount=array_sum(array_column($evidence,'amount'));$farthest=max(array_column($evidence,'distance'))??0;
        if(!is_int($amount)||abs($amount)>9007199254740991)bad('Check the amounts in this group.');
        $matches[]=['subject'=>(string)$id,'name'=>(string)$id,'person'=>$cfg['group']==='subject'?$head['person']:null,'place'=>$head['place'],'place_id'=>$head['place_id']]+compact('amount','times','farthest','evidence');
    }
    usort($matches,fn($a,$b)=>$b[$cfg['order']]<=>$a[$cfg['order']]);
    $alternatives=[];$min=$cfg['minimum'];
    for($limit=max(1,$min-1);$limit<=$min+1;$limit++)$alternatives[]=['limit'=>$limit,'count'=>count(array_filter($freq,fn($n)=>$n>=$limit))];
    checkDeadline($deadline);
    return compact('matches','read','alternatives')+['ms'=>(int)ceil((hrtime(true)-$start)/1e6)];
}
function runBoundedQuery(Database $db,array $spec,string $from,string $to):array {
    $file=$db->one('PRAGMA database_list')['file'];
    $deadline=hrtime(true)+10000000000;
    $name=PHP_OS_FAMILY==='Windows'?'php.exe':'php';
    $php=getenv('INHOUSE_PHP_CLI')?:match(PHP_SAPI){
        'cli','cli-server'=>PHP_BINARY,
        default=>PHP_BINDIR.DIRECTORY_SEPARATOR.$name
    };
    if(!is_file($php)&&PHP_OS_FAMILY==='Windows'&&!getenv('INHOUSE_PHP_CLI'))$php=dirname(PHP_BINARY).DIRECTORY_SEPARATOR.$name;
    if(!function_exists('proc_open')||!is_file($php))bad('Checks need PHP CLI and proc_open so a slow read can be stopped.');
    $in=tmpfile();$out=tmpfile();$err=tmpfile();
    if(!$in||!$out||!$err)bad('A private temporary file could not be opened.');
    fwrite($in,encode(compact('file','spec','from','to')));rewind($in);
    $p=proc_open([$php,SERVER.'/check-reader.php'],[$in,$out,$err],$pipes,SERVER,null,['bypass_shell'=>true,'create_no_window'=>true]);
    if(!is_resource($p))bad('Could not start the read-only check.');
    try{
        while(proc_get_status($p)['running']){
            if(hrtime(true)>=$deadline){proc_terminate($p,9);bad('This check took ten seconds. Try fewer days.');}
            usleep(5000);
        }
        checkDeadline($deadline);
        rewind($out);
        $result=decode(stream_get_contents($out));
        if(isset($result['error']))bad($result['error']);
        if(!isset($result['matches']))bad('This check could not run. Check PHP CLI and SQLite on the server.');
        return $result;
    }finally{proc_close($p);fclose($in);fclose($out);fclose($err);}
}

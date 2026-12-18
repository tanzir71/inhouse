<?php
declare(strict_types=1);
namespace Inhouse;
use Inhouse\Rules;

final class CheckReport {
    public array $checks=[];
    public function __construct(private ?string $part){}
    public function try(string $part,string $title,callable $probe,string $help=''):void {
        if($this->part&&$this->part!==$part)return;
        try{$ok=$probe()===true;}catch(\Throwable $e){$ok=false;}
        $this->checks[]=[$title,$ok,$ok?'':($help?:'Review the installation and try this check again.'),$part];
    }
    public function person(string $part,string $title,bool $done,string $help):void {
        if(!$this->part||$this->part===$part)$this->checks[]=[$title,$done?true:null,$done?'':$help,$part];
    }
    public function result():array {
        $total=count($this->checks);
        $passed=count(array_filter($this->checks,fn($r)=>$r[1]===true));
        $failed=count(array_filter($this->checks,fn($r)=>$r[1]===false));
        $person=$total-$passed-$failed;
        return compact('total','passed','failed','person')+['checks'=>$this->checks,'demo'=>false,'at'=>now(),'ready'=>!$failed&&!$person&&$total===41];
    }
}
function clearScratch(string $dir):void {
    $root=realpath($dir);
    if(!$root||!preg_match('/^probe-[0-9A-Z]{26}$/D',basename($root))||is_link($dir))return;
    $iterator=new \RecursiveIteratorIterator(new \RecursiveDirectoryIterator($root,\FilesystemIterator::SKIP_DOTS),\RecursiveIteratorIterator::CHILD_FIRST);
    foreach($iterator as $entry){
        if($entry->isLink()||!$entry->isDir())unlink($entry->getPathname());
        else rmdir($entry->getPathname());
    }
    rmdir($root);
}
function systemCheck(Database $source,?string $part=null):array {
    $dir=$source->data.'/probe-'.uid();
    if(!mkdir($dir,0700))bad('Check write access to the private data folder.');
    try{
        $reader=new Database($source->data);
        $reader->sql('VACUUM INTO ?',[$dir.'/inhouse.sqlite']);
        writePrivate($dir.'/secrets.php',"<?php\nreturn ".var_export(array_replace($source->secret,['sender'=>['kind'=>'show']]),true).";\n");
        foreach(['backups','files','outgoing'] as $name)mkdir($dir.'/'.$name,0700);
        $scratch=new Database($dir);
        foreach($scratch->all('SELECT path FROM file') as $row){
            $path=$row['path'];
            if($path!==''&&preg_match('/^[a-zA-Z0-9_-]{40,50}$/D',$path)&&is_file($source->data.'/files/'.$path))copy($source->data.'/files/'.$path,$dir.'/files/'.$path);
        }
        $result=probe($scratch,$source->secret['sender']['kind'],$part);
        unset($scratch);
        return $result;
    }finally{gc_collect_cycles();clearScratch($dir);}
}
function probe(Database $db,string $sender,?string $part):array {
    $report=new CheckReport($part);
    $try=$report->try(...);
    $company=company($db);$hub=$db->setting('default_place');$owner=$db->setting('owner');
    $ownerAuth=['internal_person'=>$owner];
    $original=databaseCounts($db);
    $try('install','The database opens and can save a change',function()use($db){
        $db->atomic(fn()=>$db->set('probe',123),true);
        return $db->setting('probe')===null&&$db->value('PRAGMA integrity_check')==='ok';
    });
    $try('install','Foreign keys hold',fn()=>(int)$db->value('PRAGMA foreign_keys')===1&&!$db->all('PRAGMA foreign_key_check'));
    $try('install','A second reader can open the database',function()use($db){
        $other=new Database($db->data);
        return $other->value('PRAGMA journal_mode')==='wal'&&$other->value('SELECT name FROM company')===$db->value('SELECT name FROM company');
    });
    $try('install','The data folder is private',function()use($db){
        $url=$db->setting('public_url');
        if(!$url)return false;
        foreach(['data/inhouse.sqlite','server/data/inhouse.sqlite','lib/db.php','server/data/secrets.php'] as $path){
            $reply=transfer(rtrim($url,'/').'/'.$path,null,[],65536);
            if(!in_array($reply['status'],[403,404],true))return false;
        }
        return true;
    },'Set the public HTTPS address. Block access to the private data and program folders.');
    $try('install','A real sender is connected',fn()=>in_array($sender,['email','http'],true),'Replace the setup file sender with a working gateway or email sender.');
    $report->person('install','Change the starter password',!$db->value('SELECT starter_hash FROM person WHERE id=?',[$owner]),'Use the starter password once and choose your own, or sign in by phone.');
    $backup=null;
    $try('backup','A backup can be created',function()use(&$backup,$db){$backup=backup($db);return $backup['bytes']>0;});
    $try('backup','Every table can be counted',fn()=>($backup['counts']??null)===$original);
    $try('backup','A restored copy opens',function()use($db,$backup,$original){
        if(!$backup)return false;
        $answer=restore($db->data.'/backups/'.$backup['backup'],$db->data.'/secrets.php',$db->data.'/other');
        return $answer['counts']===$original;
    });
    $report->person('backup','Keep an off-site copy and separate keys',false,'Store the backup somewhere separate. Keep a recoverable copy of the encryption keys apart from it.');
    $create=function(string $role,string $location)use($company,$db){
        $id=uid();
        $db->add('person',['id'=>$id,'company_id'=>$company['id'],'name'=>'System check','phone'=>'+999'.random_int(100000000,999999999),'state'=>'active']);
        $db->add('grant_',['id'=>uid(),'person_id'=>$id,'role_id'=>$role,'place_id'=>$location,'given_at'=>now()]);
        return $id;
    };
    $otherHub=uid();
    $db->add('place',['id'=>$otherHub,'name'=>'Second hub','company_id'=>$company['id'],'kind'=>'hub']);
    $riders=[$create('rider',$hub),$create('rider',$otherHub)];
    $runs=[];
    foreach($riders as $j=>$id){
        $place=$j?$otherHub:$hub;
        $db->add('rider',['person_id'=>$id,'hub_id'=>$place,'vehicle'=>'Bike','per_parcel'=>0,'per_km'=>0,'cash_limit'=>10000]);
        $runs[]=uid();
        $db->add('run',['id'=>$runs[$j],'code'=>'R-'.random_int(30000000,39999999),'rider_id'=>$id,'day'=>gmdate('Y-m-d'),'hub_id'=>$place,'state'=>'out']);
    }
    $first=['internal_person'=>$riders[0]];
    $manager=['internal_person'=>$create('hub_manager',$hub)];
    $try('people','Sign-in works with a phone code',function()use($db,$riders){
        $phone=$db->value('SELECT phone FROM person WHERE id=?',[$riders[0]]);
        $db->sql('UPDATE delivery_queue SET tries=5');
        loginBegin($db,$phone,'probe');
        sendDue($db);
        $text=file_get_contents($db->data.'/outgoing/setup-messages.txt');
        preg_match('/code is (\d{6})/',$text,$m);
        return loginFinish($db,['phone'=>$phone,'code'=>$m[1]],'probe')['ok'];
    });
    $try('people','A rider sees only their own run',function()use($db,$first,$riders){
        $r=act($db,'parcels.list_runs',[],$first);
        return $r['ok']&&array_column($r['result']['runs'],'rider')===[$riders[0]];
    });
    $try('people','A hub sees only its own cash',function()use($db,$manager,$otherHub){
        $r=act($db,'parcels.list_cash',[],$manager);
        return $r['ok']&&!in_array($otherHub,array_column($r['result']['runs'],'hub'),true);
    });
    $try('people','Removing the last owner is refused',function()use($db,$ownerAuth,$owner,$riders){
        if((int)$db->value("SELECT count(DISTINCT person_id) FROM grant_ WHERE role_id='owner' AND ended_at IS NULL")>1){
            $db->sql("UPDATE grant_ SET ended_at=? WHERE role_id='owner' AND person_id<>?",[now(),$owner]);
        }
        try{protectOwner($db,$owner);}catch(ActionError $e){return $e->answer['code']==='not_allowed';}
        return false;
    });
    $try('people','Leaving ends existing sessions',function()use($db,$riders){
        $id=$riders[1];$session=sessionFor($db,$id,false)['session'];revoke($db,$id);
        return !act($db,'parcels.list_runs',[],['session'=>digest($session)])['ok'];
    });
    $try('people','Each change has an author',fn()=>!(bool)$db->value("SELECT 1 FROM log WHERE result='done' AND person_id IS NULL AND via NOT IN ('link','system') AND action NOT LIKE 'parcels.%'"));
    $try('people','The activity log has a continuous chain',fn()=>intact($db));
    $approver=$db->value("SELECT 1 FROM grant_ g JOIN person p ON p.id=g.person_id JOIN role r ON r.id=g.role_id WHERE g.ended_at IS NULL AND p.state='active' AND g.person_id<>? AND instr(r.can,?)>0",[$owner,'"pay.runs.approve"']);
    $report->person('people','Choose a separate pay approver',(bool)$approver,'Choose a second person with permission to approve payments.');
    $try('money','Amounts round in whole cents',fn()=>Rules\divide(105,10)===11&&Rules\divide(-105,10)===-11);
    $try('money','A parcel charge uses its rate card',fn()=>Rules\price_of_a_parcel(['zone'=>'next_day_city','plan'=>'small_shop','weight_g'=>1400,'cash'=>348000],contract('rules'))['total']===32662);
    $try('money','A maker cannot approve their own run',fn()=>!can(personnel($db,$owner),catalog()['pay.approve_run'],['made_by'=>$owner])['ok']);
    $try('money','Only the disputed part is held',fn()=>Rules\hold_part(['line'=>30000,'unclear'=>7000])['pay_now']===23000);
    $try('money','Account details can be encrypted and recovered',function()use($db){$v=token();$e=$db->seal($v);return $v!==$e&&hash_equals($v,$db->open($e));});
    $try('money','Ledger entries balance',fn()=>!$db->value('SELECT 1 FROM ledger GROUP BY entry_id HAVING sum(amount)<>0'));
    $try('money','Repeating one request adds only one merchant',function()use($db,$ownerAuth){
        $args=['name'=>'System check','phone'=>'+999123456789','plan'=>'standard'];
        $opts=['once'=>token()];$before=$db->value('SELECT count(*) FROM merchant');
        $a=act($db,'parcels.add_merchant',$args,$ownerAuth,$opts);$b=act($db,'parcels.add_merchant',$args,$ownerAuth,$opts);
        return $a['ok']&&$a===$b&&$db->value('SELECT count(*) FROM merchant')===$before+1;
    });
    $try('phones','A shared session expires when idle',function()use($db,$owner){
        $s=digest(sessionFor($db,$owner,true)['session']);$db->update('session',$s,['seen_at'=>now(-1201)],'id_hash');
        return !act($db,'access.list_places',[],['session'=>$s])['ok'];
    });
    $try('phones','An expired link cannot open a run',function()use($db,$runs,$riders){
        $value=makeLink($db,'rider',$runs[0],$riders[0],-1);
        return !act($db,'parcels.list_runs',[],['link'=>digest($value)])['ok'];
    });
    $try('phones','Public lookups are limited',function()use($db){
        $a=['numbers'=>array_fill(0,20,'TC-89999')];$options=['address'=>token()];
        $db->sql("UPDATE parcel SET hidden=1 WHERE code='TC-89999'");
        act($db,'parcels.track_number',$a,[],$options);
        return (act($db,'parcels.track_number',$a,[],$options)['code']??null)==='over_limit';
    });
    $try('phones','A typed parcel number hides personal information',fn()=>Rules\tracking_shows(['opened_by'=>'number'])['shows']===['place','area','day']);
    $try('phones','A second use of a page token from a different session is refused',function()use($db){
        try{verifyCsrf($db,csrf($db,'first'),'second');}catch(ActionError){return true;}return false;
    });
    $tool=['via'=>'browser_tool'];
    $try('assistants','An assistant cannot change the owner account',fn()=>!act($db,'pay.ask_new_account',['account'=>['name'=>'Example']],$ownerAuth,$tool)['ok']);
    $try('assistants','An assistant cannot grant itself access',fn()=>!act($db,'access.change_role',['role'=>'owner','version'=>1],$ownerAuth,$tool)['ok']);
    $try('assistants','Unknown keys cannot open orders',fn()=>!act($db,'parcels.list_orders',[],['bearer'=>digest(token())])['ok']);
    $try('assistants','An assistant stops at its daily limit',function()use($db,$owner){
        $hash=digest(token());$db->add('assistant',['id'=>uid(),'name'=>'Probe','acts_for'=>$owner,'key_hash'=>$hash,'key_ends'=>'none','can'=>'["parcels.list_orders"]','a_day'=>1,'until_at'=>now(120)]);
        $one=act($db,'parcels.list_orders',[],['bearer'=>$hash]);
        $two=act($db,'parcels.list_orders',[],['bearer'=>$hash]);
        return $one['ok']&&($two['code']??null)==='over_limit';
    });
    $try('assistants','A sensitive action waits for a person',fn()=>isset(can(personnel($db,$owner),catalog()['parcels.send_runs'],null,null,0,'mcp')['waiting']));
    $try('files','A private file can be written and read',function()use($db){$path=$db->data.'/files/probe';$v=token();writePrivate($path,$v);return file_get_contents($path)===$v;});
    $try('files','Photos can be re-encoded without location data',function(){$pic=imagecreatetruecolor(2,2);ob_start();imagejpeg($pic);$bytes=ob_get_clean();return getimagesizefromstring($bytes)['mime']==='image/jpeg'&&!str_contains($bytes,'Exif');},'Enable the PHP GD extension.');
    $try('files','File type detection reads the contents',fn()=>(new \finfo(FILEINFO_MIME_TYPE))->buffer("name,number\nExample,1\n")==='text/plain');
    $try('updates','Database schema is current',fn()=>(int)$db->value('PRAGMA user_version')===1);
    $try('updates','Every role permission has an action',function(){
        $needs=array_column(catalog(),'needs');
        foreach(contract('roles')['roles'] as $r)if(array_diff($r['can'],$needs))return false;
        return true;
    });
    $try('updates','Application files match their release hashes',function(){
        if(!is_file(ROOT.'/SHA256SUMS'))return false;
        foreach(file(ROOT.'/SHA256SUMS',FILE_IGNORE_NEW_LINES|FILE_SKIP_EMPTY_LINES) as $line){
            [$hash,$path]=explode('  ',$line,2);
            if(str_contains($path,'..')||!is_file(ROOT.'/'.$path)||!hash_equals($hash,hash_file('sha256',ROOT.'/'.$path)))return false;
        }
        return true;
    },'Use a complete release archive, or review local changes.');
    return $report->result();
}

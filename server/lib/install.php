<?php
declare(strict_types=1);
namespace Inhouse;

function requirements():array {
    return [
        'PHP 8.1 or later'=>PHP_VERSION_ID>=80100,
        '64 bit integers'=>PHP_INT_SIZE===8,
        'PDO SQLite'=>extension_loaded('pdo_sqlite'),
        'Sodium'=>extension_loaded('sodium'),
        'Real file type checks'=>extension_loaded('fileinfo'),
        'Secure random numbers'=>function_exists('random_bytes')
    ];
}
function setupChoices():array {
    $list=[];
    foreach(glob(ROOT.'/contracts/setups/*.json') as $file){
        $r=decode(file_get_contents($file));$list[$r['id']]=$r;
    }
    return $list;
}
function installationPlan(string $data):array {
    return ['data'=>$data,'requirements'=>requirements(),'setups'=>array_keys(setupChoices()),'installed'=>is_file($data.'/installed'),
        'steps'=>['Create private storage and encryption keys','Apply the database schema and roles','Create one owner, one workplace and a starter password','Open the system check before entering real data']];
}
function writePrivate(string $path,string $contents):void {
    $f=fopen($path,'xb');
    if(!$f)throw new \RuntimeException('Could not create the private file.');
    try{
        if(fwrite($f,$contents)!==strlen($contents))throw new \RuntimeException('Private file was not fully written.');
        fflush($f);
        chmod($path,0600);
    }finally{fclose($f);}
}
function install(string $data,array $config):array {
    if(in_array(false,requirements(),true))bad('Install the missing PHP extensions in the plan.');
    if(is_file($data.'/installed'))return ['installed'=>true,'changed'=>false];
    foreach(['company','owner','phone','currency','country','zone','place'] as $field){
        $value=$config[$field]??null;
        if(!is_string($value)||trim($value)===''||strlen($value)>160)bad("Enter $field.",$field);
        $config[$field]=trim($value);
    }
    if(!in_array($config['zone'],\DateTimeZone::listIdentifiers(),true))bad('Choose a time zone.','zone');
    if(!preg_match('/^[A-Z]{3}$/D',$config['currency']))bad('Use a three-letter currency code.');
    if(!preg_match('/^\+[1-9][0-9]{7,14}$/D',phone($config['phone'])))bad('Use the full phone number including country code.');
    if(!empty($config['url'])&&(!filter_var($config['url'],FILTER_VALIDATE_URL)||parse_url($config['url'],PHP_URL_SCHEME)!=='https'||strpbrk($config['url'],'?#')!==false))bad('Use the public HTTPS address of the installation.');
    $preset=empty($config['setup'])?[]:(setupChoices()[$config['setup']]??bad('Choose a listed setup.'));
    $tools=$preset['tools']??$config['tools']??['parcels','access'];
    if(!is_array($tools)||!$tools||array_diff($tools,['access','parcels','pay','visits','plan','checks']))bad('Choose the tools to install.');
    foreach(['','/files','/backups','/outgoing'] as $suffix)if(!is_dir($data.$suffix)&&!mkdir($data.$suffix,0700,true))throw new \RuntimeException('Private storage is not writable.');
    $lock=fopen($data.'/install.lock','cb');
    if(!$lock||!flock($lock,LOCK_EX))throw new \RuntimeException('Installation is already running.');
    try{
        if(is_file($data.'/installed'))return ['installed'=>true,'changed'=>false];
        if(!is_file($data.'/.htaccess'))writePrivate($data.'/.htaccess',"Require all denied\n");
        if(!is_file($data.'/secrets.php')){
            if(is_file($data.'/inhouse.sqlite'))bad('Restore the original encryption keys for this database.');
            $keys=['box'=>base64_encode(random_bytes(SODIUM_CRYPTO_SECRETBOX_KEYBYTES)),'salt'=>token(48),'sender'=>['kind'=>'show']];
            writePrivate($data.'/secrets.php',"<?php\nreturn ".var_export($keys,true).";\n");
        }
        $db=new Database($data,true);
        $db->migrate();
        if($db->value('SELECT count(*) FROM company')){
            writePrivate($data.'/installed',now());
            return ['installed'=>true,'changed'=>false];
        }
        $starter=token(18);
        $owner=uid();$place=uid();$company=uid();
        $db->atomic(function()use($db,$owner,$place,$company,$starter,$config,$tools,$preset){
            $db->add('company',['id'=>$company,'name'=>$config['company'],'country'=>$config['country'],'currency'=>$config['currency'],'time_zone'=>$config['zone'],
                'settings'=>encode(['tools'=>array_values(array_unique([...$tools,'access'])),'phone'=>phone($config['phone']),'city'=>$config['place']])]);
            $db->add('place',['id'=>$place,'company_id'=>$company,'kind'=>in_array('parcels',$tools,true)?'hub':(in_array('plan',$tools,true)?'depot':'office'),'name'=>$config['place']]);
            foreach(contract('roles')['roles'] as $role){
                if($role['id']==='rider'&&isset($preset['defaults']['cash_limit']))$role['limits']['cash_in_hand']=$preset['defaults']['cash_limit'];
                $row=['name'=>$role['name'],'can'=>encode($role['can']),'limits'=>encode($role['limits'])];
                $db->add('role',$row+['id'=>$role['id'],'scope'=>$role['where']]);
                $db->add('role_version',fields($row,['can','limits'])+['role_id'=>$role['id'],'version'=>1,'saved_at'=>now()]);
            }
            $db->add('person',['id'=>$owner,'company_id'=>$company,'name'=>$config['owner'],'phone'=>phone($config['phone']),'state'=>'active','joined_on'=>gmdate('Y-m-d'),'starter_hash'=>password_hash($starter,PASSWORD_DEFAULT)]);
            $db->add('grant_',['id'=>uid(),'person_id'=>$owner,'role_id'=>'owner','place_id'=>$place,'given_at'=>now()]);
            $db->add('rate_version',['version'=>1,'card'=>encode(contract('rules')),'plans'=>'{}','extras'=>'{}','rider'=>'{}','state'=>'live','from_on'=>gmdate('Y-m-d')]);
            $db->set('default_place',$place);
            $db->set('next_review',payDate($db,90));
            if($preset){
                $db->set('setup',$preset);
                $db->set('first_rules',$preset['defaults']);
                if($preset['steps']){
                    $kind=uid();
                    $db->add('visit_kind',['id'=>$kind,'name'=>$preset['labels']['Visit steps']??'Visit','what_for'=>$preset['terms'],'live_version'=>1]);
                    $db->add('visit_steps',['kind_id'=>$kind,'version'=>1,'steps'=>encode($preset['steps']),'state'=>'live','made_by'=>$owner,'from_on'=>payDate($db)]);
                }
                if(isset($preset['defaults']['keep_days'])){
                    $db->add('buy_rule',['id'=>uid(),'n'=>1,'name'=>$preset['rule'],'match'=>encode(['kind'=>$preset['defaults']['kind']]),
                        'keep_days'=>$preset['defaults']['keep_days'],'round'=>'case','changed_by'=>$owner]);
                }
            }
            $db->set('owner',$owner);
            if(!empty($config['url']))$db->set('public_url',rtrim($config['url'],'/'));
            $db->set('areas',contract('areas'));
            foreach(['made','picked_up','at_hub','on_the_way','failed','delivered','returning'] as $step){
                $db->add('message_rule',['step'=>$step,'is_on'=>0,'text'=>'Your parcel status changed.','channels'=>'["SMS"]','quiet_from'=>'21:00','quiet_to'=>'07:00']);
            }
            journal($db,['name'=>$config['owner'],'id'=>$owner],'system.install',['ok'=>true],['via'=>'system'],[],'Installed the workspace');
        });
        writePrivate($data.'/installed',now());
        return ['installed'=>true,'changed'=>true,'owner'=>$owner,'starter_password'=>$starter];
    }finally{flock($lock,LOCK_UN);fclose($lock);}
}
function company(Database $db):array {
    $row=$db->one('SELECT * FROM company LIMIT 1')??missing();
    $settings=decode($row['settings']);
    return fields($row,['id','name','currency','country'])+['zone'=>$row['time_zone'],'city'=>$settings['city']??'','tools'=>$settings['tools']??['access'],'default_place'=>$db->setting('default_place')];
}

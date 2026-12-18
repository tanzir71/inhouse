<?php
declare(strict_types=1);
namespace Inhouse;

function reply(mixed $body,int $status=200):never {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    echo encode($body);
    exit;
}
function sendAsset(string $file,string $kind,bool $cache=false):never {
    if(!is_file($file))missing();
    if($cache)header('Cache-Control: public, max-age=0, must-revalidate');
    header('Content-Type: '.$kind);
    header('Content-Length: '.filesize($file));
    readfile($file);
    exit;
}
function assets(string $path):never {
    $path=ltrim($path,'/');
    if($path==='')$path='index.html';
    $special=['contracts/actions.json','contracts/roles.json','contracts/rules.json','contracts/areas.json'];
    if(in_array($path,$special,true))sendAsset(ROOT.'/'.$path,'application/json',true);
    if($path==='mark.svg')sendAsset(ROOT.'/app/mark.svg','image/svg+xml',true);
    if(!preg_match('~^(?:[a-zA-Z0-9_-]+/)*[a-zA-Z0-9_.-]+$~D',$path)||str_starts_with($path,'demo/')||str_contains($path,'..'))missing();
    $kind=match(pathinfo($path,PATHINFO_EXTENSION)){
        'css'=>'text/css','js','mjs'=>'text/javascript','html'=>'text/html','json'=>'application/json',
        'woff2'=>'font/woff2','webmanifest'=>'application/manifest+json','svg'=>'image/svg+xml','png'=>'image/png','webp'=>'image/webp',default=>missing()
    };
    if($path==='track.js')header('Cross-Origin-Resource-Policy: cross-origin');
    $file=realpath(ROOT.'/app/'.$path);
    if(!$file||!str_starts_with($file,realpath(ROOT.'/app').DIRECTORY_SEPARATOR))missing();
    sendAsset($file,$kind,true);
}
function payload():array {
    if((int)($_SERVER['CONTENT_LENGTH']??0)>12582912)bad('The request is too large.');
    if(!str_starts_with(strtolower($_SERVER['CONTENT_TYPE']??''),'application/json'))bad('Send a JSON request.');
    $body=file_get_contents('php://input',false,null,0,12582913);
    if(strlen($body)>12582912)bad('The request is too large.');
    try{$data=decode($body);}catch(\JsonException $error){bad('Check the request format.');}
    if(!is_array($data))bad('Send named fields.');
    return $data;
}
function httpAuth():array {
    $header=$_SERVER['HTTP_AUTHORIZATION']??$_SERVER['REDIRECT_HTTP_AUTHORIZATION']??'';
    if($header!==''){
        if(!preg_match('/^Bearer ([A-Za-z0-9._-]{20,256})$/D',$header,$m))denied();
        return ['bearer'=>digest($m[1])];
    }
    if(!empty($_SERVER['HTTP_X_INHOUSE_LINK']))return ['link'=>digest($_SERVER['HTTP_X_INHOUSE_LINK'])];
    if(isset($_COOKIE['inhouse'])&&is_string($_COOKIE['inhouse']))return ['session'=>digest($_COOKIE['inhouse'])];
    return [];
}
function securityHeaders(string $tiles=''):void {
    $origin=preg_match('~^https://[a-zA-Z0-9.-]+/~',$tiles,$m)?' '.rtrim($m[0],'/'):'';
    header("Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' blob: data:$origin; frame-ancestors 'none'; form-action 'self'; base-uri 'none'; object-src 'none'");
    header('X-Content-Type-Options: nosniff');
    header('Referrer-Policy: no-referrer');
    header('Cross-Origin-Resource-Policy: same-origin');
    header('X-Frame-Options: DENY');
    header('Cache-Control: private, no-store');
}
function trial(string $path):never {
    if(in_array($path,['config.json','precache.js'],true)||preg_match('~^data/(?:photos/)?[a-zA-Z0-9_-]+\.(?:json|jpg|svg)$~D',$path)){
        $type=match(pathinfo($path,PATHINFO_EXTENSION)){'js'=>'text/javascript','jpg'=>'image/jpeg','svg'=>'image/svg+xml',default=>'application/json'};
        sendAsset(ROOT.'/examples/'.$path,$type,true);
    }
    assets($path);
}
function context(Database $db,array $auth):array {
    $user=null;
    if(isset($auth['session'])){
        try{
            $who=identity($db,$auth);
            $user=fields($who,['id','name','company','role','merchant','shop_name','language']);
            $user['allowed']=array_keys(assistantTools($who));
        }catch(ActionError $err){}
    }
    $firm=company($db);
    if($user)$firm['tiles']=$db->setting('map_tiles');
    $result=['ok'=>true,'firms'=>[$firm],'user'=>$user,'csrf'=>csrf($db,$auth['session']??'')];
    if(!empty($_GET['shop'])&&is_string($_GET['shop'])){
        $shop=$db->one('SELECT address,name,line,colour,languages FROM merchant_page WHERE address=?',[$_GET['shop']]);
        if($shop){$shop['languages']=decode($shop['languages']);$result['shop']=$shop;}
    }
    return $result;
}
function serve(Database $db,string $path,string $base,bool $secure):never {
    securityHeaders($db->setting('map_tiles')['url']??'');
    $method=$_SERVER['REQUEST_METHOD'];$address=$_SERVER['REMOTE_ADDR']??'';
    if($path==='mcp'&&$method!=='POST'){header('Allow: POST');reply(['code'=>'not_allowed'],405);}
    $auth=httpAuth();
    if($path==='mcp'){
        if(isset($_SERVER['HTTP_ORIGIN'])&&$_SERVER['HTTP_ORIGIN']!==($secure?'https':'http').'://'.$_SERVER['HTTP_HOST'])denied();
        mcp($db,$auth);
    }
    if(isset($auth['bearer'])&&!in_array($path,['api/can','api/act'],true))denied();
    if($method==='GET'||$method==='HEAD'){
        if(str_starts_with($path,'trial/'))trial(substr($path,6));
        if($path==='api/context')reply(context($db,$auth));
        if($path==='config.json')reply(['demo'=>false,'tools'=>company($db)['tools'],'labels'=>$db->setting('setup',[])['labels']??[],'passkeys'=>passkeyEnabled($db),'check_model'=>(bool)getenv('INHOUSE_CHECK_MODEL')]);
        if(preg_match('~^api/file/([0-9A-Z]{26})$~D',$path,$m)){
            $row=privateFile($db,identity($db,$auth),$m[1]);
            if($row['kind']==='text/csv')header('Content-Disposition: attachment; filename="records.csv"');
            sendAsset($row['path'],$row['kind']);
        }
        if(preg_match('~^([a-z][a-z0-9-]{2,29})(/agent\.json)?$~D',$path,$m)&&$db->value('SELECT 1 FROM merchant_page WHERE address=?',[$m[1]])){
            if(!empty($m[2])){
                $rights=contract('roles')['shop_keys']['may_have'];
                $actions=array_filter(catalog(),fn($a)=>in_array($a['needs'],$rights,true)&&$a['name']!=='parcels.make_links');
                reply(['actions'=>array_values($actions),'endpoint'=>'../api/act','authentication'=>'Bearer']);
            }
            header('Location: '.$base.'#/t?shop='.$m[1],true,302);
            exit;
        }
        assets($path);
    }
    if($method!=='POST')reply(['ok'=>false,'code'=>'not_allowed','say'=>'Use POST.'],405);
    if(!isset($auth['bearer'])){
        verifyCsrf($db,$_SERVER['HTTP_X_INHOUSE_CSRF']??'',$auth['session']??'');
        if(isset($_SERVER['HTTP_ORIGIN'])&&$_SERVER['HTTP_ORIGIN']!==($secure?'https':'http').'://'.$_SERVER['HTTP_HOST'])denied();
    }
    if($path==='api/upload'){
        reply(saveUpload($db,$auth,$_FILES['file']??[],(string)($_POST['purpose']??'')));
    }
    $body=payload();
    if($path==='api/can')reply(appDecision($db,$auth,$body));
    if(isset($auth['bearer'])&&$path!=='api/act')denied();
    if($path==='api/send'){
        $answer=loginBegin($db,(string)($body['phone']??''),$address);
        sendDue($db,3);
        reply($answer);
    }
    if($path==='api/sign-in'){
        $answer=loginFinish($db,$body,$address);
        if(isset($answer['session'])){
            sessionCookie($answer['session'],$base,$secure);
            unset($answer['session']);
        }
        reply($answer);
    }
    if($path==='api/sign-out'){
        if(isset($auth['session']))$db->update('session',$auth['session'],['revocation'=>now()],'id_hash');
        sessionCookie('',$base,$secure);
        reply(['ok'=>true]);
    }
    if(str_starts_with($path,'api/passkey/')){
        $answer=passkey($db,$auth,$body,substr($path,12));
        if(isset($answer['session'])){
            sessionCookie($answer['session'],$base,$secure);
            unset($answer['session']);
        }
        reply($answer);
    }
    if($path!=='api/act')missing();
    $name=$body['action']??'';
    $input=$body['input']??[];
    if(!is_string($name)||!preg_match('/^[a-z]+\.[a-z_]{1,80}$/D',$name)||!is_array($input))bad('Choose an action and its named inputs.');
    foreach(['confirm','dry_run'] as $key)if(isset($body[$key])&&!is_bool($body[$key]))bad("Use true or false for $key.");
    if(isset($body['why'])&&(!is_string($body['why'])||strlen($body['why'])>2000))bad('Use a short reason.');
    $options=fields($body,['once','dry_run','why','confirm','seen_version']);
    $options['via']=($body['via']??'')==='browser_tool'?'browser_tool':'page';
    $options['address']=$address;
    if(isset($auth['session']))$db->sql('UPDATE session SET seen_at=? WHERE id_hash=? AND ends_at>? AND revocation IS NULL AND (shared_device=0 OR seen_at>?)',[now(),$auth['session'],now(),now(-1200)]);
    if(isset($auth['bearer'])&&isAssistant(identity($db,$auth),'page'))denied('Use POST /mcp with an assistant key.');
    if($options['via']==='browser_tool'&&!isset($auth['session']))denied();
    $answer=act($db,$name,$input,$auth,$options);
    if($options['via']==='browser_tool')reply(assistantResult($db,$answer,[]));
    if(empty($options['dry_run'])&&$name==='parcels.send_track_code')sendDue($db,3);
    if(in_array($name,contract('roles')['links']['anyone'],true)||isset($auth['link']))unset($answer['log'],$answer['undo_until']);
    reply($answer);
}

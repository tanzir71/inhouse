<?php
declare(strict_types=1);
namespace Inhouse;

require_once dirname(__DIR__).'/lib/bootstrap.php';
securityHeaders();
try{
    $script=str_replace('\\','/',$_SERVER['SCRIPT_NAME']??'/index.php');
    $base=preg_replace('~(?:server/public/)?index\.php$~','',$script);
    if(!str_ends_with($base,'/'))$base='/';
    $uri=rawurldecode(explode('?',$_SERVER['REQUEST_URI']??'/',2)[0]);
    $path=ltrim(str_starts_with($uri,$base)?substr($uri,strlen($base)):$uri,'/');
    if($path==='index.php')$path='';
    $secure=!empty($_SERVER['HTTPS'])&&$_SERVER['HTTPS']!=='off';
    $local=in_array($_SERVER['REMOTE_ADDR']??'',['127.0.0.1','::1'],true)&&in_array(parse_url('http://'.($_SERVER['HTTP_HOST']??''),PHP_URL_HOST),['localhost','127.0.0.1','[::1]'],true);
    if(!$secure&&!$local)denied('Open this installation over HTTPS.');
    $data=SERVER.'/data';
    if(!is_file($data.'/installed')){
        if(!in_array($path,['','install'],true))missing();
        require __DIR__.'/../lib/setup-page.php';
        exit;
    }
    serve(new Database($data),$path,$base,$secure);
}catch(ActionError $e){
    reply($e->answer,$e->answer['code']==='not_found'?404:($e->answer['code']==='not_allowed'?403:400));
}catch(\Throwable $e){
    error_log('Workspace error in '.basename($e->getFile()).' line '.$e->getLine().' ('.get_class($e).')');
    reply(['ok'=>false,'code'=>'failed','say'=>'The server could not finish that request. Check the private server log.'],500);
}

<?php
declare(strict_types=1);
namespace Inhouse;

function externalAddress(string $url):array {
    $parts=parse_url($url);
    $host=strtolower($parts['host']??'');
    if(!is_array($parts)||($parts['scheme']??'')!=='https'||($parts['port']??443)!==443||isset($parts['user'])||isset($parts['pass'])
        ||isset($parts['fragment'])||preg_match('/[\\\\\x00-\x20]/',$url)||strlen($url)>2000||
        !filter_var($url,FILTER_VALIDATE_URL)||!filter_var($host,FILTER_VALIDATE_DOMAIN,FILTER_FLAG_HOSTNAME)||
        !preg_match('/\.[a-z]{2,63}$/D',$host)||preg_match('/\.(?:localhost|internal|local|lan|home|test|invalid)$/D',$host)){
        bad('Use an HTTPS address on a public site.');
    }
    $addresses=gethostbynamel($host);
    if(!$addresses)bad('This site could not be reached. Check the address.');
    foreach($addresses as $ip){
        if(!filter_var($ip,FILTER_VALIDATE_IP,FILTER_FLAG_IPV4|FILTER_FLAG_NO_PRIV_RANGE|FILTER_FLAG_NO_RES_RANGE)||
            preg_match('/^(?:0\.|100\.(?:6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\.|192\.0\.|198\.(?:18|19)\.|(?:22[4-9]|2[3-5]\d)\.)/',$ip))bad('Use a public address outside this network.');
    }
    return [$host,$addresses[0]];
}
function transfer(string $url,?string $body=null,array $headers=[],int $maxBytes=10485760):array {
    if(!extension_loaded('curl'))bad('The host needs the PHP cURL extension for external connections.');
    [$host,$address]=externalAddress($url);
    $handle=curl_init($url);$received='';
    $settings=[CURLOPT_CONNECTTIMEOUT=>3,CURLOPT_TIMEOUT=>10,CURLOPT_PROTOCOLS=>CURLPROTO_HTTPS,
        CURLOPT_IPRESOLVE=>CURL_IPRESOLVE_V4,CURLOPT_PROXY=>'',CURLOPT_FOLLOWLOCATION=>false,
        CURLOPT_SSL_VERIFYHOST=>2,CURLOPT_SSL_VERIFYPEER=>true,CURLOPT_RESOLVE=>["$host:443:$address"],
        CURLOPT_WRITEFUNCTION=>static function($ch,string $bytes)use(&$received,$maxBytes){
            if(strlen($received)+strlen($bytes)>$maxBytes)return 0;
            $received.=$bytes;
            return strlen($bytes);
        }];
    if($body!==null){
        $settings[CURLOPT_POST]=true;
        $settings[CURLOPT_POSTFIELDS]=$body;
        $headers[]='Content-Type: application/json';
    }
    $settings[CURLOPT_HTTPHEADER]=$headers;
    curl_setopt_array($handle,$settings);
    $success=curl_exec($handle);
    $status=(int)curl_getinfo($handle,CURLINFO_RESPONSE_CODE);
    $mime=curl_getinfo($handle,CURLINFO_CONTENT_TYPE);
    curl_close($handle);
    if(!$success||$status>=300&&$status<400)bad('The address did not respond directly. Check it and try again.');
    return ['status'=>$status,'body'=>$received,'mime'=>$mime];
}
function parcelNews(Context $c,array $parcel,string $event):void {
    $db=$c->db;
    $message=encode(['parcel'=>$parcel['code'],'state'=>$event,'at'=>now()]);
    foreach($db->all('SELECT * FROM shop_news WHERE merchant_id=? AND is_on=1',[$parcel['merchant_id']]) as $dest){
        if(!in_array($event,decode($dest['events']),true))continue;
        $db->add('shop_news_sent',['id'=>uid(),'shop_news_id'=>$dest['id'],'event'=>$event,'parcel_id'=>$parcel['id'],'body'=>$message,'next_at'=>now()]);
    }
}
function sendNews(Database $db,int $limit=30):int {
    $count=0;
    while($count<$limit){
        $job=$db->atomic(function()use($db){
            $job=$db->one('SELECT j.*,s.url,s.secret FROM shop_news_sent j JOIN shop_news s ON s.id=j.shop_news_id WHERE s.is_on=1 AND j.next_at<=? AND j.arrived_at IS NULL AND j.gave_up_at IS NULL ORDER BY j.next_at LIMIT 1',[now()]);
            if($job)$db->update('shop_news_sent',$job['id'],['next_at'=>now(90),'tries'=>$job['tries']+1]);
            return $job;
        });
        if(!$job)break;
        ++$count;
        $ok=false;
        try{
            $mac=hash_hmac('sha256',$job['body'],$db->open($job['secret']));
            $result=transfer($job['url'],$job['body'],['X-Inhouse-Signature: sha256='.$mac,'X-Inhouse-Event: '.$job['id']],65536);
            $ok=$result['status']>=200&&$result['status']<300;
        }catch(\Throwable $e){}
        $db->atomic(function()use($db,$job,$ok){
            $retry=[60,300,1800][$job['tries']]??7200;
            $expired=strtotime(decode($job['body'])['at'])+86400<time()+$retry;
            $db->update('shop_news_sent',$job['id'],$ok?['arrived_at'=>now(),'next_at'=>null]:($expired?['gave_up_at'=>now(),'next_at'=>null]:['next_at'=>now($retry)]));
            if($ok)$db->update('shop_news',$job['shop_news_id'],['last_ok_at'=>now(),'fails'=>0]);
            else $db->sql('UPDATE shop_news SET fails=fails+1 WHERE id=?',[$job['shop_news_id']]);
        });
    }
    return $count;
}

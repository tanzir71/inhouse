<?php
declare(strict_types=1);
namespace InhouseClient;

function can(string $person,string $action,array $options=[]):bool {
    try{
        $url=getenv('INHOUSE_URL');$key=getenv('INHOUSE_APP_KEY');
        $parts=parse_url($url?:'');
        if(!$key||preg_match('/[\r\n]/',$key)||($parts['scheme']??'')!=='https'||empty($parts['host'])||
           isset($parts['user'])||isset($parts['pass'])||isset($parts['query'])||isset($parts['fragment']))return false;
        $log_only=getenv('INHOUSE_LOG_ONLY')==='1';
        $body=compact('person','action','log_only')+array_intersect_key($options,array_flip(['record','place','amount']));
        $curl=curl_init(rtrim($url,'/').'/api/can');
        curl_setopt_array($curl,[CURLOPT_TIMEOUT=>3,CURLOPT_RETURNTRANSFER=>true,CURLOPT_FOLLOWLOCATION=>false,
            CURLOPT_SSL_VERIFYPEER=>true,CURLOPT_SSL_VERIFYHOST=>2,CURLOPT_PROTOCOLS=>CURLPROTO_HTTPS,
            CURLOPT_HTTPHEADER=>['Authorization: Bearer '.$key,'Content-Type: application/json'],
            CURLOPT_POST=>true,CURLOPT_POSTFIELDS=>json_encode($body,JSON_THROW_ON_ERROR)]);
        $raw=curl_exec($curl);
        if(!is_string($raw)||curl_getinfo($curl,CURLINFO_RESPONSE_CODE)!==200)return false;
        $r=json_decode($raw,true,16,JSON_THROW_ON_ERROR);
        return ($r['ok']??null)===true&&is_bool($r['allowed']??null)&&($r['allowed']||$log_only&&($r['log_only']??null)===true);
    }catch(\Throwable){return false;}
}

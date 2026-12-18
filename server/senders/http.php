<?php
declare(strict_types=1);
namespace Inhouse;
function sendHttp(array $config,array $to,string $text):bool {
    $headers=[];
    if(isset($config['token']))$headers[]='Authorization: Bearer '.$config['token'];
    $reply=transfer($config['url'],encode(['phone'=>$to['phone'],'text'=>$text]),$headers);
    return $reply['status']>=200&&$reply['status']<300;
}

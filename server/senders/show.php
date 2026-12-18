<?php
declare(strict_types=1);
namespace Inhouse;
function sendShow(Database $db,array $to,string $text):bool {
    $file=$db->data.'/outgoing/setup-messages.txt';
    return file_put_contents($file,now().' · '.substr($to['phone'],-3).' · '.$text."\n",FILE_APPEND|LOCK_EX)!==false;
}

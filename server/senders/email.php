<?php
declare(strict_types=1);
namespace Inhouse;
function sendEmail(array $to,string $text):bool {
    return filter_var($to['email']??'',FILTER_VALIDATE_EMAIL)&&mail($to['email'],'Your delivery workspace',$text);
}

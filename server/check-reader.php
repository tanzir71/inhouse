<?php
declare(strict_types=1);
namespace Inhouse;
if(PHP_SAPI!=='cli')exit;
require __DIR__.'/lib/db.php';
require __DIR__.'/lib/can.php';
require __DIR__.'/actions/query.php';
try{
    $job=decode(stream_get_contents(STDIN));
    echo encode(queryCheck($job['file'],$job['spec'],$job['from'],$job['to'],hrtime(true)+10000000000));
}catch(ActionError $e){echo encode(['error'=>$e->getMessage()]);}
catch(\Throwable $e){echo encode(['error'=>'The read-only connection or fields are unavailable. Check the database and PHP CLI.']);}

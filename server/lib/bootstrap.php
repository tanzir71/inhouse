<?php
declare(strict_types=1);

date_default_timezone_set('UTC');
ini_set('display_errors','0');
umask(0077);
require_once __DIR__.'/db.php';
require_once __DIR__.'/can.php';
require_once __DIR__.'/log.php';
require_once __DIR__.'/act.php';
foreach(['rules','senders','actions'] as $dir){
    foreach(glob(dirname(__DIR__).'/'.$dir.'/*.php') as $module)require_once $module;
}
foreach(['install','session','files','transfer','check','http','backup','passkeys','mcp'] as $module){
    $file=__DIR__.'/'.$module.'.php';
    if(is_file($file))require_once $file;
}

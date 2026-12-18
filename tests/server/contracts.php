<?php
declare(strict_types=1);
namespace Inhouse;
require dirname(__DIR__,2).'/server/lib/bootstrap.php';
$roles=contract('roles');
$results=[];
foreach(contract('examples')['cases'] as $name=>$cases)foreach($cases as $case)$results[$name][]=Rules\apply($name,$case['given']+($name==='statement_line'?contract('rules')['statement_example_details'][$case['given']['order']]??[]:[]),contract('rules'),$roles);
$rights=[];
foreach($roles['roles'] as $role){
    $who=['id'=>'a','company'=>'example','grants'=>[['role'=>$role['id'],'scope'=>$role['where'],'place'=>'here','can'=>$role['can'],'limits'=>$role['limits']]]];
    foreach(catalog() as $key=>$action)$rights[$role['id']][$key]=can($who,$action,null,'here')['ok'];
}
echo encode(compact('results','rights'));

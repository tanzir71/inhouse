<?php
declare(strict_types=1);
namespace Inhouse\Rules;

function distance(array $a,array $b):float {
    $rad=pi()/180;
    $x=($a['lat']??0)*$rad;$y=($b['lat']??0)*$rad;
    $h=sin(($y-$x)/2)**2+cos($x)*cos($y)*sin((($b['lng']??0)-($a['lng']??0))*$rad/2)**2;
    return 12742000*asin(sqrt(min(1,$h)));
}
function ordered(array $start,array $stops):array {
    usort($stops,fn($a,$b)=>strcmp($a['id'],$b['id']));
    $path=[$start];
    while($stops){
        $here=end($path);$next=0;
        for($i=1;$i<count($stops);++$i)if(distance($here,$stops[$i])<distance($here,$stops[$next]))$next=$i;
        $path[]=array_splice($stops,$next,1)[0];
    }
    $n=count($path);
    do{
        $changed=false;
        for($i=1;$i<$n-1;++$i)for($j=$i+1;$j<$n;++$j){
            $a=$path[$i-1];$b=$path[$i];$c=$path[$j];$d=$path[$j+1]??$start;
            if(distance($a,$c)+distance($b,$d)+0.01<distance($a,$b)+distance($c,$d)){
                array_splice($path,$i,$j-$i+1,array_reverse(array_slice($path,$i,$j-$i+1)));
                $changed=true;
            }
        }
    }while($changed);
    return array_slice($path,1);
}
function trip(array $hub,array $rows):array {
    $stops=ordered($hub,$rows);
    $metres=0;$cash=0;$last=$hub;
    foreach($stops as $stop){
        $metres+=distance($last,$stop);
        $cash+=$stop['paid_first']?0:$stop['cash'];
        $last=$stop;
    }
    $km=($metres+distance($last,$hub))*1.35/1000;
    $minutes=(int)ceil($km/18*60+6*count($stops));
    return compact('stops','km','cash','minutes');
}
function plan_runs(array $hub,array $parcels,array $riders,int $capacity,int $maxMinutes):array {
    $runs=[];$left=[];
    foreach($parcels as $p){
        $best=null;
        foreach($riders as $rider){
            $id=$rider['person_id'];
            $current=$runs[$id]['stops']??[];
            if(count($current)>=$capacity)continue;
            $next=trip($hub,[...$current,$p]);
            if($next['cash']+$rider['cash_held']>$rider['cash_limit']||$next['minutes']>$maxMinutes)continue;
            $weight=$current?3:2;
            foreach($current as $row){
                if($row['area']===$p['area']){$weight=0;break;}
                if(distance($row,$p)<1800)$weight=1;
            }
            $score=[$weight,$next['km']-($runs[$id]['km']??0)];
            if(!$best||$score<$best[0])$best=[$score,$id,$next];
        }
        if(!$best)$left[]=['id'=>$p['code'],'reason'=>'No rider has enough time, space or cash allowance.'];
        else $runs[$best[1]]=$best[2]+['rider'=>$best[1]];
    }
    return ['runs'=>array_values($runs),'left'=>$left];
}

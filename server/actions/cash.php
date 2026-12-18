<?php
declare(strict_types=1);
namespace Inhouse;
use Inhouse\Rules;

function amounts(Database $db,string $id):array {
    return $db->one("SELECT coalesce(sum(CASE WHEN a.result='delivered' AND a.paid_by='cash' THEN a.amount ELSE 0 END),0) AS cash_due,
        coalesce(sum(CASE WHEN a.result='delivered' AND a.paid_by IN ('card','mobile') THEN a.amount ELSE 0 END),0) AS mobile,
        coalesce(sum(CASE WHEN a.result='failed' AND p.paid_first=0 THEN p.cash ELSE 0 END),0) AS came_back
        FROM stop s INNER JOIN parcel p ON p.id=s.parcel_id LEFT JOIN try a ON a.stop_id=s.id WHERE s.run_id=?",[$id]);
}
function cash(Context $c):mixed {
    $db=$c->db;$i=$c->input;
    if($c->name==='parcels.list_cash'){
        [$scope,$args]=runScope($c);
        $filter='';
        if(isset($i['hub'])){$filter.=' AND r.hub_id=?';$args[]=$i['hub'];}
        if(isset($i['day'])){$filter.=' AND r.day=?';$args[]=$i['day'];}
        $gaps=$db->all("SELECT g.id,g.amount,g.why,p.name AS person,r.code AS run FROM cash_gap g JOIN run r ON r.id=g.run_id JOIN person p ON p.id=g.person_id WHERE ($scope) $filter AND g.settled_at IS NULL",$args);
        $bags=$db->all("SELECT b.id,b.hub_id AS hub,b.amount AS counted,b.state,r.code AS run,d.name AS rider,b.at AS time,p.name AS 'by',k.should_be AS cash_due,b.amount-k.should_be AS gap
            FROM cash_bag b JOIN run r ON r.id=b.run_id LEFT JOIN person d ON d.id=r.rider_id LEFT JOIN cash_count k ON k.run_id=r.id AND k.side='hub'
            LEFT JOIN person p ON k.by=p.id WHERE ($scope) $filter ORDER BY b.at DESC",$args);
        $runs=[];
        foreach($db->all("SELECT r.*,p.name AS rider_name,h.total AS hub_count FROM run r JOIN person p ON p.id=r.rider_id
            LEFT JOIN cash_count h ON h.run_id=r.id AND h.side='hub' WHERE ($scope) $filter AND r.state IN ('back','out','sent')",$args) as $r){
            $runs[]=runView($c,$r)+amounts($db,$r['id'])+['hub_count'=>$r['hub_count']];
        }
        if(isset($i['state']))$bags=array_values(array_filter($bags,fn($b)=>$b['state']===$i['state']));
        return compact('bags','gaps','runs');
    }
    if($c->name==='parcels.bank_cash'){
        $list=many($i['bags']);
        foreach($list as $id){
            $bag=$db->row('cash_bag',$id)??missing();
            $c->guard($bag);
            if($bag['state']==='in_bank')bad('This bag was already banked.');
            $c->update('cash_bag',$id,['state'=>'in_bank','slip'=>$i['slip']]);
        }
        return ['banked'=>count($list)];
    }
    $run=runRow($c,$i['run']);$id=$run['id'];
    if($run['state']!=='back')bad('Finish the run before counting cash.');
    $totals=amounts($db,$id);$due=$totals['cash_due'];
    $counts=array_column($db->all('SELECT * FROM cash_count WHERE run_id=?',[$id]),null,'side');
    $rider=$counts['rider']??null;$hub=$counts['hub']??null;
    if($c->name==='parcels.count_cash'){
        $side=isset($c->who['link'])||$c->who['id']===$run['rider_id']?'rider':'hub';
        if(isset($counts[$side]))bad('This count was already saved.');
        if($side==='hub'&&(!$rider||$rider['by']===$c->who['id']))bad('The rider must count first. Someone else counts at the hub.');
        if(array_diff(array_keys($i['notes']),[50,100,200,500,1000])||($i['coins']??0)<0)bad('Use the note values on the cash page.');
        $calc=Rules\cash_count($i+$totals);
        $c->add('cash_count',['run_id'=>$id,'side'=>$side,'notes'=>encode($i['notes']),'coins'=>$i['coins']??0,'total'=>$calc['counted'],'should_be'=>$due,'by'=>$c->who['id'],'at'=>now()]);
        if($side==='hub')$calc+=['balanced'=>$rider['total']===$due&&$calc['counted']===$due,'rider_gap'=>$rider['total']-$due,'hub_gap'=>$calc['counted']-$rider['total']];
        return $calc;
    }
    if(!$hub||!$rider)bad('Both counts must be saved before closing the run.');
    if(($rider['total']!==$due||$hub['total']!==$due)&&trim($i['why_short']??'')==='')bad('Give a reason for the difference.');
    $bag=$c->add('cash_bag',['run_id'=>$id,'code'=>'C-'.$db->serial('cash_bag',100),'hub_id'=>$run['hub_id'],'amount'=>$hub['total'],'state'=>'in_safe','at'=>now()]);
    foreach([[$rider['by'],$rider['total']-$due],[$hub['by'],$hub['total']-$rider['total']]] as [$person,$gap]){
        if($gap)$c->add('cash_gap',['run_id'=>$id,'amount'=>$gap,'person_id'=>$person,'why'=>$i['why_short']]);
    }
    foreach(runStops($c,$run) as $p){
        if($p['status']==='failed')moveParcel($c,$p,'at_hub','hub',$run['hub_id'],[],'Returned by rider');
    }
    $db->sql("UPDATE link SET revoked_at=? WHERE about_id=? AND kind='rider'",[now(),$id]);
    $c->update('run',$id,['state'=>'closed','closed_at'=>now()]);
    return ['id'=>$bag['id'],'counted'=>$bag['amount'],'gap'=>$bag['amount']-$due];
}

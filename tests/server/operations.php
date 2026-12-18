<?php
declare(strict_types=1);
namespace Inhouse;

function operations(Database $db,array $owner,array $ops,array $rider,string $hub,array $link):void {
    $yes=['confirm'=>true];
    $run=fn(string $name,array $input,array $auth=[],array $options=[])=>passed(act($db,$name,$input,$auth?:$owner,$options+$yes),$name);
    $today=payDate($db);
    $vendor=$run('plan.change_supplier',['name'=>'Sample supplier','days'=>2,'smallest_order'=>0]);
    $product=$run('plan.save_item',['name'=>'Tea','kind'=>'Food','code'=>'T-1','supplier'=>$vendor['id'],'cost'=>1000,'price'=>300,'per_case'=>10,'per_pallet'=>12]);
    $item=$product['id'];
    $run('plan.set_stock',['place'=>$hub,'lines'=>[compact('item')+['cases'=>1]]]);
    $history=[];
    for($n=1;$n<=10;$n++)$history[]=compact('item')+['week'=>payDate($db,-7*$n),'cases'=>14,'days_out'=>0];
    $run('plan.set_sales',['place'=>$hub,'lines'=>$history]);
    $buy=$run('plan.draft_orders',['items'=>[$item],'budget'=>10000000,'keep_days'=>14])['orders'][0];
    $order=$buy['id'];$row=$buy['lines'][0];
    $run('plan.send_orders',['orders'=>[$order],'by'=>'file']);
    $count=$row['cases']-1;
    $run('plan.receive',['order'=>$order,'lines'=>[['id'=>$row['id'],'received'=>$count,'damaged'=>1]]]);
    $run('plan.take_in',compact('order'));
    verify((int)$db->value('SELECT cases FROM stock WHERE item_id=? AND place_id=?',[$item,$hub])===$count,'Received only usable cases');
    verify(!act($db,'plan.take_in',compact('order'),$owner,$yes)['ok'],'No duplicate stock');

    $worker=member($db,'field_person','Field worker','+254712555400');
    $coords=['lat'=>-1.288,'lng'=>36.78,'accuracy_m'=>8];
    $shop=$run('visits.add_shop',['name'=>'Local shop','address'=>'Example street','area'=>'West','place'=>$coords,'kind'=>'retail'])['id'];
    $steps=$run('visits.draft_steps',['name'=>'Availability','steps'=>[['id'=>'stock','type'=>'number','label'=>'Cases on shelf','must'=>true]]]);
    $kind=$steps['kind'];$version=$steps['number'];
    $run('visits.publish',compact('kind','version')+['from'=>$today]);
    $route=$run('visits.change_route',['route'=>'new','area'=>'West','name'=>'West route','person'=>$worker['internal_person'],'shops'=>[$shop]])['id'];
    $sent=$run('visits.send_route',compact('route'));
    $visit=['link'=>digest($sent['link'])];$started=now(-240);
    $run('visits.check_in',compact('shop')+['at'=>$started,'open'=>'open','place'=>$coords],$visit);
    $save=compact('shop','kind','version','started')+['ended'=>now(),'answers'=>['stock'=>10],'photos'=>[]];
    $key=['once'=>uid()];
    $run('visits.save_visit',$save,$visit,$key);
    $run('visits.save_visit',$save,$visit,$key);
    verify((int)$db->value("SELECT count(*) FROM visit WHERE shop_id=? AND state='done'",[$shop])===1,'Visit saved once');

    $approver=member($db,'accounts_lead','Accounts lead','+254712555401');
    $person=$rider['internal_person'];
    $db->sql("UPDATE run SET state='closed' WHERE rider_id=?",[$person]);
    verify(!act($db,'parcels.list_runs',[],$link)['ok'],'Closed run expires the link');
    $db->add('pay_account',['id'=>uid(),'owner_kind'=>'person','owner_id'=>$person,'kind'=>'bank','name'=>'Example rider','ends'=>'2345',
        'number_secret'=>$db->seal('000012345'),'typed_by'=>$owner['internal_person'],'accepted_by'=>$approver['internal_person'],'state'=>'in_use']);
    $payment=$run('pay.make_run',['kind'=>'riders','from'=>payDate($db,-1),'to'=>$today],$ops);
    $approval=['run'=>$payment['id']];
    verify(!act($db,'pay.approve_run',$approval,$approver,$yes)['ok'],'Review window protected');
    $db->update('pay_run',$payment['id'],['review_until'=>now(-60)]);
    verify(!act($db,'pay.approve_run',$approval,$ops,$yes)['ok'],'Maker refused');
    $run('pay.approve_run',$approval,$approver);
    $file=$run('pay.payout_file',$approval+['format'=>'bank_csv'],$approver);
    verify(str_contains(encode($file),'000012345'),'Payout preserves account');
    $run('access.remove_person',['person'=>$worker['internal_person'],'last_day'=>$today,'work_goes_to'=>$owner['internal_person']]);
    verify(!act($db,'visits.list_routes',[],$visit)['ok'],'Leaving ends phone access');
}

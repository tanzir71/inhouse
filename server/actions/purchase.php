<?php
declare(strict_types=1);
namespace Inhouse;

function orderView(Database $db,array $o):array {
    $lines=$db->all('SELECT l.id,l.cases,l.suggested,l.cost,l.received,l.damaged,l.best_before,l.why,l.notes,l.version,i.code AS item,i.name,i.per_case
        FROM buy_line l JOIN item i ON i.id=l.item_id WHERE l.buy_order_id=? ORDER BY l.rowid',[$o['id']]);
    $supplier=$db->row('supplier',$o['supplier_id'])??missing();
    return fields($o,['version','state','total','batch','budget','made_by','second_by','channel'])+[
        'id'=>$o['code'],'day'=>substr($o['made_at'],0,10),'supplier'=>$supplier['id'],'supplier_name'=>$supplier['name'],'due'=>$o['due_on'],'lines'=>$lines];
}
function buyRecord(Database $db,string $id):array {
    return $db->one('SELECT * FROM buy_order WHERE id=? OR code=?',[$id,$id])??missing();
}
function purchaseOrders(Context $c):array {
    $db=$c->db;$i=$c->input;
    if($c->name==='plan.list_orders'){
        [$where,$args]=$c->scope('place_id');
        $rows=$db->all("SELECT * FROM buy_order WHERE ($where) AND (? IS NULL OR state=?) AND (? IS NULL OR supplier_id=?) ORDER BY rowid DESC",
            [...$args,$i['state']??null,$i['state']??null,$i['supplier']??null,$i['supplier']??null]);
        return array_map(fn($r)=>orderView($db,$r),$rows);
    }
    if($c->name==='plan.change_line'){
        $line=$db->row('buy_line',$i['line'])??missing();
        $o=buyRecord($db,$line['buy_order_id']);$c->guard($o);$c->version($o);
        if(!in_array($o['state'],['draft','not_sent'],true))bad('Choose an unsent order.');
        if($i['cases']!==$line['suggested']&&!trim($i['why']??''))bad('Say why this line changed.');
        $total=$o['total']+($i['cases']-$line['cases'])*$line['cost'];
        $other=$db->value("SELECT coalesce(sum(total),0) FROM buy_order WHERE batch=? AND id<>? AND state<>'cancelled'",[$o['batch'],$o['id']]);
        if(!is_int($total)||$total+$other>$o['budget'])bad('The revised order exceeds the budget.');
        $c->update('buy_line',$line['id'],['cases'=>$i['cases'],'why'=>$i['why']??null]);
        return orderView($db,$c->update('buy_order',$o['id'],['total'=>$total,'state'=>'draft','second_by'=>null]));
    }
    if($c->name==='plan.send_orders'){
        $ids=many($i['orders']);
        $orders=array_map(fn($id)=>buyRecord($db,$id),$ids);
        $max=max(array_column($orders,'total'));
        $thresholds=$db->setting('two_people_over',[])+contract('roles')['two_people_over'];
        if(count($orders)>1&&$max>$thresholds[$c->name])bad('Send each large order separately so each approval covers one amount.');
        $saved=[];
        foreach($orders as $o){
            $c->guard($o,$o['total']);$c->version($o);
            if(!in_array($o['state'],['draft','not_sent'],true))bad('This order was already submitted.');
            if($c->approver&&$c->approver['id']===$o['made_by'])denied('Someone else must approve the order.');
            $vendor=$db->row('supplier',$o['supplier_id'])??missing();
            if(!$o['total']||$o['total']<$vendor['smallest_order'])bad('The order is below the supplier minimum.');
            $by=$i['by'];$state='sent';
            if($by!=='file'){
                $sender=$db->secret['sender']['kind'];
                $possible=$by==='email'?($vendor['email']&&in_array($sender,['email','http'],true)):($vendor['phone']&&$sender==='http');
                $state=$possible?'asked':'not_sent';
                if($possible){
                    $message='Purchase order '.$o['code'].' from '.company($db)['name']."\nPlease deliver by ".$o['due_on'].".\n";
                    foreach(orderView($db,$o)['lines'] as $l)$message.=$l['item'].' · '.$l['name'].' · '.$l['cases']." cases\n";
                    $message.='Total '.company($db)['currency'].' '.number_format($o['total']/100,2,'.',',');
                    queueNotice($db,$by==='whatsapp'?$vendor['phone']:'',$message,'purchase_'.$by,$by==='email'?$vendor['email']:null,null,null,$o['id']);
                }
            }
            $saved[]=orderView($db,$c->update('buy_order',$o['id'],['state'=>$state,'second_by'=>$c->approver['id']??null,'channel'=>$by,
                'sent_at'=>$state==='sent'?now():null,'sent_by'=>$c->who['id']]));
        }
        return $saved;
    }
    $o=buyRecord($db,$i['order']);$c->guard($o);$c->version($o);
    if(!in_array($o['state'],['sent','confirmed','part_received'],true))bad('Receive an order already sent, once only.');
    if($c->name==='plan.receive'){
        if(!$i['lines']||count($i['lines'])>500)bad('Count up to 500 lines at a time.');
        $seen=[];
        foreach($i['lines'] as $l){
            $r=$db->row('buy_line',$l['id']??'')??missing();
            if($r['buy_order_id']!==$o['id']||isset($seen[$r['id']]))missing();
            $seen[$r['id']]=true;
            if(!is_int($l['received']??null)||$l['received']<0||!is_int($l['damaged']??0)||($l['damaged']??0)<0||($l['damaged']??0)>$l['received'])bad('Check counted and damaged cases.');
            if(!empty($l['best_before']))validate(['type'=>'string','format'=>'date'],$l['best_before'],'best_before');
            $c->update('buy_line',$r['id'],fields($l,['received','damaged','best_before','notes']));
        }
        return orderView($db,$c->update('buy_order',$o['id'],['state'=>'part_received']));
    }
    if($o['state']!=='part_received')bad('Save the counted cases first.');
    $amount=0;
    foreach($db->all('SELECT * FROM buy_line WHERE buy_order_id=?',[$o['id']]) as $line){
        if($line['received']===null)bad('Enter each counted amount first.');
        if(in_array($line['id'],$i['send_back']??[],true))continue;
        $qty=$line['received']-($line['damaged']??0);
        if($qty)inventoryChange($c,$o['place_id'],$line['item_id'],$qty,0,'bought',$o['id']);
        $amount+=$line['cost']*$qty;
    }
    if($amount)postMoney($c,$amount,'Suppliers owed','Stock','Received '.$o['code'],$o['id']);
    return orderView($db,$c->update('buy_order',$o['id'],['state'=>'received','receipt'=>payDate($db)]));
}

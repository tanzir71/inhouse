<?php
declare(strict_types=1);
namespace Inhouse;

function retailLines(Database $db,string $id):array {
    return $db->all('SELECT l.id,l.item_id AS item,i.name,coalesce(l.took,l.suggested) AS qty,l.price,l.why AS reason,l.usual,l.suggested FROM shop_order_line l JOIN item i ON i.id=l.item_id WHERE l.shop_order_id=? ORDER BY l.id',[$id]);
}
function retailView(Database $db,array $o,array $s):array {
    return fields($o,['id','code','day','state','total','channel','version'])+fields($s,['name','area','owes'])+[
        'shop'=>$o['shop_id'],'suggested'=>$o['suggested_total'],'lines'=>retailLines($db,$o['id']),
        'parcel'=>$o['parcel_id']?$db->row('parcel',$o['parcel_id'])['code']:null];
}
function earlierOrders(Context $c):array {
    $i=$c->input;$db=$c->db;
    $shop=$db->one('SELECT * FROM shop WHERE (code=? OR id=?) AND closed_at IS NULL',[$i['shop'],$i['shop']])??missing();
    $c->guard(null,$i['limit'],$shop['place_id']);
    if($i['limit']<0||!$i['lines']||count($i['lines'])>500)bad('Enter a credit limit and up to 500 lines.');
    $orders=[];
    foreach($i['lines'] as $row){
        $date=validate(['type'=>'string','format'=>'date'],$row['day']??null,'day');
        $p=product($db,$row['item']??'');$qty=$row['qty']??null;
        if($date>payDate($db)||!is_int($qty)||$qty<0||$qty>10000||!$p['price'])bad('Check the dates, prices and quantities.');
        if(isset($orders[$date][$p['id']]))bad('Use one line per item per day.');
        $orders[$date][$p['id']]=['item_id'=>$p['id'],'suggested'=>$qty,'took'=>$qty,'price'=>$p['price'],'why'=>'Earlier purchase'];
    }
    foreach($orders as $day=>$lines){
        if($db->value('SELECT 1 FROM shop_order WHERE shop_id=? AND day=?',[$shop['id'],$day]))bad('There is already an order on '.$day.'.');
        $total=array_sum(array_map(fn($l)=>$l['price']*$l['took'],$lines));
        $o=$c->add('shop_order',['shop_id'=>$shop['id'],'code'=>'H-'.$db->serial('history',1000),'day'=>$day,'state'=>'delivered','channel'=>'History','total'=>$total,'suggested_total'=>$total]);
        foreach($lines as $line)$c->add('shop_order_line',$line+['shop_order_id'=>$o['id']]);
    }
    $c->update('shop',$shop['id'],['credit_limit'=>$i['limit']]);
    return ['count'=>count($orders)];
}
function retailSuggestions(Context $c):array {
    $db=$c->db;$i=$c->input;[$scope,$args]=$c->scope('s.place_id');
    $shops=$db->all("SELECT s.* FROM shop s WHERE ($scope) AND closed_at IS NULL AND (? IS NULL OR area=?)
        AND NOT EXISTS(SELECT 1 FROM shop_order o WHERE o.day=? AND o.shop_id=s.id)
        AND credit_limit>owes ORDER BY s.id",[...$args,$i['area']??null,$i['area']??null,$i['day']]);
    $wanted=[];$byShop=[];
    foreach($shops as $s){
        $history=$db->all("SELECT id,state FROM shop_order WHERE shop_id=? AND day<? AND state IN ('accepted','changed','confirmed','on_the_way','delivered','said_no') ORDER BY day DESC,id DESC LIMIT 8",[$s['id'],$i['day']]);
        if(!$history)continue;
        $byShop[$s['id']]=$s;$n=count($history);$total=[];$refused=[];
        foreach($history as $o)foreach(retailLines($db,$o['id']) as $l){
            $id=$l['item'];
            if(!$l['qty']||$o['state']==='said_no')$refused[$id]=1+($refused[$id]??0);
            else $total[$id]=$l['qty']+($total[$id]??0);
        }
        $credit=$s['credit_limit']-$s['owes'];
        foreach($total as $id=>$amount){
            $p=$db->row('item',$id);
            if(!$p||$p['off_at']||!$p['price']||($refused[$id]??0)>=2)continue;
            $usual=$amount/$n;
            $q=(int)min(round($usual),floor(1.3*$usual),intdiv($credit,$p['price']));
            if(!$q)continue;
            $credit-=$q*$p['price'];
            $wanted[$s['place_id']][$id][$s['id']]=['item'=>$id,'name'=>$p['name'],'usual'=>$usual,'price'=>$p['price'],'need'=>$q,'qty'=>0,'reason'=>"$amount in the last $n orders"];
        }
    }
    $allocated=[];
    foreach($wanted as $place=>$items)foreach($items as $item=>$requests){
        $available=(int)$db->value('SELECT s.cases*i.per_case+s.loose FROM stock s JOIN item i ON i.id=s.item_id WHERE place_id=? AND item_id=?',[$place,$item]);
        $open=array_keys($requests);
        while($open&&$available>0){
            $weight=array_sum(array_map(fn($k)=>$requests[$k]['usual'],$open));$left=$available;$remainders=[];
            foreach($open as $k){
                $exact=$left*$requests[$k]['usual']/$weight;
                $take=min((int)floor($exact),$requests[$k]['need']-$requests[$k]['qty']);
                $available-=$take;$requests[$k]['qty']+=$take;
                if($requests[$k]['qty']<$requests[$k]['need'])$remainders[$k]=$exact-floor($exact);
            }
            arsort($remainders);$open=[];
            foreach($remainders as $k=>$_){
                if(!$available)break;
                $requests[$k]['qty']++;$available--;
                if($requests[$k]['qty']<$requests[$k]['need'])$open[]=$k;
            }
        }
        foreach($requests as $key=>$l)if($l['qty'])$allocated[$key][]=$l;
    }
    $out=[];
    foreach($allocated as $id=>$lines){
        $total=array_sum(array_map(fn($l)=>$l['qty']*$l['price'],$lines));
        $order=['shop_id'=>$id,'day'=>$i['day'],'suggested_total'=>$total,'total'=>$total,'state'=>'draft'];
        if($i['dry_run']??true){$out[]=$order+['name'=>$byShop[$id]['name'],'lines'=>$lines];continue;}
        $o=$c->add('shop_order',$order+['code'=>'SO-'.$db->serial('shop_order',1000)]);
        foreach($lines as $l)$c->add('shop_order_line',['shop_order_id'=>$o['id'],'item_id'=>$l['item'],'suggested'=>$l['qty'],'price'=>$l['price'],'why'=>$l['reason'],'usual'=>$l['usual']]);
        $out[]=retailView($db,$o,$byShop[$id]);
    }
    return $out;
}
function retailReply(Context $c):array {
    $db=$c->db;$i=$c->input;$link=$c->who['link']??missing();
    if($link['kind']!=='shop')missing();
    $o=$db->row('shop_order',$link['about_id'])??missing();
    $c->guard($o);
    $s=$db->row('shop',$o['shop_id'])??missing();
    if($s['closed_at'])missing();
    $view=retailView($db,$o,$s);
    if($c->name==='plan.open_shop_order'){
        $view['lines']=array_map(fn($l)=>fields($l,['item','name','price','qty']),$view['lines']);
        return fields($view,['day','name','owes','total','lines','state','parcel']);
    }
    if(!in_array($o['state'],['sent','no_answer'],true))bad('This order already has an answer.');
    $state='said_no';$total=0;
    if($i['yes']){
        $state='accepted';$left=array_column($view['lines'],null,'item');
        foreach($i['lines'] as $line){
            $l=$left[$line['item']??'']??missing();unset($left[$l['item']]);
            $qty=$line['qty']??null;
            if(!is_int($qty)||$qty<0||$qty>10000)bad('Enter a whole quantity up to 10,000.');
            $total+=$qty*$l['price'];
            if($qty!==$l['suggested'])$state='changed';
            $c->update('shop_order_line',$l['id'],['took'=>$qty]);
        }
        if($left||!$total)bad('Enter each quantity or decline the order.');
        if($total+$s['owes']>$s['credit_limit'])bad('This is over your credit limit. Reduce the quantities.');
    }
    $c->update('shop_order',$o['id'],['total'=>$total,'state'=>$state,'answered_by'=>'Shop link']);
    return compact('state','total');
}
function shopDelivery(Context $c,array $s,array $o):string {
    $db=$c->db;
    if(!in_array($o['state'],['accepted','changed'],true)||$o['parcel_id'])bad('Choose an order the shop agreed to.');
    if($s['owes']+$o['total']>$s['credit_limit'])bad($s['name'].' would go over its credit limit.');
    if(!$s['phone'])bad('Add a delivery number for '.$s['name'].'.');
    $merchant=$db->setting('distribution_merchant');
    if(!$merchant){
        $merchant=$c->add('merchant',['name'=>company($db)['name'],'joined_on'=>payDate($db)])['id'];
        $db->set('distribution_merchant',$merchant);
    }
    $items=[];$contents=[];
    foreach(retailLines($db,$o['id']) as $l)if($l['qty']){
        inventoryChange($c,$s['place_id'],$l['item'],0,-$l['qty'],'sold',$o['id']);
        $items[]=[$l['name'],$l['qty']];$contents[]=$l['qty'].' × '.$l['name'];
    }
    $code='TC-'.str_pad((string)$db->serial('parcel',10000),5,'0',STR_PAD_LEFT);
    $p=$c->add('parcel',['code'=>$code,'merchant_id'=>$merchant,'their_number'=>$o['code'],'recipient'=>$s['owner']?:$s['name'],'hub_id'=>$s['place_id'],
        'items'=>encode($items),'contents'=>implode(', ',$contents),'cash'=>$o['total'],'said_g'=>1000,'zone'=>'same_area','made_at'=>now(),
        'held_by_id'=>$merchant,'want_day'=>$o['day']]+fields($s,['phone','address','area','lat','lng']));
    $c->add('custody',['parcel_id'=>$p['id'],'at'=>now(),'kind'=>'new','to_kind'=>'merchant','to_id'=>$merchant,'by'=>$c->who['id']]);
    $c->update('shop_order',$o['id'],['state'=>'confirmed','parcel_id'=>$p['id']]);
    $c->update('shop',$s['id'],['owes'=>$s['owes']+$o['total']]);
    postMoney($c,$o['total'],'Shop sales',$s['name'],'Order '.$o['code'],$o['id']);
    return $code;
}
function retail(Context $c):array {
    $db=$c->db;$i=$c->input;
    if($c->name==='plan.import_shop_orders')return earlierOrders($c);
    if($c->name==='plan.suggest_shops')return retailSuggestions($c);
    if(in_array($c->name,['plan.open_shop_order','plan.answer_order'],true))return retailReply($c);
    if($c->name==='plan.list_shop_orders'){
        [$scope,$args]=$c->scope('s.place_id');$out=[];
        foreach($db->all("SELECT o.* FROM shop_order o JOIN shop s ON o.shop_id=s.id WHERE ($scope) AND s.closed_at IS NULL
            AND (? IS NULL OR o.day=?) AND (? IS NULL OR o.state=?) AND (? IS NULL OR s.area=?) ORDER BY o.day DESC,o.code",
            [...$args,$i['day']??null,$i['day']??null,$i['state']??null,$i['state']??null,$i['area']??null,$i['area']??null]) as $o)
            $out[]=retailView($db,$o,$db->row('shop',$o['shop_id']));
        return $out;
    }
    $ids=$i['orders']??$i['suggestions'];$result=[];$amount=0;
    if(!$ids||count($ids)>500||count(array_unique($ids))!==count($ids))bad('Choose up to 500 different orders.');
    foreach($ids as $id){
        $o=$db->row('shop_order',$id)??missing();$s=fieldShop($c,$o['shop_id']);$amount+=$o['total'];
        $c->guard(null,$amount,$s['place_id']);
        if($c->name==='plan.accept_orders'){$result[]=shopDelivery($c,$s,$o);continue;}
        if(!in_array($o['state'],['draft','no_answer'],true))bad('Choose new suggestions.');
        $db->sql("UPDATE link SET revoked_at=? WHERE kind='shop' AND about_id=?", [now(),$id]);
        $link=makeLink($db,'shop',$id,null,7*86400);
        $c->update('shop_order',$id,['state'=>'sent','channel'=>'Link']);
        if(($url=$db->setting('public_url'))&&$s['phone'])queueNotice($db,$s['phone'],'Review your order for '.$o['day'].'. '.rtrim($url,'/').'/#/o/'.$link,'shop');
        $result[]=['name'=>$s['name'],'link'=>$link];
    }
    return isset($i['orders'])?['parcels'=>$result]:$result;
}

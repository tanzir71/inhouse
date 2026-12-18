<?php
declare(strict_types=1);
namespace Inhouse;
use Inhouse\Rules;

function plan(Context $c):array {
    return match($c->name){
        'plan.list_suppliers','plan.change_supplier','plan.save_item','plan.set_sales','plan.set_stock'=>planCatalog($c),
        'plan.demand','plan.set_demand','plan.add_event','plan.rules','plan.change_rule'=>planSettings($c),
        'plan.explain','plan.runs_out','plan.draft_orders'=>replenish($c),
        'plan.list_orders','plan.send_orders','plan.change_line','plan.receive','plan.take_in'=>purchaseOrders($c),
        'plan.stock','plan.move_stock'=>inventory($c),
        'plan.list_counts','plan.start_count','plan.open_count','plan.save_count','plan.settle_count','plan.write_off'=>counts($c),
        'plan.import_shop_orders','plan.list_shop_orders','plan.suggest_shops','plan.send_suggestions','plan.open_shop_order','plan.answer_order','plan.accept_orders'=>retail($c),
        default=>denied()
    };
}
function product(Database $db,string $id):array {
    return $db->one('SELECT * FROM item WHERE (id=? OR code=?) AND off_at IS NULL',[$id,$id])??missing();
}
function inventoryChange(Context $c,string $place,string $item,int $cases,int $loose,string $kind,?string $source):array {
    $db=$c->db;$unit=product($db,$item)['per_case'];
    $r=$db->one('SELECT * FROM stock WHERE item_id=? AND place_id=?',[$item,$place]);
    $next=(($r['cases']??0)+$cases)*$unit+($r['loose']??0)+$loose;
    if(!is_int($next)||$next<0||$next>9007199254740991)bad('The stock here cannot cover this change.');
    $new=intdiv($next,$unit);$pieces=$next%$unit;
    $db->sql('INSERT INTO stock(item_id,place_id,cases,loose) VALUES(?,?,?,?) ON CONFLICT(item_id,place_id) DO UPDATE SET cases=excluded.cases,loose=excluded.loose',[$item,$place,$new,$pieces]);
    $out=$cases*$unit+$loose<0;
    $c->add('stock_move',['item_id'=>$item,'from_place'=>$out?$place:null,'to_place'=>$out?null:$place,'cases'=>abs($cases),'loose'=>abs($loose),
        'kind'=>$kind,'by'=>$c->who['id'],'at'=>now(),'about_id'=>$source]);
    return ['item'=>$item,'place'=>$place,'cases'=>$new,'loose'=>$pieces];
}
function planCatalog(Context $c):array {
    $db=$c->db;$i=$c->input;
    if($c->name==='plan.list_suppliers'){
        $rows=$db->all("SELECT s.*,(SELECT count(*) FROM item WHERE supplier_id=s.id) AS items,
            (SELECT coalesce(sum(total),0) FROM buy_order WHERE supplier_id=s.id AND state IN ('sent','confirmed','part_received')) AS coming,
            (SELECT count(*) FROM buy_order WHERE supplier_id=s.id AND due_on<? AND state IN ('sent','confirmed','part_received')) AS late
            FROM supplier s WHERE s.off_at IS NULL AND s.name LIKE ? ORDER BY s.name",[payDate($db),'%'.($i['text']??'').'%']);
        return array_values(array_filter($rows,fn($s)=>empty($i['late'])||$s['late']>0));
    }
    if($c->name==='plan.change_supplier'){
        if(!trim($i['name'])||($i['days']??0)<0)bad('Check the supplier name and lead time.');
        $v=fields($i,['name','phone','email','days','smallest_order']);
        if(!isset($i['supplier']))return $c->add('supplier',$v);
        $s=$db->row('supplier',$i['supplier'])??missing();$c->version($s);
        return $c->update('supplier',$s['id'],$v);
    }
    if($c->name==='plan.save_item'){
        if(empty(trim($i['name']))||!trim($i['code'])||$i['price']<1||$i['cost']<1||$i['per_case']<1||($i['per_pallet']??1)<1||$db->row('item',$i['code'],'code'))bad('Use a new item code and positive prices and sizes.');
        $db->row('supplier',$i['supplier'])??missing();
        return $c->add('item',['supplier_id'=>$i['supplier']]+fields($i,['name','code','kind','price','cost','per_case','per_pallet']));
    }
    $place=hub($c,$i['place'])['id'];
    if(!$i['lines']||count($i['lines'])>500)bad('Include one to 500 lines.');
    foreach($i['lines'] as $l){
        $item=product($db,$l['item']??'')['id'];
        if(!is_int($l['cases']??null)||$l['cases']<0||$l['cases']>1000000000)bad('Check case quantities.');
        if($c->name==='plan.set_stock'){
            if($db->value('SELECT 1 FROM stock WHERE item_id=? AND place_id=?',[$item,$place]))bad('This item already has an opening balance. Start a count to change it.');
            inventoryChange($c,$place,$item,$l['cases'],0,'counted',null);
        }else{
            if(!is_int($l['days_out']??null)||$l['days_out']<0||$l['days_out']>7)bad('Enter 0 to 7 days out of stock.');
            validate(['type'=>'string','format'=>'date'],$l['week']??null,'week');
            $db->sql('INSERT INTO sale_week(item_id,place_id,week,cases,days_out) VALUES(?,?,?,?,?) ON CONFLICT(item_id,place_id,week) DO UPDATE SET cases=excluded.cases,days_out=excluded.days_out',
                [$item,$place,$l['week'],$l['cases'],$l['days_out']]);
        }
    }
    return ['added'=>count($i['lines'])];
}
function salesForecast(Database $db,array $item,string $place,int $weeks=4):array {
    $id=$item['id'];
    $history=array_reverse($db->all('SELECT week,cases,days_out FROM sale_week WHERE item_id=? AND place_id=? ORDER BY week DESC LIMIT 104',[$id,$place]));
    $recent=array_slice($history,-4);$days=7*count($recent)-array_sum(array_column($recent,'days_out'));
    $base=$days?(int)round(7*array_sum(array_column($recent,'cases'))/$days):0;
    $events=array_values(array_filter($db->all('SELECT id,name,from_on AS "from",to_on AS "to",effect_percent,items FROM event WHERE to_on>=?',[payDate($db)]),
        fn($r)=>!decode($r['items'])||in_array($id,decode($r['items']),true)));
    $previous=array_column($db->all('SELECT * FROM demand WHERE item_id=?',[$id]),null,'week');
    $forecast=[];$why='';
    for($n=0;$n<min($weeks,52);$n++){
        $week=payDate($db,$n*7+1);$end=payDate($db,$n*7+7);
        $last=$history[count($history)-52+$n]??null;
        $season=$last?(int)round(($last['cases']-$base)*.25):0;
        $effect=0;
        foreach($events as $ev)if($ev['from']<=$end&&$ev['to']>=$week)$effect+=$ev['effect_percent'];
        $adjustment=(int)round(($base+$season)*$effect/100);
        $expected=max(0,$base+$season+$adjustment);$low=(int)floor(.85*$expected);$high=(int)ceil(1.15*$expected);
        $yours=$previous[$week]['yours']??null;$why=$previous[$week]['why']??$why;$cases=$yours??$expected;
        $forecast[]=compact('week','base','season','adjustment','expected','low','high','yours','cases');
    }
    $a_day=(int)round(array_sum(array_column($forecast,'cases'))/max(1,7*count($forecast)));
    return compact('history','events','forecast','why','a_day')+['item'=>$id,'name'=>$item['name']];
}
function buyingRules(Database $db):array {
    $rows=$db->all('SELECT *,supplier_id AS supplier FROM buy_rule WHERE off_at IS NULL AND (until_on IS NULL OR until_on>=?) ORDER BY n',[payDate($db)]);
    foreach($rows as &$row)$row['match']=decode($row['match']);
    return $rows;
}
function planSettings(Context $c):array {
    $db=$c->db;$i=$c->input;
    if($c->name==='plan.rules')return buyingRules($db);
    if($c->name==='plan.change_rule'){
        $match=$i['match'];
        foreach($match as $key=>$v)if(!is_string($v)||!in_array($key,['id','name','code','kind','supplier_id'],true))bad('Choose an item, code, name, category or supplier.');
        if(isset($i['supplier']))$db->row('supplier',$i['supplier'])??missing();
        $values=['name'=>implode(' · ',$match)?:'Everything','match'=>encode($match),'changed_by'=>$c->who['id'],'supplier_id'=>$i['supplier']??null,
            'spare_days'=>$i['spare_days']??null]+fields($i,['keep_days','round']);
        if(!isset($i['rule']))return $c->add('buy_rule',['n'=>1+(int)$db->value('SELECT max(n) FROM buy_rule')]+$values);
        return $c->update('buy_rule',$i['rule'],$values);
    }
    if($c->name==='plan.add_event'){
        if($i['from']>$i['to']||$i['effect_percent']< -100||$i['effect_percent']>1000)bad('Check the event dates and percentage.');
        foreach($i['items']??[] as $id)product($db,$id);
        return $c->add('event',['name'=>$i['name'],'from_on'=>$i['from'],'to_on'=>$i['to'],'effect_percent'=>$i['effect_percent'],'items'=>encode($i['items']??[])]);
    }
    $item=product($db,$i['item']);$place=fieldPlace($c);
    $data=salesForecast($db,$item,$place,$i['weeks']&&is_int($i['weeks'])?$i['weeks']:4);
    if($c->name==='plan.demand')return $data;
    $parts=array_column($data['forecast'],null,'week');
    if(!trim($i['why']))bad('Explain this change.');
    foreach($i['weeks'] as $week=>$qty){
        if(!is_int($qty)||$qty<0||!isset($parts[$week]))bad('Enter whole cases for a week shown here.');
        $f=$parts[$week];
        $db->sql('INSERT INTO demand(item_id,week,suggested,low,high,yours,parts,why,by) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(item_id,week) DO UPDATE SET yours=excluded.yours,why=excluded.why,by=excluded.by',
            [$item['id'],$week,$f['expected'],$f['low'],$f['high'],$qty,encode($f),$i['why'],$c->who['id']]);
    }
    return ['updated'=>count($i['weeks'])];
}
function howMany(Database $db,array $item,string $place,array $rules):array {
    $rule=[];
    foreach($rules as $r){
        foreach($r['match'] as $key=>$value)if(($item[$key]??null)!==$value)continue 2;
        $rule=$r;
    }
    $s=$db->row('supplier',$rule['supplier_id']??$item['supplier_id'])??missing();
    $sales=salesForecast($db,$item,$place);
    $id=$item['id'];$a=$sales['a_day'];
    $have=(int)$db->value('SELECT cases FROM stock WHERE place_id=? AND item_id=?',[$place,$id]);
    $coming=(int)$db->value("SELECT sum(l.cases) FROM buy_line l JOIN buy_order b ON b.id=l.buy_order_id WHERE l.item_id=? AND b.place_id=? AND b.state IN ('sent','confirmed','part_received')",[$id,$place]);
    $delivery=$db->one("SELECT count(*) AS n,avg(CASE WHEN receipt>due_on THEN julianday(receipt)-julianday(due_on) END) AS delay,sum(receipt>due_on) AS late FROM buy_order WHERE supplier_id=? AND state='received'",[$s['id']]);
    $spare=(int)ceil($a*($rule['spare_days']??(($delivery['delay']??0)*1.65*sqrt(($delivery['late']??0)/max(1,$delivery['n'])))));
    if(isset($rule['keep_days']))$spare=max($spare,(int)ceil($a*max(0,$rule['keep_days']-$s['days']-7)));
    $input=['a_day'=>$a,'in_stock'=>$have,'coming'=>$coming,'days_to_arrive'=>$s['days'],'days_until_next_look'=>7,'spare'=>$spare,
        'round_to'=>($rule['round']??'case')==='pallet'?max(1,$item['per_pallet']??1):1];
    $calc=Rules\how_much_to_buy($input);$days=$a?(int)floor($have/$a):null;
    $cost=$calc['buy']*$item['cost'];
    if(!is_int($cost)||$cost>9007199254740991)bad('The cost is outside the supported range.');
    return $input+$calc+['id'=>$id,'item'=>$id,'name'=>$item['name'],'place'=>$place,'supplier'=>$s['id'],'supplier_name'=>$s['name'],'minimum'=>$s['smallest_order'],
        'unit_cost'=>$item['cost'],'cost'=>$cost,'days'=>$days,'rule'=>$rule['name']??'Standard','keep_days'=>$rule['keep_days']??0,'preferred'=>$calc['buy']>0&&$days<=($rule['keep_days']??14),
        'history'=>array_column(array_slice($sales['history'],-12),'cases'),'loss'=>max(0,$s['days']+7-($days??0))*$a*max(0,$item['price']*$item['per_case']-$item['cost'])];
}
function replenish(Context $c):array {
    $db=$c->db;$i=$c->input;$place=isset($i['place'])?hub($c,$i['place'])['id']:fieldPlace($c);
    $rules=buyingRules($db);
    if(isset($i['item']))return howMany($db,product($db,$i['item']),$place,$rules);
    $rows=[];
    $items=isset($i['items'])?array_map(fn($id)=>product($db,$id),many($i['items'])):$db->all('SELECT * FROM item WHERE off_at IS NULL ORDER BY name');
    foreach($items as $item){
        $r=howMany($db,$item,$place,$rules);
        if(isset($i['supplier'])&&$i['supplier']!==$r['supplier'])continue;
        if($c->name==='plan.runs_out'){
            if($r['days']===null||$r['days']<=$i['days'])$rows[]=$r;
        }elseif($r['buy']&&(isset($i['items'])||$r['days']<=max($i['keep_days'],$r['keep_days'])))$rows[]=$r;
    }
    usort($rows,fn($a,$b)=>$b['loss']<=>$a['loss']);
    if($c->name==='plan.runs_out')return array_slice($rows,($i['page']-1)*100,100);
    $budget=$remaining=$i['budget']??array_sum(array_column($rows,'cost'));
    $pending=[];$accepted=[];$left=[];$orders=[];$batch=uid();
    foreach($rows as $r){
        $id=$r['supplier'];$pending[$id][]=$r;
        $n=array_sum(array_column($pending[$id],'cost'));
        if(!isset($accepted[$id])&&$n<$r['minimum'])continue;
        if($n>$remaining){$left[]=array_pop($pending[$id])+['reason'=>'Over budget'];continue;}
        $remaining-=$n;
        $accepted[$id]=array_merge($accepted[$id]??[],$pending[$id]);$pending[$id]=[];
    }
    foreach($pending as $lines)foreach($lines as $r)$left[]=$r+['reason'=>'Below the supplier minimum'];
    if(!$accepted)bad('Nothing fits the budget and supplier minimums.');
    foreach($accepted as $id=>$lines){
        $o=$c->add('buy_order',['code'=>'PO-'.$db->serial('purchase',1000),'batch'=>$batch,'budget'=>$budget,'place_id'=>$place,'supplier_id'=>$id,
            'total'=>array_sum(array_column($lines,'cost')),'due_on'=>payDate($db,$lines[0]['days_to_arrive']),'state'=>'draft','made_by'=>$c->who['id'],'made_at'=>now()]);
        foreach($lines as $l)$c->add('buy_line',['buy_order_id'=>$o['id'],'item_id'=>$l['id'],'cost'=>$l['unit_cost'],'cases'=>$l['buy'],'suggested'=>$l['buy'],'parts'=>encode($l)]);
        $orders[]=orderView($db,$o);
    }
    return compact('orders','left','remaining');
}

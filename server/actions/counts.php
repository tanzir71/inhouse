<?php
declare(strict_types=1);
namespace Inhouse;

function stockPeople(Context $c):array {
    [$where,$args]=$c->scope('g.place_id',null,null,'p.id');
    return $c->db->all("SELECT DISTINCT p.id,p.name FROM person p JOIN grant_ g ON g.person_id=p.id JOIN role r ON g.role_id=r.id
        WHERE ($where) AND p.state='active' AND r.off_at IS NULL AND g.ended_at IS NULL AND (g.until_at IS NULL OR g.until_at>?) AND r.can LIKE '%plan.counts.add%' ORDER BY p.name",[...$args,now()]);
}
function inventory(Context $c):array {
    $db=$c->db;$i=$c->input;
    if($c->name==='plan.move_stock'){
        $from=hub($c,$i['from_place']);$to=hub($c,$i['to_place']);
        if($from['id']===$to['id'])bad('Choose a different destination.');
        $item=product($db,$i['item']);
        inventoryChange($c,$from['id'],$item['id'],-$i['cases'],0,'moved',$to['id']);
        return inventoryChange($c,$to['id'],$item['id'],$i['cases'],0,'moved',$from['id']);
    }
    [$where,$args]=$c->scope('id');
    $places=$db->all("SELECT id,name FROM place WHERE ($where) AND closed_at IS NULL AND (? IS NULL OR id=?) ORDER BY rowid",[...$args,$i['place']??null,$i['place']??null]);
    $items=$db->all('SELECT id,name,code,per_case FROM item WHERE off_at IS NULL AND (? IS NULL OR id=?) ORDER BY name LIMIT 100 OFFSET ?',[$i['item']??null,$i['item']??null,($i['page']-1)*100]);
    $rows=[];
    foreach($items as $r){
        $amounts=[];$coming=0;
        foreach($places as $p){
            $amounts[$p['id']]=(int)$db->value('SELECT cases FROM stock WHERE item_id=? AND place_id=?',[$r['id'],$p['id']]);
            $coming+=(int)$db->value("SELECT sum(l.cases) FROM buy_line l JOIN buy_order b ON l.buy_order_id=b.id WHERE b.place_id=? AND l.item_id=? AND b.state IN ('sent','confirmed','part_received')",[$p['id'],$r['id']]);
        }
        $rows[]=$r+compact('amounts','coming')+['total'=>array_sum($amounts)];
    }
    return compact('places','rows')+['people'=>stockPeople($c)];
}
function counterLink(Context $c,string $id,string $person,string $place):array {
    $db=$c->db;
    $p=personnel($db,$person);
    if(!can($p,catalog()['plan.save_count'],['place_id'=>$place,'person_id'=>$person])['ok'])bad('Choose a counter who can work at this place.');
    $link=makeLink($db,'count',$id,$person,3*86400);
    if(($url=$db->setting('public_url'))&&$p['phone'])queueNotice($db,$p['phone'],'Count the assigned shelves. '.rtrim($url,'/').'/#/c/'.$link,'count');
    return ['name'=>$p['name'],'link'=>$link];
}
function countView(Context $c,array $r,bool $blind=false):array {
    $db=$c->db;$id=$r['id'];
    $name=$db->row('place',$r['place_id'])['name'];
    $lines=[];
    foreach($db->all('SELECT l.*,i.name,i.code,i.per_case FROM count_line l JOIN item i ON i.id=l.item_id WHERE count_id=? ORDER BY l.rowid',[$id]) as $l){
        $data=fields($l,['id','shelf','name','per_case'])+['item'=>$l['code']];
        if($blind){
            if($l['first']!==null&&(!$l['gap_pieces']||$l['second']!==null||$l['by']===$c->who['id']||$l['how']))continue;
        }else{
            $data+=fields($l,['how','note','first','second','books','damaged','best_before']);
            foreach(['first','second'] as $n)if($data[$n]!==null)$data[$n]+=$l[$n.'_pieces']/$l['per_case'];
            $data['books']+=$l['loose']/$l['per_case'];
            $data['gap']=($l['gap_pieces']??0)/$l['per_case'];
        }
        $lines[]=$data;
    }
    $summary=['id'=>$id,'name'=>'Stock count '.$r['code'],'place'=>$blind?$name:$r['place_id'],'code'=>$r['code'],'lines'=>$lines];
    if($blind)return $summary;
    return $summary+['shelves'=>decode($r['shelves']),'who'=>decode($r['who']),'location'=>$name,'state'=>$r['state'],'at'=>$r['started_at']];
}
function updateCount(Context $c,string $id):array {
    $db=$c->db;
    $open=$db->value('SELECT 1 FROM count_line WHERE count_id=? AND first IS NULL',[$id]);
    $gaps=$db->value('SELECT 1 FROM count_line WHERE count_id=? AND gap_pieces<>0 AND how IS NULL',[$id]);
    $state=$open?'counting':($gaps?'gaps':'settled');
    $c->update('stock_count',$id,['state'=>$state]);
    return compact('id','state');
}
function counts(Context $c):array {
    $db=$c->db;$i=$c->input;$who=$c->who['id'];
    if($c->name==='plan.start_count'){
        $place=hub($c,$i['place'])['id'];
        $people=many($i['who'],50);
        $items=$db->all('SELECT * FROM stock WHERE place_id=? ORDER BY item_id',[$place]);
        if(!$items)bad('Add opening stock for this place before counting.');
        $shelves=!empty($i['shelves'])?many($i['shelves']):array_map(fn($n)=>'A'.$n,range(1,count($items)));
        $r=$c->add('stock_count',['code'=>'C-'.$db->serial('count',100),'place_id'=>$place,'shelves'=>encode($shelves),'who'=>encode($people),'started_at'=>now(),'state'=>'counting']);
        foreach($items as $n=>$item)$c->add('count_line',['count_id'=>$r['id'],'item_id'=>$item['item_id'],'books'=>$item['cases'],'loose'=>$item['loose'],'shelf'=>$shelves[$n%count($shelves)]]);
        return ['id'=>$r['id'],'links'=>array_map(fn($p)=>counterLink($c,$r['id'],$p,$place),$people)];
    }
    if($c->name==='plan.list_counts'){
        [$where,$args]=$c->scope('place_id');
        $rows=$db->all("SELECT * FROM stock_count WHERE ($where) AND (? IS NULL OR state=?) AND (? IS NULL OR place_id=?) ORDER BY rowid DESC",
            [...$args,$i['state']??null,$i['state']??null,$i['place']??null,$i['place']??null]);
        return array_map(fn($r)=>countView($c,$r),$rows);
    }
    if(in_array($c->name,['plan.open_count','plan.save_count'],true)){
        $link=$c->who['link']??null;
        $id=$i['count']??$link['about_id']??missing();
        $r=$db->row('stock_count',$id)??missing();$c->guard($r);
        if(!in_array($who,decode($r['who']),true))missing();
        if($c->name==='plan.open_count'){
            if(!$link||$link['kind']!=='count')missing();
            return countView($c,$r,true);
        }
        if(!empty($i['photo']))privateFile($db,$c->who,$i['photo'],'count');
        if($r['state']==='settled'||!$i['lines']||count($i['lines'])>500)bad('Choose an open shelf.');
        foreach($i['lines'] as $l){
            $a=$db->row('count_line',$l['id']??'')??missing();
            if($a['count_id']!==$id||$a['shelf']!==$i['shelf']||$a['how']||$a['second']!==null)missing();
            if($a['by']===$who)bad('Another person must count this shelf again.');
            $unit=product($db,$a['item_id'])['per_case'];
            $pieces=$l['loose']??0;
            if(!is_int($l['cases']??null)||$l['cases']<0||!is_int($pieces)||$pieces<0||$pieces>=$unit)bad('Enter whole cases and loose pieces.');
            $gap=($l['cases']-$a['books'])*$unit+$pieces-$a['loose'];
            $which=$a['first']===null?'first':'second';
            $c->update('count_line',$a['id'],[$which=>$l['cases'],$which.'_pieces'=>$pieces,($which==='first'?'by':'second_by')=>$who,
                'at'=>now(),'gap'=>intdiv($gap,$unit),'gap_pieces'=>$gap,'how'=>$gap?null:'agrees','damaged'=>(int)!empty($l['damaged']),'best_before'=>$l['best_before']??null,'photo_id'=>$i['photo']??null]);
        }
        updateCount($c,$id);
        return ['saved'=>$i['shelf']];
    }
    $write=$c->name==='plan.write_off';$lines=$write?many($i['lines']):[$i['line']];$amount=0;
    foreach($lines as $id){
        $line=$db->row('count_line',$id)??missing();
        $r=$db->row('stock_count',$line['count_id'])??missing();
        $c->guard($r);
        if($line['how']||!$line['gap_pieces'])bad('Choose an unsettled difference.');
        if(!$write&&$i['how']==='count_again'){
            $people=array_values(array_filter(stockPeople($c),fn($p)=>$p['id']!==$line['by']));
            if(!$people)bad('Invite another counter first.');
            $p=$people[0]['id'];
            $c->update('count_line',$id,['second'=>null,'second_pieces'=>null,'second_by'=>null,'note'=>$i['note']??null]);
            $c->update('stock_count',$r['id'],['who'=>encode(array_values(array_unique([...decode($r['who']),$p])))]);
            return counterLink($c,$r['id'],$p,$r['place_id']);
        }
        if($line['second']===null||$line['second_by']===$line['by'])bad('Have a second person count the shelf.');
        $gap=$line['gap_pieces'];$item=product($db,$line['item_id']);
        if($write){
            if($gap>=0)bad('Write off shortages only.');
            if(in_array($c->who['id'],[$line['by'],$line['second_by']],true)&&!$c->approver)$c->waiting='Another person must approve this write-off.';
            if($c->approver&&in_array($c->approver['id'],[$line['by'],$line['second_by']],true))denied('An independent person must approve the write-off.');
            $amount+=(int)round(-$gap*$item['cost']/$item['per_case']);
            inventoryChange($c,$r['place_id'],$item['id'],0,$gap,'written_off',$id);
        }elseif($gap>0&&$i['how']==='found')inventoryChange($c,$r['place_id'],$item['id'],0,$gap,'counted',$id);
        $c->update('count_line',$id,['how'=>$i['why']??$i['how'],'note'=>$i['note']??'']);
        updateCount($c,$r['id']);
    }
    if($write){
        $c->guard(null,$amount);
        if($amount)postMoney($c,$amount,'Stock','Losses','Stock written off · '.$i['why']);
    }
    return ['settled'=>count($lines)];
}

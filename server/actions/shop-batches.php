<?php
declare(strict_types=1);
namespace Inhouse;

function orderQuote(array $result):array {
    return fields($result,['orders','cash_shown','charge_shown','ready','fix','already_here']);
}
function shopProposal(Context $c):array {
    $db=$c->db;$who=$c->who;
    if(empty($who['shop_owner'])||empty($c->options['quote']['ready']))return ['ok'=>false,'code'=>'bad_input','say'=>'No orders ready. Preview this batch and check the rows.'];
    $id=uid();
    $db->sql('DELETE FROM shop_batch_review WHERE ends_at<=?',[now()]);
    $db->add('shop_batch_review',['id'=>$id,'merchant_id'=>$who['merchant'],'person_id'=>$who['id'],'key_id'=>$who['key']['id']??null,
        'input'=>$db->seal(encode($c->input)),'quote'=>$db->seal(encode($c->options['quote'])),'ends_at'=>now(900)]);
    return ['ok'=>false,'code'=>'waiting','say'=>$c->waiting,'request'=>$id,'link'=>'#/m/connect?request='.$id];
}
function answerBatch(Context $c):array {
    $db=$c->db;$who=$c->who;
    if(empty($who['shop_owner'])||isset($who['key'])||isAssistant($who,$c->via))denied();
    $row=$db->one('SELECT * FROM shop_batch_review WHERE id=? AND merchant_id=? AND person_id=?',[$c->input['request'],$who['merchant'],$who['id']])??missing();
    if($row['decision']||$row['ends_at']<=now())fail('too_late','This batch was already answered or expired.');
    $decision=$c->input['yes']?'approved':'declined';
    $result=null;
    if($c->input['yes']){
        $requester=$who;$via='browser_tool';
        if($row['key_id']){
            $key=$db->row('shop_key',$row['key_id'])??missing();
            $requester=identity($db,['bearer'=>$key['key_hash']]);
            if(empty($requester['key']['assistant_until'])||$requester['id']!==$who['id']||$requester['merchant']!==$who['merchant'])denied();
            $via='mcp';
        }
        $task=new Context($db,$requester,'parcels.add_order',decode($db->open($row['input'])),['via'=>$via],$who);
        $result=dispatch($task);
        if(!hash_equals($db->open($row['quote']),encode(orderQuote($result))))fail('conflict','The prices or available orders changed. Ask for a new preview.');
        journal($db,$requester,$task->name,['ok'=>true],['via'=>$via,'why'=>'Approved batch '.$row['id']],$task->changes,$task->says);
    }
    $c->update('shop_batch_review',$row['id'],['decision'=>$decision]);
    return compact('decision','result');
}

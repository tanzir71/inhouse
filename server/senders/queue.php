<?php
declare(strict_types=1);
namespace Inhouse;

function queueNotice(Database $db,string $phone,string $message,string $kind,?string $email=null,?string $messageId=null,?string $at=null,?string $purchase=null):void {
    $db->add('delivery_queue',['id'=>uid(),'recipient'=>$db->seal(encode(compact('phone','email'))),'body'=>$db->seal($message),
        'kind'=>$kind,'created_at'=>now(),'next_at'=>$at??now(),'message_id'=>$messageId,'buy_order_id'=>$purchase]);
}
function sendDue(Database $db,int $n=10):void {
    $config=$db->secret['sender'];
    for($i=0;$i<$n;$i++){
        $pending=$db->atomic(function()use($db){
            $row=$db->one('SELECT * FROM delivery_queue WHERE sent_at IS NULL AND next_at<=? AND tries<5 ORDER BY created_at LIMIT 1',[now()]);
            if($row)$db->update('delivery_queue',$row['id'],['next_at'=>now(90),'tries'=>$row['tries']+1]);
            return $row;
        });
        if(!$pending)break;
        $ok=false;
        try{
            $to=decode($db->open($pending['recipient']));
            $text=$db->open($pending['body']);
            $stale=$pending['kind']==='code'&&$pending['created_at']<=now(-300);
            if(!$stale)$ok=match($config['kind']){
                'show'=>sendShow($db,$to,$text),
                'email'=>sendEmail($to,$text),
                'http'=>sendHttp($config,$to,$text),
                default=>false
            };
        }catch(\Throwable $error){error_log('The sender could not deliver a queued message.');}
        $db->atomic(function()use($db,$pending,$ok){
            $db->update('delivery_queue',$pending['id'],$ok?['sent_at'=>now(),'body'=>$db->seal('')]:['next_at'=>now(60*($pending['tries']+1))]);
            if($pending['message_id'])$db->update('message',$pending['message_id'],['state'=>$ok?'sent':($pending['tries']>=4?'failed':'waiting')]);
            if($pending['buy_order_id']&&($ok||$pending['tries']>=4)){
                $db->sql("UPDATE buy_order SET state=?,sent_at=?,version=version+1 WHERE id=? AND state='asked'",[$ok?'sent':'not_sent',$ok?now():null,$pending['buy_order_id']]);
            }
        });
    }
}

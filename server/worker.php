<?php
declare(strict_types=1);
namespace Inhouse;
if(PHP_SAPI!=='cli')exit;
require __DIR__.'/lib/bootstrap.php';

function sharedSheets(Database $db):void {
    $jobs=$db->all('SELECT s.*,k.key_hash FROM shared_sheet s JOIN shop_key k ON s.key_id=k.id WHERE s.stopped_at IS NULL AND k.stopped_at IS NULL AND s.next_at<=?',[now()]);
    foreach($jobs as $job){
        if(!$db->sql('UPDATE shared_sheet SET next_at=? WHERE id=? AND next_at<=? AND stopped_at IS NULL',[now(3600),$job['id'],now()])->rowCount())continue;
        try{
            $response=transfer($db->open($job['url']));
            if($response['status']!==200||str_contains($response['body'],chr(0))||!preg_match('//u',$response['body']))bad('The site did not return a CSV file.');
            $stream=fopen('php://temp','w+b');
            fwrite($stream,$response['body']);rewind($stream);
            $headers=fgetcsv($stream,0,',','"','')?:[];
            $fields=['yourno'=>'their_number','order'=>'their_number','orderno'=>'their_number','theirnumber'=>'their_number',
                'customer'=>'recipient','recipient'=>'recipient','phone'=>'phone','address'=>'address','area'=>'area','inside'=>'contents',
                'kg'=>'kg','weightkg'=>'kg','tocollect'=>'cash','cash'=>'cash','paid'=>'paid','note'=>'note'];
            $columns=array_map(fn($s)=>$fields[preg_replace('/[^a-z]/','',strtolower((string)$s))]??'',$headers);
            if(array_diff(['their_number','recipient','phone','address','area','kg','cash'],$columns))bad('Use the column headings in the merchant template.');
            $batch=[];$added=$fix=$duplicates=$count=0;$areas=$db->setting('areas');
            $send=function()use(&$added,&$fix,&$duplicates,&$batch,$job,$db){
                if(!$batch)return;
                $reply=act($db,'parcels.add_order',['orders'=>$batch],['bearer'=>$job['key_hash']],['via'=>'system']);
                if(!$reply['ok'])bad($reply['say']);
                $added+=count($reply['result']['added']);
                $fix+=count($reply['result']['fix']);
                $duplicates+=count($reply['result']['already_here']);
                $batch=[];
            };
            while(($cells=fgetcsv($stream,0,',','"',''))!==false){
                if(++$count>50000)bad('Split the file into smaller sheets.');
                $batch[]=mapOrder($cells,$columns,$areas);
                if(count($batch)===500)$send();
            }
            $send();fclose($stream);
            $summary="$added added, $fix to fix, $duplicates already here.";
        }catch(\Throwable $e){$summary=$e instanceof ActionError?$e->getMessage():'Unable to read the sheet. Check the public CSV address.';}
        $db->update('shared_sheet',$job['id'],['last_at'=>now(),'last_result'=>$summary]);
    }
}
function followUp(Database $db):void {
    $db->atomic(function()use($db){
        $db->sql("UPDATE approval SET state='ran_out' WHERE state='waiting' AND ends_at<=?",[now()]);
        $db->sql('DELETE FROM public_look WHERE at<?',[now(-86400)]);
        $db->sql('DELETE FROM throttle WHERE at<?',[now(-86400)]);
        foreach($db->all("SELECT p.*,b.id AS problem_id,b.opened_at,m.phone AS owner_phone FROM problem b JOIN parcel p ON p.id=b.parcel_id JOIN merchant m ON m.id=p.merchant_id WHERE b.answered_at IS NULL AND b.answer_by<=? AND p.status='at_hub'",[now()]) as $row){
            if($row['opened_at']<=now(-3*86400)){
                $db->update('problem',$row['problem_id'],['answer'=>'bring_back','answered_by_kind'=>'nobody','answered_at'=>now(),'cost'=>14000]);
                $db->update('parcel',$row['id'],['status'=>'returning','return_requested'=>1,'version'=>$row['version']+1]);
                $db->add('custody',['id'=>uid(),'parcel_id'=>$row['id'],'at'=>now(),'kind'=>'returning','to_kind'=>'hub','to_id'=>$row['hub_id'],'by'=>'system']);
                journal($db,['name'=>'System'],'system.return',['ok'=>true],['via'=>'system','place'=>$row['hub_id']],[],'Started a return for '.$row['code'].' after three days without an answer');
            }else{
                queueNotice($db,$row['owner_phone'],'Please choose the next step for '.$row['code'].'.','reminder');
                $db->update('problem',$row['problem_id'],['answer_by'=>now(86400)]);
            }
        }
        foreach($db->all("SELECT m.*,p.phone FROM message m JOIN parcel p ON p.id=m.parcel_id WHERE m.channel='WhatsApp' AND m.state='sent' AND m.at<? AND p.hidden=0",[now(-600)]) as $r){
            $db->update('message',$r['id'],['channel'=>'SMS','state'=>'waiting']);
            queueNotice($db,$r['phone'],$r['text'],'fallback',null,$r['id']);
        }
    });
}
$db=new Database();
followUp($db);
quarterlyReview($db);
sendDue($db,100);
sendNews($db);
sharedSheets($db);
if(function_exists(__NAMESPACE__.'\scheduledChecks'))scheduledChecks($db);

<?php
declare(strict_types=1);
namespace Inhouse;

function saveUpload(Database $db,array $auth,array $file,string $purpose):array {
    $action=match($purpose){
        'orders'=>'parcels.read_file','statement'=>'pay.match','checks'=>'checks.add_file','answer'=>'checks.answer',
        'delivery'=>'parcels.record_try','visit'=>'visits.save_visit','brand'=>'parcels.set_shop_page',
        'scan'=>'parcels.scan','count'=>'plan.save_count','slip'=>'parcels.bank_cash',
        default=>denied()
    };
    $who=identity($db,$auth);
    insist(can($who,catalog()[$action]));
    if(!empty($who['key'])||!empty($who['assistant']))denied();
    $src=$file['tmp_name']??'';
    if(($file['error']??1)!==UPLOAD_ERR_OK||!is_uploaded_file($src)||filesize($src)>10485760||filesize($src)<1)bad('Choose a file up to 10 MB.');
    $kind=(new \finfo(FILEINFO_MIME_TYPE))->file($src);
    $path=token(32);
    $dest=$db->data.'/files/'.$path;
    if(in_array($purpose,['statement','orders','checks'],true)){
        $text=file_get_contents($src);
        if(!in_array($kind,['text/plain','text/csv','application/csv','text/tab-separated-values'],true)||str_contains($text,chr(0))||preg_match('//u',$text)!==1)bad('Use a UTF-8 spreadsheet export.');
        writePrivate($dest,$text);
        $kind='text/csv';
    }else{
        if(!in_array($kind,['image/jpeg','image/png','image/webp'],true)||!function_exists('imagecreatefromstring'))bad('Use a JPEG, PNG or WebP photo on a host with PHP GD.');
        $size=getimagesize($src);
        if(!$size||$size[0]*$size[1]>16000000||$size[0]>12000||$size[1]>12000)bad('Choose a photo of up to 16 megapixels.');
        $picture=imagecreatefromstring(file_get_contents($src));
        if(!$picture)bad('The image could not be opened.');
        if($kind==='image/jpeg'&&function_exists('exif_read_data')){
            $exif=@exif_read_data($src);
            $angle=[3=>180,6=>-90,8=>90][$exif['Orientation']??0]??0;
            if($angle)$picture=imagerotate($picture,$angle,0);
        }
        if(!imagejpeg($picture,$dest,87))bad('The photo could not be saved.');
        imagedestroy($picture);
        $kind='image/jpeg';
    }
    $id=uid();
    try{
        $db->atomic(function()use($db,$file,$path,$dest,$kind,$who,$id,$purpose){
            $db->add('file',['id'=>$id,'kind'=>$kind,'name'=>substr(basename((string)$file['name']),0,150),'bytes'=>filesize($dest),
                'sha256'=>hash_file('sha256',$dest),'path'=>$path,'added_by'=>$who['id'],'added_at'=>now(),'purpose'=>$purpose,
                'link_hash'=>$who['link']['token_hash']??null,'merchant_id'=>$who['merchant']??null]);
            journal($db,$who,'system.upload',['ok'=>true],[],[],'Saved a file');
        });
    }catch(\Throwable $e){unlink($dest);throw $e;}
    return ['ok'=>true,'result'=>['id'=>$id,'kind'=>$kind]];
}
function privateFile(Database $db,array $who,string $id,?string $purpose=null):array {
    $row=$db->row('file',$id)??missing();
    if($purpose&&$row['purpose']!==$purpose)missing();
    $link=$who['link']??null;
    $owner=!empty($who['id'])&&$row['added_by']===$who['id']&&($who['merchant']??null)===$row['merchant_id']&&$row['link_hash']===null&&!$link;
    if($link&&$link['kind']==='customer'&&$link['proof']){
        $owner=(bool)$db->value('SELECT 1 FROM try WHERE photo_id=? AND parcel_id=? AND result=?',[$id,$link['about_id'],'delivered']);
    }elseif($link)$owner=$row['link_hash']===$link['token_hash'];
    if(!$owner&&$row['purpose']==='visit'&&!$link&&!isset($who['merchant'])){
        $owner=function_exists(__NAMESPACE__.'\canReadVisitFile')&&canReadVisitFile($db,$who,$id);
    }
    if(!$owner&&$row['purpose']==='answer'&&!$link&&!isset($who['merchant'])){
        $case=$db->one('SELECT id,place_id,owner_id FROM case_ WHERE photo_id=?',[$id]);
        $owner=$case&&can($who,catalog()['checks.get_case'],$case)['ok'];
    }
    if(!$owner||isset($who['assistant'])||isset($who['key']))missing();
    if(!preg_match('/^[A-Za-z0-9_-]{40,50}$/D',$row['path']))missing();
    $row['path']=$db->data.'/files/'.$row['path'];
    if(!is_file($row['path']))missing();
    return $row;
}
function sheetRows(string $path):array {
    $file=fopen($path,'rb');
    if(!$file)bad('Choose the file again.');
    $rows=[];$cells=0;
    try{
        while(($line=fgetcsv($file,0,',','"',''))!==false){
            if(count($line)>512||count($rows)>50000||($cells+=count($line))>1500000)bad('Use a smaller sheet.');
            $rows[]=array_map(fn($value)=>trim((string)$value),$line);
        }
    }finally{fclose($file);}
    return $rows;
}

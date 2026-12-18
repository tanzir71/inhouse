<?php
declare(strict_types=1);
namespace Inhouse;

function databaseCounts(Database $db):array {
    $result=[];
    foreach($db->all("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name") as $row){
        $name=$row['name'];
        $result[$name]=(int)$db->value('SELECT count(*) FROM '.identifier($name));
    }
    return $result;
}
function backup(Database $db,bool $insideAction=false):array {
    $id=uid();$folder=$db->data.'/backups/'.$id;
    if(!mkdir($folder,0700)||!mkdir($folder.'/files',0700))throw new \RuntimeException('Could not create the backup folder.');
    $file=$folder.'/inhouse.sqlite';
    $source=$insideAction?new Database($db->data):$db;
    $source->sql('VACUUM INTO ?',[$file]);
    $snapshot=new Database($db->data,false,$file);
    if($snapshot->value('PRAGMA quick_check')!=='ok'||!intact($snapshot))throw new \RuntimeException('Backup integrity check failed.');
    $counts=databaseCounts($snapshot);
    $size=0;$hashes=[];
    foreach($snapshot->all('SELECT path,sha256 FROM file') as $row){
        $path=$row['path'];
        if($path==='')continue;
        if(!preg_match('/^[A-Za-z0-9_-]{40,50}$/D',$path))throw new \RuntimeException('Invalid stored file.');
        $dest=$folder.'/files/'.$path;
        if(!copy($db->data.'/files/'.$path,$dest)||!hash_equals($row['sha256'],hash_file('sha256',$dest)))throw new \RuntimeException('A file could not be copied.');
        $size+=filesize($dest);
        $hashes[$path]=$row['sha256'];
    }
    $snapshot->pdo->exec('PRAGMA wal_checkpoint(TRUNCATE)');
    unset($snapshot);
    $size+=filesize($file);
    $manifest=encode(['id'=>$id,'at'=>now(),'database'=>hash_file('sha256',$file),'counts'=>$counts,'files'=>$hashes]);
    writePrivate($folder.'/manifest.json',encode(['body'=>$manifest,'mac'=>$db->hash('backup',$manifest)]));
    $db->add('backup',['id'=>$id,'at'=>now(),'path'=>$id,'bytes'=>$size,'opened'=>1,'counted'=>encode($counts)]);
    return ['backup'=>$id,'bytes'=>$size,'counts'=>$counts];
}
function restore(string $from,string $keys,string $target):array {
    if(!is_file($from.'/manifest.json')||!is_file($keys))bad('Provide the backup directory and the original secrets file.');
    if(file_exists($target)&&(!is_dir($target)||array_diff(scandir($target),['.','..','.gitkeep'])))bad('Restore into a new or empty data folder.');
    $signed=decode(file_get_contents($from.'/manifest.json'));
    $secret=require $keys;
    if(!is_array($secret)||!hash_equals(hash_hmac('sha256','backup'.chr(0).$signed['body'],$secret['salt']),$signed['mac']))bad('The backup does not match these keys.');
    $manifest=decode($signed['body']);
    if(!hash_equals($manifest['database'],hash_file('sha256',$from.'/inhouse.sqlite')))bad('The database has changed since the backup.');
    foreach(['','/files','/backups','/outgoing'] as $suffix)if(!is_dir($target.$suffix)&&!mkdir($target.$suffix,0700,true))bad('Choose a writable folder.');
    writePrivate($target.'/.htaccess',"Require all denied\n");
    writePrivate($target.'/secrets.php',file_get_contents($keys));
    foreach($manifest['files'] as $path=>$hash){
        if(!preg_match('/^[A-Za-z0-9_-]{40,50}$/D',$path)||!copy($from.'/files/'.$path,$target.'/files/'.$path)||!hash_equals($hash,hash_file('sha256',$target.'/files/'.$path)))bad('One of the stored files did not match the backup.');
    }
    if(!copy($from.'/inhouse.sqlite',$target.'/inhouse.sqlite'))bad('The database could not be restored.');
    $copy=new Database($target);
    if($copy->value('PRAGMA integrity_check')!=='ok'||$copy->all('PRAGMA foreign_key_check')||!intact($copy)||databaseCounts($copy)!==$manifest['counts'])bad('The restored database did not match the backup.');
    $copy->atomic(function()use($copy){
        $copy->sql('UPDATE session SET revocation=? WHERE revocation IS NULL',[now()]);
        $copy->sql('UPDATE link SET revoked_at=? WHERE revoked_at IS NULL',[now()]);
        $copy->sql('UPDATE login_code SET used_at=? WHERE used_at IS NULL',[now()]);
        $copy->sql('UPDATE track_code SET used_at=? WHERE used_at IS NULL',[now()]);
        $copy->sql('UPDATE shop_key SET stopped_at=? WHERE stopped_at IS NULL',[now()]);
        $copy->sql('DELETE FROM credential_challenge');
        $copy->sql('UPDATE passkey SET revoked_at=? WHERE revoked_at IS NULL',[now()]);
        $copy->sql('UPDATE app_key SET stopped_at=? WHERE stopped_at IS NULL',[now()]);
        $copy->sql('UPDATE assistant SET stopped_at=? WHERE stopped_at IS NULL',[now()]);
        $copy->sql('UPDATE shop_news SET is_on=0');
        $copy->sql('UPDATE delivery_queue SET tries=5 WHERE sent_at IS NULL');
    });
    writePrivate($target.'/installed',now());
    return ['restored'=>$manifest['id'],'counts'=>$manifest['counts'],'destination'=>$target];
}

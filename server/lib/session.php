<?php
declare(strict_types=1);
namespace Inhouse;

function limit(Database $db,string $scope,string $value,int $allowed,int $seconds,int $units=1):bool {
    $key=$db->hash($scope,$value);
    $db->sql('DELETE FROM throttle WHERE at<?',[now(-86400)]);
    $count=(int)$db->value('SELECT sum(units) FROM throttle WHERE scope=? AND who_hash=? AND at>?',[$scope,$key,now(-$seconds)]);
    if($count+$units>$allowed)return false;
    $db->add('throttle',['scope'=>$scope,'who_hash'=>$key,'at'=>now(),'units'=>$units]);
    return true;
}
function code():string {return str_pad((string)random_int(0,999999),6,'0',STR_PAD_LEFT);}
function loginBegin(Database $db,string $number,string $address):array {
    $number=phone($number);
    $dummy=['ok'=>true,'say'=>'If this phone is on file, a code is on its way.'];
    return $db->atomic(function()use($db,$number,$address,$dummy){
        if(!limit($db,'login-address',$address,12,3600)||!limit($db,'login-phone',$number,3,3600))return $dummy;
        $person=$db->one("SELECT * FROM person WHERE phone=? AND state IN ('active','invited')",[$number]);
        if(!$person)return $dummy;
        $code=code();
        $db->sql('UPDATE login_code SET used_at=? WHERE phone=? AND used_at IS NULL',[now(),$number]);
        $db->add('login_code',['phone'=>$number,'code_hash'=>$db->hash('login-'.$number,$code),'made_at'=>now(),'ends_at'=>now(300)]);
        queueNotice($db,$number,'Your sign-in code is '.$code.'. It lasts five minutes.','code',$person['email']);
        return $dummy;
    });
}
function sessionFor(Database $db,string $id,bool $shared):array {
    $secret=token();
    $db->add('session',['id_hash'=>digest($secret),'person_id'=>$id,'device'=>substr($_SERVER['HTTP_USER_AGENT']??'',0,250),
        'shared_device'=>(int)$shared,'made_at'=>now(),'seen_at'=>now(),'ends_at'=>now(43200)]);
    return ['ok'=>true,'session'=>$secret];
}
function loginFinish(Database $db,array $input,string $address):array {
    return $db->atomic(function()use($db,$input,$address){
        $number=phone((string)($input['phone']??''));
        $bad=['ok'=>false,'code'=>'not_allowed','say'=>'Check your details or ask for a fresh code.'];
        if(!limit($db,'sign-in-attempts',$address,30,3600)||!limit($db,'sign-in-phone',$number,15,3600))return $bad;
        $p=$db->one("SELECT * FROM person WHERE phone=? AND state IN ('active','invited')",[$number]);
        if(!$p)return $bad;
        if(!empty($input['starter'])){
            if(!$p['starter_hash']||!password_verify((string)$input['starter'],$p['starter_hash']))return $bad;
            $password=$input['replacement']??'';
            if(!is_string($password)||strlen($password)<14||strlen($password)>72||$password===$input['starter'])bad('Choose a different password, 14 to 72 characters long.');
            $db->set('owner_password',password_hash($password,PASSWORD_DEFAULT));
        }elseif(!empty($input['password'])){
            if($p['id']!==$db->setting('owner')||!password_verify((string)$input['password'],$db->setting('owner_password','')))return $bad;
        }else{
            $row=$db->one('SELECT rowid,* FROM login_code WHERE phone=? AND used_at IS NULL AND ends_at>? ORDER BY rowid DESC LIMIT 1',[$number,now()]);
            if(!$row||$row['tries']>=5)return $bad;
            $db->sql('UPDATE login_code SET tries=tries+1 WHERE rowid=?',[$row['rowid']]);
            if(!hash_equals($row['code_hash'],$db->hash('login-'.$number,(string)($input['code']??''))))return $bad;
            $db->sql('UPDATE login_code SET used_at=? WHERE rowid=?',[now(),$row['rowid']]);
        }
        if($p['starter_hash']||$p['state']==='invited')$db->update('person',$p['id'],['state'=>'active','starter_hash'=>null]);
        personnel($db,$p['id']);
        journal($db,$p,'system.sign_in',['ok'=>true],[],[],'Signed in');
        return sessionFor($db,$p['id'],!empty($input['shared']));
    });
}
function sessionCookie(string $value,string $path,bool $secure=true):void {
    setcookie('inhouse',$value,['path'=>$path,'expires'=>$value===''?1:0,'secure'=>$secure,'httponly'=>true,'samesite'=>'Lax']);
}
function csrf(Database $db,string $binding):string {
    $nonce=token(18);
    $body=time().'.'.$nonce;
    return $body.'.'.$db->hash('page',$body.'|'.$binding);
}
function verifyCsrf(Database $db,string $value,string $binding):void {
    $parts=explode('.',$value);
    if(count($parts)!==3||!ctype_digit($parts[0])||(int)$parts[0]<time()-43200||!hash_equals($db->hash('page',$parts[0].'.'.$parts[1].'|'.$binding),$parts[2]))denied('Open the page again before sending.');
}
function makeLink(Database $db,string $kind,string $record,?string $person,int $duration,bool $proof=false):string {
    $value=token(24);
    $db->add('link',['token_hash'=>digest($value),'kind'=>$kind,'about_id'=>$record,'person_id'=>$person,'ends_at'=>now($duration),'proof'=>(int)$proof]);
    return $value;
}
function revoke(Database $db,string $person):void {
    $db->sql('UPDATE session SET revocation=? WHERE person_id=? AND revocation IS NULL',[now(),$person]);
    $db->sql('UPDATE link SET revoked_at=? WHERE person_id=? AND revoked_at IS NULL',[now(),$person]);
    $db->sql('UPDATE assistant SET stopped_at=? WHERE acts_for=? AND stopped_at IS NULL',[now(),$person]);
    $db->sql('UPDATE app_key SET stopped_at=? WHERE made_by=? AND stopped_at IS NULL',[now(),$person]);
    $db->sql('UPDATE shop_key SET stopped_at=? WHERE made_by=? AND stopped_at IS NULL',[now(),$person]);
    $db->sql('UPDATE login_code SET used_at=? WHERE phone=(SELECT phone FROM person WHERE id=?) AND used_at IS NULL',[now(),$person]);
}

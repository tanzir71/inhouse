<?php
declare(strict_types=1);
namespace Inhouse;

function credentials(Database $db,array $owner):void {
    $phone='+254712555002';
    for($n=0;$n<2;$n++)loginBegin($db,$phone,'local');
    verify((int)$db->value('SELECT count(*) FROM login_code WHERE phone=? AND used_at IS NULL',[$phone])===1,'Only one active code');
    sendDue($db);
    $text=file_get_contents($db->data.'/outgoing/setup-messages.txt');
    preg_match_all('/code is (\d{6})/',$text,$matches);
    $code=end($matches[1]);
    verify(is_string($code),'Code delivered');
    $wrong=$code==='000000'?'111111':'000000';
    for($n=0;$n<5;$n++)verify(!loginFinish($db,['phone'=>$phone,'code'=>$wrong],'local')['ok'],'Wrong code refused');
    verify(!loginFinish($db,['phone'=>$phone,'code'=>$code],'local')['ok'],'Locked after five mistakes');

    putenv('INHOUSE_PASSKEYS=1');
    $rp='office.example';
    $origin=$_SERVER['HTTP_ORIGIN']='https://'.$rp;
    $db->set('public_url',$origin);
    $config=$db->data.'/openssl.cnf';
    file_put_contents($config,"[req]\ndefault_bits = 2048\ndistinguished_name = req_distinguished_name\n[req_distinguished_name]\n");
    $private=openssl_pkey_new(['private_key_type'=>OPENSSL_KEYTYPE_EC,'curve_name'=>'prime256v1','config'=>$config]);
    unlink($config);
    $xy=openssl_pkey_get_details($private)['ec'];
    $id=random_bytes(32);
    $auth=['session'=>digest(sessionFor($db,$owner['internal_person'],false)['session'])];
    $options=passkey($db,$auth,[],'register')['options'];
    $key="\xa5\x01\x02\x03\x26\x20\x01\x21\x58\x20".str_pad($xy['x'],32,"\0",STR_PAD_LEFT)."\x22\x58\x20".str_pad($xy['y'],32,"\0",STR_PAD_LEFT);
    $rpHash=hash('sha256',$rp,true);
    $data=$rpHash."\x45".pack('N',0).str_repeat("\0",16).pack('n',32).$id.$key;
    $obj="\xa3\x63fmt\x64none\x67attStmt\xa0\x68authData\x58".chr(strlen($data)).$data;
    $client=fn(string $type,string $challenge,string $site)=>encode(['type'=>'webauthn.'.$type,'challenge'=>$challenge,'origin'=>$site,'crossOrigin'=>false]);
    $base=['type'=>'public-key','id'=>web64($id)];
    $create=$base+['challenge'=>$options['challenge'],'clientDataJSON'=>web64($client('create',$options['challenge'],$origin)),'attestationObject'=>web64($obj)];
    verify(passkey($db,$auth,$create,'save')['ok'],'Passkey created');
    $assert=function(int $count,string $site,int $flags=5)use($db,$rpHash,$client,$options,$base,$private){
        $opts=passkey($db,[],[],'login')['options'];
        $json=$client('get',$opts['challenge'],$site);
        $bytes=$rpHash.chr($flags).pack('N',$count);
        verify(openssl_sign($bytes.hash('sha256',$json,true),$sig,$private,OPENSSL_ALGO_SHA256),'Sign test assertion');
        return $base+['challenge'=>$opts['challenge'],'clientDataJSON'=>web64($json),'userHandle'=>$options['user']['id'],
            'authenticatorData'=>web64($bytes),'signature'=>web64($sig)];
    };
    $refused=function(array $input,string $label)use($db){
        try{passkey($db,[],$input,'verify');verify(false,$label);}
        catch(ActionError $e){verify($e->answer['code']==='not_allowed',$label);}
    };
    $refused($assert(1,'https://other.example'),'Wrong origin refused');
    $refused($assert(1,$origin,1),'User verification required');
    $good=$assert(4,$origin);
    verify(isset(passkey($db,[],$good,'verify')['session']),'Passkey sign-in');
    $refused($good,'Reused challenge refused');
    $refused($assert(3,$origin),'Lower counter refused');
    $invalid=$assert(5,$origin);
    $invalid['signature']=web64(random_bytes(64));
    $refused($invalid,'Invalid signature refused');
    verify(passkey($db,$auth,$base,'remove')['ok'],'Passkey removed');
    $refused($assert(6,$origin),'Revoked passkey refused');
    $db->set('public_url','');
    putenv('INHOUSE_PASSKEYS=0');
}

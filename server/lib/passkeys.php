<?php
declare(strict_types=1);
namespace Inhouse;

function passkeyEnabled(Database $db):bool {
    return getenv('INHOUSE_PASSKEYS')==='1'&&extension_loaded('openssl')&&str_starts_with($db->setting('public_url',''),'https://');
}
function web64(string $bytes):string {return rtrim(strtr(base64_encode($bytes),'+/','-_'),'=');}
function webBytes(mixed $value,int $limit=65536):string {
    if(!is_string($value)||!preg_match('/^[a-zA-Z0-9_-]+$/D',$value)||strlen($value)>$limit*2)denied();
    $decoded=base64_decode(strtr($value,'-_','+/'),true);
    if($decoded===false||strlen($decoded)>$limit||web64($decoded)!==$value)denied();
    return $decoded;
}
// Only the definite-length CBOR values used for none attestation and ES256 keys.
final class CredentialReader {
    private int $pos=0;
    public function __construct(private string $data){}
    private function bytes(int $n):string {
        if($n<0||$this->pos+$n>strlen($this->data))denied();
        $value=substr($this->data,$this->pos,$n);$this->pos+=$n;
        return $value;
    }
    public function done():bool {return $this->pos===strlen($this->data);}
    public function read(int $depth=0,?int $expected=null):mixed {
        if($depth>5)denied();
        $initial=ord($this->bytes(1));$major=$initial>>5;$n=$initial&31;
        if($expected!==null&&$major!==$expected)denied();
        if($n>=24)$n=match($n){24=>ord($this->bytes(1)),25=>unpack('n',$this->bytes(2))[1],26=>unpack('N',$this->bytes(4))[1],default=>denied()};
        if($major===0)return $n;
        if($major===1)return -1-$n;
        if($major===2||$major===3){
            $value=$this->bytes($n);
            if($major===3&&!preg_match('//u',$value))denied();
            return $value;
        }
        if($major===7&&($n===20||$n===21))return $n===21;
        if($major!==5||$n>32)denied();
        $out=[];
        for($i=0;$i<$n;$i++){
            $key=$this->read($depth+1);
            if(!(is_int($key)||is_string($key))||array_key_exists($key,$out))denied();
            $out[$key]=$this->read($depth+1,match($key){'authData',-2,-3=>2,'fmt'=>3,'attStmt'=>5,default=>null});
        }
        return $out;
    }
}
function webAuthData(string $bytes,string $rp,bool $registration):array {
    if(strlen($bytes)<37||!hash_equals(hash('sha256',$rp,true),substr($bytes,0,32)))denied();
    $flags=ord($bytes[32]);$backup=(int)(bool)($flags&8);
    if(($flags&5)!==5||(!$backup&&($flags&16))||(bool)($flags&64)!==$registration)denied();
    $counter=unpack('N',substr($bytes,33,4))[1];
    $result=compact('counter','backup');
    if($registration){
        if(strlen($bytes)<56)denied();
        $length=unpack('n',substr($bytes,53,2))[1];
        if($length<1||$length>1023||55+$length>=strlen($bytes))denied();
        $result['id']=web64(substr($bytes,55,$length));
        $reader=new CredentialReader(substr($bytes,55+$length));
        $cose=$reader->read(0,5);
        if(($cose[1]??null)!==2||($cose[3]??null)!==-7||($cose[-1]??null)!==1||count($cose)!==5||
           strlen($cose[-2]??'')!==32||strlen($cose[-3]??'')!==32)denied();
        $der=hex2bin('3059301306072a8648ce3d020106082a8648ce3d03010703420004').$cose[-2].$cose[-3];
        $pem="-----BEGIN PUBLIC KEY-----\n".chunk_split(base64_encode($der),64,"\n")."-----END PUBLIC KEY-----\n";
        $key=openssl_pkey_get_public($pem);
        if(!$key||openssl_pkey_get_details($key)['type']!==OPENSSL_KEYTYPE_EC)denied();
        $result['public_key']=$pem;
    }else $reader=new CredentialReader(substr($bytes,37));
    if($flags&128)$reader->read(0,5);
    if(!$reader->done())denied();
    return $result;
}
function relyingParty(Database $db):array {
    $parts=parse_url($db->setting('public_url',''));
    if(!$parts||($parts['scheme']??null)!=='https'||isset($parts['user'])||isset($parts['pass'])||!isset($parts['host']))denied();
    $rp=strtolower($parts['host']);
    $origin='https://'.$rp.(isset($parts['port'])&&$parts['port']!==443?':'.$parts['port']:'');
    return [$rp,$origin];
}
function verifyCeremony(array $body,string $type,string $challenge,string $origin):string {
    $client=webBytes($body['clientDataJSON']??null,8192);
    try{$data=decode($client);}catch(\Throwable){denied();}
    if(($body['type']??null)!=='public-key'||($data['type']??null)!=='webauthn.'.$type||
        ($data['origin']??null)!==$origin||($data['crossOrigin']??false)!==false||isset($data['topOrigin'])||
        !is_string($data['challenge']??null)||!hash_equals($challenge,$data['challenge']))denied();
    return hash('sha256',$client,true);
}
function passkey(Database $db,array $auth,array $body,string $step):array {
    if(!passkeyEnabled($db)||isset($auth['link'])||isset($auth['bearer']))denied();
    [$rp,$origin]=relyingParty($db);
    if(($_SERVER['HTTP_ORIGIN']??'')!==$origin)denied();
    $register=!in_array($step,['login','verify'],true);
    $who=$register?identity($db,$auth):null;
    if($register&&!isset($who['session']))denied();
    if($step==='list')return ['ok'=>true,'keys'=>$db->all('SELECT id,made_at FROM passkey WHERE person_id=? AND revoked_at IS NULL',[$who['id']])];
    if($step==='remove')return $db->atomic(function()use($db,$who,$body){
        $id=$body['id']??missing();
        if(!$db->sql('UPDATE passkey SET revoked_at=? WHERE id=? AND person_id=? AND revoked_at IS NULL',[now(),$id,$who['id']])->rowCount())missing();
        journal($db,$who,'system.remove_passkey',['ok'=>true],[],[],'Removed a passkey');
        return ['ok'=>true];
    });
    if(in_array($step,['login','register'],true)){
        $challenge=token(32);$binding=$register?$who['session']:null;
        $db->atomic(function()use($db,$register,$challenge,$who,$binding){
            if(!limit($db,'passkey',$_SERVER['REMOTE_ADDR']??'',60,3600))denied();
            $db->sql('DELETE FROM credential_challenge WHERE ends_at<=?',[now()]);
            $db->add('credential_challenge',['hash'=>digest($challenge),'person_id'=>$who['id']??null,'binding'=>$binding,
                'purpose'=>$register?'create':'get','ends_at'=>now(180)]);
        });
        $opts=['challenge'=>$challenge,'timeout'=>120000];
        if($register){
            $existing=$db->all('SELECT id FROM passkey WHERE person_id=? AND revoked_at IS NULL',[$who['id']]);
            $opts+=['rp'=>['id'=>$rp,'name'=>company($db)['name']],'user'=>['id'=>web64($who['id']),'name'=>$who['name'],'displayName'=>$who['name']],
                'pubKeyCredParams'=>[['type'=>'public-key','alg'=>-7]],'attestation'=>'none',
                'authenticatorSelection'=>['residentKey'=>'required','requireResidentKey'=>true,'userVerification'=>'required'],
                'excludeCredentials'=>array_map(fn($k)=>$k+['type'=>'public-key'],$existing)];
        }else $opts+=['rpId'=>$rp,'userVerification'=>'required'];
        return ['ok'=>true,'options'=>$opts];
    }
    if(!in_array($step,['save','verify'],true))missing();
    $challenge=$body['challenge']??'';
    webBytes($challenge,32);
    // Consume independently so any failed validation burns this challenge too.
    $job=$db->atomic(fn()=>$db->one('DELETE FROM credential_challenge WHERE hash=? AND ends_at>? RETURNING *',[digest($challenge),now()]));
    $type=$register?'create':'get';
    if(!$job||$job['purpose']!==$type||$job['binding']!==($who['session']??null)||$job['person_id']!==($who['id']??null))denied();
    $hash=verifyCeremony($body,$type,$challenge,$origin);
    $id=$body['id']??'';
    webBytes($id,1023);
    return $db->atomic(function()use($auth,$db,$body,$id,$hash,$register,$rp){
        if($register){
            $who=identity($db,$auth);
            $reader=new CredentialReader(webBytes($body['attestationObject']??null));
            $obj=$reader->read(0,5);
            if(!$reader->done()||($obj['fmt']??null)!=='none'||($obj['attStmt']??null)!==[]||!isset($obj['authData']))denied();
            $key=webAuthData($obj['authData'],$rp,true);
            if(!hash_equals($key['id'],$id)||$db->row('passkey',$id))denied();
            $db->add('passkey',$key+['person_id'=>$who['id'],'made_at'=>now()]);
            journal($db,$who,'system.add_passkey',['ok'=>true],[],[],'Added a passkey');
            return ['ok'=>true];
        }
        $key=$db->row('passkey',$id)??denied();
        if($key['revoked_at']||!hash_equals($key['person_id'],webBytes($body['userHandle']??null,64)))denied();
        $who=personnel($db,$key['person_id']);
        $bytes=webBytes($body['authenticatorData']??null,4096);$data=webAuthData($bytes,$rp,false);
        if($data['backup']!==$key['backup']||(($data['counter']||$key['counter'])&&$data['counter']<=$key['counter']))denied();
        if(openssl_verify($bytes.$hash,webBytes($body['signature']??null,256),$key['public_key'],OPENSSL_ALGO_SHA256)!==1)denied();
        $db->update('passkey',$id,['counter'=>$data['counter']]);
        journal($db,$who,'system.sign_in',['ok'=>true],[],[],'Signed in with a passkey');
        return sessionFor($db,$who['id'],!empty($body['shared']));
    });
}

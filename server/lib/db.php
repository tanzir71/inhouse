<?php
declare(strict_types=1);
namespace Inhouse;

use PDO;
use PDOStatement;
use Throwable;

const ROOT=__DIR__.'/../..';
const SERVER=__DIR__.'/..';
const JSON_FLAGS=JSON_THROW_ON_ERROR|JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES;
function encode(mixed $value):string {return json_encode($value,JSON_FLAGS);}
function decode(?string $text,mixed $default=[]):mixed {
    if($text===null||$text==='')return $default;
    return json_decode($text,true,64,JSON_THROW_ON_ERROR);
}
function contract(string $name):array {
    static $cache=[];
    return $cache[$name]??=decode(file_get_contents(ROOT.'/contracts/'.$name.'.json'));
}
function catalog():array {
    static $catalog=null;
    return $catalog??=array_column(contract('actions')['actions'],null,'name');
}
function now(int $offset=0):string{return gmdate('Y-m-d\TH:i:s\Z',time()+$offset);}
function token(int $bytes=32):string {return rtrim(strtr(base64_encode(random_bytes($bytes)),'+/','-_'),'=');}
function digest(string $value):string {return hash('sha256',$value);}
function uid():string {
    $ms=(int)floor(microtime(true)*1000);
    $bits='00';
    foreach(str_split(substr(pack('J',$ms),2).random_bytes(10)) as $byte)$bits.=sprintf('%08b',ord($byte));
    $alphabet='0123456789ABCDEFGHJKMNPQRSTVWXYZ';
    $result='';
    for($i=0;$i<130;$i+=5)$result.=$alphabet[bindec(substr($bits,$i,5))];
    return $result;
}
function fields(array $row,array $keys):array{return array_intersect_key($row,array_flip($keys));}
function fail(string $code,string $say,array $details=[]):never {throw new ActionError(['ok'=>false,'code'=>$code,'say'=>$say]+$details);}
function bad(string $message,?string $field=null):never {fail('bad_input',$message,$field?compact('field'):[]);}
function missing():never {fail('not_found','That record could not be found.');}
function denied(string $say='Your role does not allow this action.'):never {fail('not_allowed',$say,['ask'=>'access.ask']);}
class ActionError extends \RuntimeException {
    public function __construct(public readonly array $answer){parent::__construct($answer['say']);}
}
function identifier(string $name):string {
    if(!preg_match('/^[a-z][a-z0-9_]*$/D',$name))throw new \LogicException('Invalid schema identifier');
    return '"'.$name.'"';
}
final class Database {
    public PDO $pdo;
    public array $secret;
    private int $depth=0;
    public function __construct(public readonly string $data=SERVER.'/data',bool $install=false,?string $file=null){
        $file??=$data.'/inhouse.sqlite';
        if(!$install&&!is_file($file))throw new \RuntimeException('Installation required.');
        $this->secret=require $data.'/secrets.php';
        $this->pdo=new PDO('sqlite:'.$file,null,null,[PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION,PDO::ATTR_DEFAULT_FETCH_MODE=>PDO::FETCH_ASSOC,PDO::ATTR_STRINGIFY_FETCHES=>false]);
        $this->pdo->exec('PRAGMA busy_timeout=10000; PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA trusted_schema=OFF;');
    }
    public function migrate():void {
        if((int)$this->pdo->query('PRAGMA user_version')->fetchColumn()>=1)return;
        $this->atomic(function(){
            $this->pdo->exec(file_get_contents(ROOT.'/contracts/schema.sql'));
            $this->pdo->exec(file_get_contents(__DIR__.'/extensions.sql'));
        });
    }
    public function sql(string $statement,array $args=[]):PDOStatement {
        $s=$this->pdo->prepare($statement);
        foreach($args as $k=>$value){
            $type=match(true){$value===null=>PDO::PARAM_NULL,is_int($value),is_bool($value)=>PDO::PARAM_INT,default=>PDO::PARAM_STR};
            $s->bindValue(is_int($k)?$k+1:$k,$value,$type);
        }
        $s->execute();
        return $s;
    }
    public function all(string $sql,array $args=[]):array {return $this->sql($sql,$args)->fetchAll();}
    public function one(string $sql,array $args=[]):?array {return $this->sql($sql,$args)->fetch()?:null;}
    public function value(string $sql,array $args=[]):mixed {return $this->sql($sql,$args)->fetchColumn();}
    public function row(string $table,string $id,string $pk='id'):?array {
        return $this->one('SELECT * FROM '.identifier($table).' WHERE '.identifier($pk).'=?',[$id]);
    }
    public function add(string $table,array $values):array {
        $keys=implode(',',array_map(__NAMESPACE__.'\identifier',array_keys($values)));
        $bind=implode(',',array_fill(0,count($values),'?'));
        $this->sql('INSERT INTO '.identifier($table)." ($keys) VALUES ($bind)",array_values($values));
        return $values;
    }
    public function update(string $table,string $id,array $values,string $pk='id'):int {
        if(!$values)return 0;
        $pairs=implode(',',array_map(fn($k)=>identifier($k).'=?',array_keys($values)));
        return $this->sql('UPDATE '.identifier($table).' SET '.$pairs.' WHERE '.identifier($pk).'=?',[...array_values($values),$id])->rowCount();
    }
    public function serial(string $name,int $start=1):int {
        return (int)$this->value('INSERT INTO serial(name,number) VALUES(?,?) ON CONFLICT(name) DO UPDATE SET number=number+1 RETURNING number',[$name,$start]);
    }
    public function atomic(callable $fn,bool $discard=false):mixed {
        $n=$this->depth;
        $this->pdo->exec($n?"SAVEPOINT work$n":'BEGIN IMMEDIATE');
        ++$this->depth;
        try{
            $result=$fn();
            if($discard)$this->pdo->exec($n?"ROLLBACK TO work$n":'ROLLBACK');
            if($n)$this->pdo->exec("RELEASE work$n");
            elseif(!$discard)$this->pdo->exec('COMMIT');
            return $result;
        }catch(Throwable $e){
            $this->pdo->exec($n?"ROLLBACK TO work$n; RELEASE work$n":'ROLLBACK');
            throw $e;
        }finally{--$this->depth;}
    }
    public function seal(string $text):string {
        $nonce=random_bytes(SODIUM_CRYPTO_SECRETBOX_NONCEBYTES);
        return base64_encode($nonce.sodium_crypto_secretbox($text,$nonce,base64_decode($this->secret['box'],true)));
    }
    public function open(string $text):string {
        $bytes=base64_decode($text,true);
        $n=SODIUM_CRYPTO_SECRETBOX_NONCEBYTES;
        $plain=sodium_crypto_secretbox_open(substr($bytes,$n),substr($bytes,0,$n),base64_decode($this->secret['box'],true));
        if($plain===false)throw new \RuntimeException('The encrypted record could not be read.');
        return $plain;
    }
    public function hash(string $scope,string $text):string {
        return hash_hmac('sha256',$scope.chr(0).$text,$this->secret['salt']);
    }
    public function setting(string $name,mixed $fallback=null):mixed {
        $v=$this->value('SELECT value FROM setting WHERE name=?',[$name]);
        return $v===false?$fallback:decode($v);
    }
    public function set(string $name,mixed $value):void {
        $this->sql('INSERT INTO setting(name,value) VALUES(?,?) ON CONFLICT(name) DO UPDATE SET value=excluded.value,version=version+1',[$name,encode($value)]);
    }
}

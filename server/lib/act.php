<?php
declare(strict_types=1);
namespace Inhouse;

final class Context {
    public array $action;
    public array $changes=[];
    public ?string $says=null;
    public ?string $waiting=null;
    public ?string $place=null;
    public ?array $checked=null;
    public string $via;
    public int $amount=0;
    public function __construct(public Database $db,public array $who,public string $name,public array $input,public array $options=[],public ?array $approver=null){
        $this->action=catalog()[$name]??denied('There is no rule for that action.');
        $this->via=$options['via']??'page';
        $this->input=validate($this->action['input'],$input);
        if(isAssistant($who,$this->via)){
            insist(can($who,$this->action,null,null,0,$this->via));
            $input=$this->input=resolveNames($this,$this->input);
        }
        $place=$input['hub']??$input['place']??null;
        $this->place=is_string($place)?$place:null;
        $this->guard();
        if($this->action['asks_a_person']&&!$approver&&empty($options['confirm']))$this->waiting??='Review and confirm this action.';
        if(!$approver&&$name==='parcels.add_order'&&isset($who['merchant'])&&isAssistant($who,$this->via))$this->waiting='Review the orders in Connect your shop.';
        if($name==='access.answer'&&isAssistant($who,$this->via))denied('A person must answer this request.');
        if($name==='access.answer'&&empty($options['confirm']))bad('Confirm the decision before submitting it.');
    }
    public function may(string $name,?array $record=null):bool {
        $action=catalog()[$name]??null;
        return $action&&can($this->who,$action,$record,null,0,$this->via)['ok'];
    }
    public function guard(?array $row=null,int $amount=0,?string $place=null):void {
        $place??=$this->place;
        $verdict=can($this->who,$this->action,$row,$place,$amount,$this->via);
        insist($verdict);
        $this->amount=max($this->amount,$amount);
        if($row){
            $this->checked??=$row;
            $this->place??=$row['hub_id']??$row['place_id']??null;
        }
        if($this->approver){
            $allowed=can($this->approver,$this->action,$row,$place,$amount);
            insist($allowed);
            if(!empty($allowed['waiting']))fail('over_limit',$allowed['waiting']);
            return;
        }
        if(isset($verdict['waiting']))$this->waiting=$verdict['waiting'];
        $thresholds=$this->db->setting('two_people_over',[])+contract('roles')['two_people_over'];
        if($amount>($thresholds[$this->name]??PHP_INT_MAX))$this->waiting='Someone else must also approve this.';
    }
    public function version(array $record,?array $visible=null):void {
        $expected=$this->input['seen_version']??$this->options['seen_version']??null;
        if($expected!==null&&(int)$record['version']!==$expected)fail('conflict','This changed while you were working. Choose which lines to keep.',[
            'theirs'=>$visible??fields($record,['id','code','version','name','state']),'yours'=>$this->input['changes']??$this->input,
            'by'=>$record['changed_by']??null,'version'=>$record['version']]);
    }
    public function scope(string $place,?string $merchant=null,?string $rider=null,?string $person=null):array {
        return within($this->who,$this->action,$place,$merchant,$rider,$person);
    }
    public function add(string $table,array $values,string $pk='id'):array {
        if($this->action['kind']==='read')denied();
        $id=$values[$pk]??=uid();
        $this->db->add($table,$values);
        $after=$this->db->row($table,(string)$id,$pk);
        $this->changes[$table.':'.$id]=['table'=>$table,'pk'=>$pk,'id'=>(string)$id,'before'=>null,'after'=>$after];
        return $after;
    }
    public function update(string $table,string $id,array $values,string $pk='id'):array {
        if($this->action['kind']==='read')denied();
        $before=$this->db->row($table,$id,$pk)??missing();
        if(isset($before['version']))$values['version']=$before['version']+1;
        if(array_key_exists('changed_by',$before))$values['changed_by']=$this->who['id'];
        if(array_key_exists('changed_at',$before))$values['changed_at']=now();
        $this->db->update($table,$id,$values,$pk);
        $after=$this->db->row($table,$id,$pk);
        $key=$table.':'.$id;
        if(isset($this->changes[$key]))$before=$this->changes[$key]['before'];
        $this->changes[$key]=compact('id','table','pk','before','after');
        return $after;
    }
    public function shopId(?string $requested=null):string {
        $own=$this->who['merchant']??null;
        if($own&&$requested&&$own!==$requested)missing();
        return $own??$requested??missing();
    }
}
function dispatch(Context $c):mixed {
    if($c->name==='access.answer')return answer($c);
    if($c->name==='access.undo')return undo($c);
    $function=match(explode('.',$c->name,2)[0]){
        'parcels'=>'parcels','access'=>'access','pay'=>'pay','plan'=>'plan','visits'=>'visits','checks'=>'checks',
        default=>denied()
    };
    $handler=__NAMESPACE__.'\\'.$function;
    if(!is_callable($handler))denied('This tool is still in development.');
    return $handler($c);
}
function approval(Context $c):array {
    $db=$c->db;
    $who=$c->who;
    if($c->name==='parcels.add_order'&&isset($who['merchant'])&&isAssistant($who,$c->via))return shopProposal($c);
    if(!$who['id']||isset($who['link'])||isset($who['key']))denied();
    $id=uid();
    $context=['merchant'=>$who['merchant']??null,'via'=>$c->via,'version'=>$c->checked['version']??null,'record'=>$c->checked['id']??null];
    $db->add('approval',['id'=>$id,'action'=>$c->name,'input'=>$db->seal(encode($c->input)),
        'context'=>encode($context),'why'=>$c->options['why']??'','amount'=>$c->amount,'place_id'=>$c->place,
        'asked_by'=>$who['id'],'asked_by_assistant'=>$who['assistant']['id']??null,'asked_at'=>now(),
        'needs_from'=>$c->action['needs'],'second_needed'=>1,'ends_at'=>now(isAssistant($who,$c->via)?900:259200)]);
    return ['ok'=>false,'code'=>'waiting','say'=>$c->waiting,'request'=>$id,'link'=>'#/access/approvals?request='.$id];
}
function answer(Context $c):array {
    $db=$c->db;$input=$c->input;
    $req=$db->row('approval',$input['request'])??missing();
    $c->guard($req);
    if($req['state']!=='waiting'||$req['ends_at']<=now())fail('too_late','That request was already answered or expired.');
    if($req['asked_by']===$c->who['id'])denied('Ask a different person to decide.');
    $meta=decode($req['context']);$result=null;
    if(isset($c->who['merchant']))denied();
    $target=catalog()[$req['action']]??missing();
    $permission=can($c->who,$target,null,$req['place_id'],$req['amount']??0);
    insist($permission);
    if(!empty($permission['waiting']))denied();
    if($input['yes']){
        if(($meta['kind']??'')==='grant'){
            $result=grantRequest($c,$req,$meta);
        }else{
            if(in_array($req['action'],['access.answer','access.undo'],true))denied();
            $auth=['internal_person'=>$req['asked_by']];
            if($req['asked_by_assistant']){
                $key=$db->row('assistant',$req['asked_by_assistant'])??missing();
                $auth=['bearer'=>$key['key_hash']];
            }
            $requester=identity($db,$auth);
            if($requester['id']!==$req['asked_by']||($requester['merchant']??null)!==($meta['merchant']??null))denied();
            $task=new Context($db,$requester,$req['action'],decode($db->open($req['input'])),['confirm'=>true,'seen_version'=>$meta['version'],'via'=>$meta['via']],$c->who);
            $result=dispatch($task);
            if(($task->checked['id']??null)!==$meta['record']||$task->amount!==$req['amount']||($task->checked['version']??null)!==$meta['version'])fail('conflict','The original request has changed. Make another request.');
            journal($db,$c->who,$task->name,['ok'=>true],['why'=>'Approved request '.$req['id']],$task->changes,$task->says);
        }
    }
    $state=$input['yes']?'yes':'no';
    $c->update('approval',$req['id'],['state'=>$state,'answered_by'=>$c->who['id'],'answered_at'=>now(),'note'=>$input['note']??null]);
    return ['decision'=>$state,'result'=>$result];
}
function chargeLimit(Database $db,array $who):void {
    foreach(['key'=>'shop_key','assistant'=>'assistant'] as $name=>$table)if(isset($who[$name])){
        $key=$who[$name];$today=gmdate('Y-m-d');
        $n=$key['last_day']===$today?$key['used']:0;
        if($n>=$key['a_day'])fail('over_limit','This key has reached its daily limit.');
        $db->update($table,$key['id'],['last_day'=>$today,'used'=>$n+1,'last_used_at'=>now()]);
    }
}
function canonical(mixed $data):mixed {
    if(!is_array($data))return $data;
    if(!array_is_list($data))ksort($data);
    return array_map(__NAMESPACE__.'\canonical',$data);
}
function act(Database $db,string $name,array $input,array $auth,array $options=[]):array {
    $dry=($options['dry_run']??false)===true;
    return $db->atomic(function()use($db,$name,$input,$auth,$options,$dry){
        $who=[];$c=null;
        try{
            $who=identity($db,$auth);
            if(in_array($name,contract('roles')['links']['anyone'],true)){
                $who=['id'=>null,'name'=>'Visitor'];
                unset($options['once']);
            }
            $c=new Context($db,$who,$name,$input,$options);
            $once=$options['once']??null;
            $key=null;
            if($once!==null&&!$dry){
                if(!is_string($once)||$once===''||strlen($once)>256)bad('Choose a request key up to 256 characters.');
                $key=$db->hash('once',encode([$who['id'],$auth['link']??null,$auth['bearer']??null,$once]));
                $fingerprint=digest(encode([$name,canonical($c->input)]));
                $old=$db->row('once',$key,'key');
                if($old){
                    if(!hash_equals($old['fingerprint'],$fingerprint))bad('This request key was used for different data.');
                    return decode($db->open($old['answer']));
                }
            }
            if(!$dry&&empty($options['charged']))chargeLimit($db,$who);
            $reply=$db->atomic(function()use($c,$dry){
                $result=dispatch($c);
                if($dry){
                    $changes=array_map(fn($change)=>fields($change,['table','id']),array_values($c->changes));
                    if(is_array($result))unset($result['secret'],$result['token'],$result['link']);
                    return ['ok'=>true,'result'=>['preview'=>$result,'changes'=>$changes,'waiting'=>$c->waiting]];
                }
                if($c->waiting){
                    if($c->name==='parcels.add_order')$c->options['quote']=orderQuote($result);
                    throw new Waiting();
                }
                return ['ok'=>true,'result'=>$result];
            },$dry);
            if($dry)return $reply;
        }catch(Waiting $e){
            $c->changes=[];
            $reply=approval($c);
        }catch(ActionError $e){
            $reply=$e->answer;
            if($dry)return $reply;
            if($reply['code']==='conflict'&&isset($who['link'])&&in_array($name,['parcels.record_try','visits.save_visit','plan.save_count'],true)){
                $review=uid();
                $data=['saved'=>$reply['theirs']??['note'=>$reply['say']],'phone'=>$input,'version'=>$options['seen_version']??null];
                $db->add('edit_conflict',['id'=>$review,'action'=>$name,'who'=>$who['id']??'Link','payload'=>$db->seal(encode($data)),'at'=>now()]);
                $reply=['ok'=>false,'code'=>'conflict','review'=>$review,'say'=>'Both versions saved for review in the Log.'];
            }
            if($c)$c->changes=[];
        }catch(\DomainException $e){
            $reply=['ok'=>false,'code'=>'bad_input','say'=>$e->getMessage()];
            if($dry)return $reply;
            if($c)$c->changes=[];
        }catch(\Throwable $e){
            error_log('Action '.$name.' stopped in '.basename($e->getFile()).' line '.$e->getLine().' ('.get_class($e).')');
            $reply=['ok'=>false,'code'=>'failed','say'=>'Nothing changed. Check the details and try again.'];
            if($dry)return $reply;
            if($c)$c->changes=[];
        }
        $reply=journal($db,$who,$name,$reply,$options+['place'=>$c?->place],$c?->changes??[],$c?->says);
        if(isset($key)&&($reply['ok']||isset($reply['review'])||($reply['code']??null)==='waiting')&&!isset($who['link']['proof_only'])){
            $saved=$reply;
            if(is_array($saved['result']??null))unset($saved['result']['secret']);
            if(!in_array($name,['parcels.open_with_code','parcels.make_links','pay.payout_file'],true)&&$c->action['kind']!=='read'){
                $db->add('once',['key'=>$key,'action'=>$name,'person_id'=>$who['id'],'at'=>now(),'answer'=>$db->seal(encode($saved)),'fingerprint'=>$fingerprint]);
            }
        }
        return $reply;
    },$dry);
}
final class Waiting extends \RuntimeException {}

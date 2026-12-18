import {capture} from '../pages/capture.mjs'
export async function privateVisit(browser,base,php){
  const init=String.raw`namespace Inhouse;
    require 'server/lib/bootstrap.php';
    $db=new Database('server/data');
    $owner=['internal_person'=>$db->setting('owner')];
    function invoke($name,$input){
      global $db,$owner;
      $res=act($db,'visits.'.$name,$input,$owner,['confirm'=>true]);
      if(!$res['ok'])throw new \RuntimeException($name.' '.$res['say']);
      return $res['result'];
    }
  `
  const link=php(['-r',init+String.raw`
    $id=uid();
    $db->add('person',['id'=>$id,'company_id'=>company($db)['id'],'name'=>'Field Worker','phone'=>'+254712555416','state'=>'active']);
    $db->add('grant_',['id'=>uid(),'person_id'=>$id,'role_id'=>'field_person','place_id'=>$db->setting('default_place'),'given_at'=>now()]);
    $shop=invoke('add_shop',['name'=>'Example shop','address'=>'Example Street','area'=>'West','place'=>['lat'=>-1.288,'lng'=>36.78,'accuracy_m'=>10],'kind'=>'retail'])['id'];
    $steps=invoke('draft_steps',['name'=>'Stock review','steps'=>[
      ['id'=>'display','type'=>'photo','label'=>'Display','must'=>true],
      ['id'=>'strips','type'=>'number','label'=>'Strip count','must'=>true]]]);
    invoke('publish',['kind'=>$steps['kind'],'version'=>$steps['number'],'from'=>payDate($db)]);
    $route=invoke('change_route',['route'=>'new','area'=>'West','name'=>'West route','person'=>$id,'shops'=>[$shop]])['id'];
    echo invoke('send_route',compact('route'))['link'];
  `])
  return capture(browser,base,link,()=>JSON.parse(php(['-r',init+String.raw`
      $r=invoke('find_photos',[])[0];
      invoke('review_photo',['photo'=>$r['id'],'marks'=>$r['marks'],'result'=>'fix_count']);
      echo encode([$r['counted'],count($r['marks']),invoke('find_photos',[])[0]['counted'],(int)$db->value("SELECT count(*) FROM file WHERE purpose='visit'")]);
    `])))
}

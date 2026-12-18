import {verifyClients} from '../pages/permission-clients.mjs'
import path from 'node:path'
export async function testClients(base,folder,php){
  const credentials=JSON.parse(php(['-r',String.raw`namespace Inhouse;
    require 'server/lib/bootstrap.php';
    $db=new Database('server/data');
    $owner=$db->setting('owner');
    $res=act($db,'access.connect_app',['name'=>'Permission tests','actions'=>['parcels.list_orders','pay.approve_run']],['internal_person'=>$owner],['confirm'=>true]);
    if(!$res['ok'])exit(1);
    echo encode(['person'=>$owner]+$res['result']);`]))
  const cert=path.join(folder,'test.pem')
  return verifyClients(base,folder,credentials,()=>php(['-r',String.raw`namespace Inhouse;require 'server/lib/bootstrap.php';$db=new Database('server/data');
        $r=act($db,'access.stop_app',['app'=>$argv[1]],['internal_person'=>$db->setting('owner')],['confirm'=>true]);if(!$r['ok'])exit(1);`,credentials.id]),[
      ['PHP','php',['-d','curl.cainfo='+cert,'-r',String.raw`namespace InhouseClient; require 'clients/inhouse.php'; $p=getenv('INHOUSE_PERSON');echo json_encode([can($p,'parcels.list_orders'),can($p,'pay.approve_run',['record'=>['made_by'=>$p]])]);`]],
  ])
}

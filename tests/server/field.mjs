import assert from 'node:assert/strict'
import fs from 'node:fs'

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
  const context=await browser.newContext({viewport:{width:375,height:700},permissions:['geolocation'],geolocation:{latitude:-1.288,longitude:36.78,accuracy:8}})
  const page=await context.newPage()
  const issues=[]
  page.on('pageerror',e=>issues.push(e.message))
  page.on('response',async res=>{
    if(!res.url().includes('/api/')||res.request().method()!=='POST')return
    const answer=await res.json().catch(()=>null)
    if(!answer?.ok)issues.push([res.status(),answer?.say])
  })
  try{
    page.setDefaultTimeout(9500)
    const button=name=>page.getByRole('button',{name,exact:true})
    // Exercise capture, compression and upload using a stream from the example shop, without a device.
    await page.addInitScript(data=>{
      navigator.mediaDevices.getUserMedia=async()=>{
        const source=new Image()
        source.src='data:image/jpeg;base64,'+data
        await source.decode()
        const canvas=document.createElement('canvas')
        canvas.width=source.width;canvas.height=source.height
        const stream=canvas.captureStream(10)
        setTimeout(()=>canvas.getContext('2d').drawImage(source,0,0),40)
        return stream
      }
    },fs.readFileSync('app/demo/photos/photo-01.jpg').toString('base64'))
    await page.goto(base+'#/v/'+link)
    await button('Start Example shop').click()
    await button('Next').click()
    await button('Take Display').click()
    await page.waitForFunction(()=>document.querySelector('video')?.videoWidth>0)
    await button('Take photo').click()
    await page.locator('.photo-marks img').waitFor()
    await page.locator('.photo-marks img').click({position:{x:100,y:100}})
    await page.locator('[aria-label="What to mark"]').selectOption('Rival strips')
    await page.locator('.photo-marks img').click({position:{x:48,y:110}})
    await page.locator('#count-strips').fill('15')
    await button('Looks right, save visit').click()
    await page.getByRole('heading',{name:'0 waiting'}).waitFor()
    assert.deepEqual(issues,[])
    const saved=JSON.parse(php(['-r',init+String.raw`
      $r=invoke('find_photos',[])[0];
      invoke('review_photo',['photo'=>$r['id'],'marks'=>$r['marks'],'result'=>'fix_count']);
      echo encode([$r['counted'],count($r['marks']),invoke('find_photos',[])[0]['counted'],(int)$db->value("SELECT count(*) FROM file WHERE purpose='visit'")]);
    `]))
    assert.deepEqual(saved,[15,2,1,1])
  }catch(error){
    error.message=error.message.replaceAll(link,'[private]')+' '+JSON.stringify([issues,(await page.locator('body').innerText()).slice(-340)])
    throw error
  }finally{await context.close()}
}

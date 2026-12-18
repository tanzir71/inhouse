<?php
declare(strict_types=1);
namespace Inhouse;

if(!is_dir($data))mkdir($data,0700,true);
if(!is_file($data.'/setup-code.txt'))writePrivate($data.'/setup-code.txt',token(24));
$plan=installationPlan($data);$answer=null;
if($_SERVER['REQUEST_METHOD']==='POST'){
    if(!hash_equals(trim(file_get_contents($data.'/setup-code.txt')),trim((string)($_POST['code']??''))))denied('Use the setup code in the private data folder.');
    $answer=install($data,$_POST);
    if(is_file($data.'/installed'))unlink($data.'/setup-code.txt');
}
header('Content-Type: text/html; charset=utf-8');
?>
<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Set up your workspace</title>
<style>
body{font:15px/1.5 system-ui,sans-serif;max-width:620px;padding:40px 20px;margin:auto;color:#1c1f23}h1{font-size:25px}h2{font-size:18px;margin-top:26px}
label{display:block;margin:14px 0}input,select,button,code{font:inherit;padding:9px;border:1px solid #d9dddf;border-radius:5px}
input:not([type=checkbox]){width:100%;box-sizing:border-box}button{background:#17191c;color:white}code{display:block;background:#f7f8f8}
</style></head><body>
<?php if($answer): ?>
<h1>Your workspace is installed</h1>
<?php if(isset($answer['starter_password'])): ?><p>Save this starter password now. It will only appear once. Choose a new password at sign-in.</p>
<code><?=htmlspecialchars($answer['starter_password'],ENT_QUOTES,'UTF-8')?></code><?php endif ?>
<p><a href="./#/sign-in">Sign in as the owner</a> and run the system check before adding real information.</p>
<?php else: ?>
<h1>Set up your workspace</h1>
<h2>1. Check this host</h2>
<?php foreach($plan['requirements'] as $name=>$ok): ?><div><?=htmlspecialchars($name)?> · <?=$ok?'Available':'Missing'?></div><?php endforeach ?>
<p>Use your host’s file manager to read server/data/setup-code.txt. Keep it private. Setup locks after installation.</p>
<form method="post"><label>Setup code<input type="password" autocomplete="off" required name="code"></label>
<h2>2. Name the business and owner</h2>
<label>Company<input name="company" required></label><label>Owner<input name="owner" required></label>
<label>Public address<input name="url" type="url" placeholder="https://courier.example/" required></label>
<label>Owner phone with country code<input name="phone" type="tel" placeholder="+254…" required></label>
<label>Country<input name="country" value="Kenya" required></label><label>Currency<input name="currency" value="KES" required></label>
<label>Time zone<input name="zone" value="Africa/Nairobi" required></label><label>First workplace<input name="place" required></label>
<h2>3. Choose tools and install</h2>
<label>Starting setup<select name="setup"><option value="">Choose individual tools below</option>
<?php foreach(setupChoices() as $preset): ?><option value="<?=htmlspecialchars($preset['id'])?>"><?=htmlspecialchars($preset['name'])?></option><?php endforeach ?>
</select></label>
<p>Each preset chooses the tools, terms and starting rules. Only use the boxes below for a custom selection.</p>
<?php foreach(['parcels','pay','visits','plan','checks','access'] as $tool): ?><label><input type="checkbox" name="tools[]" value="<?=$tool?>" <?=in_array($tool,['parcels','access'])?'checked':''?>> <?=ucfirst($tool)?></label><?php endforeach ?>
<p>Creates a private database, encryption keys and the first owner. Use made-up records until the check passes.</p>
<button type="submit">Install workspace</button></form>
<?php endif ?></body></html>

export function pages({status,write}){
  write('index.html',`<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${status.name} | Open source operations tools</title>
<link rel="stylesheet" href="fonts/fonts.css">
<style>body{margin:0;background:#f3f4f4;color:#1c1f23;font:14px/21px "Anek Latin",sans-serif}main{margin:auto;max-width:680px;padding:10vh 20px}h1{font:600 38px/43px "Anek Latin",sans-serif;letter-spacing:-.02em}a{color:#1d4f91}</style>
<main><b>${status.name}</b><h1>Bring your operations in&#8209;house</h1>
<p>Six open source tools for firms that move goods, send people out and settle money.</p>
<p>Being built in the open. Parcels comes first.</p>
<a href="https://github.com/${status.repo}">Follow the build on GitHub</a></main></html>`)
}

import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
test('PHP action journey with a new database',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'inhouse-test-'))
  try{
    const result=spawnSync('php',['tests/server/journey.php',path.join(dir,'data')],{encoding:'utf8'})
    assert.equal(result.status,0,result.stderr)
  }finally{fs.rmSync(dir,{force:true,recursive:true,maxRetries:4})}
})

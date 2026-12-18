import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {execFileSync} from 'node:child_process'
import {rules} from '../../app/rules/index.js'
import {can} from '../../app/core/can.js'
const load=name=>JSON.parse(fs.readFileSync('contracts/'+name+'.json','utf8'))
const roles=load('roles'),actions=load('actions').actions,examples=load('examples').cases
const js=rules(load('rules'),roles)
const php=JSON.parse(execFileSync('php',['tests/server/contracts.php'],{encoding:'utf8'}))
for(const [name,cases] of Object.entries(examples)){
  test(name+' · '+cases.length+' cases in both engines',()=>{
    for(const [i,{given,expect}] of cases.entries()){
      for(const [engine,output] of [['JS',js[name](name==='statement_line'?{...given,...load('rules').statement_example_details[given.order]}:given)],['PHP',php.results[name][i]]]){
        assert.deepEqual(output,expect,engine+' '+name+' #'+(i+1))
      }
    }
  })
}
test('Every role and action pair in both stores',()=>{
  assert.equal(new Set(actions.map(a=>a.name)).size,actions.length)
  for(const role of roles.roles){
    const person={id:'a',company:'example',grants:[{role:role.id,places:['here']}]}
    for(const action of actions){
      const allowed=role.can.includes(action.needs)||roles.links.anyone.includes(action.name)
      const label=role.id+' '+action.name
      assert.equal(can(roles,person,action,{place:'here'}).ok,allowed,label)
      assert.equal(php.rights[role.id][action.name],allowed,'PHP '+label)
      if(role.where==='own'&&action.places!=='anyone')assert.equal(can(roles,person,action,{place:'elsewhere'}).ok,false,label)
      if(action.places!=='anyone')assert.equal(can(roles,{...person,active:false},action).ok,false,label)
    }
  }
})

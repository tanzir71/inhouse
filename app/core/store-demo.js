import {demoTime} from './clock.js'

function fresh(seed){
  return {now:demoTime,log:[],receipts:{},approvals:{},sequence:0,...structuredClone(seed)}
}
export class DemoStore{
  constructor(seed){
    this.seed=seed
    this.database=new Promise((resolve,reject)=>{
      const request=indexedDB.open(location.pathname.includes('/trial/')?'inhouse-trial:'+location.pathname:'inhouse-demo',1)
      request.onupgradeneeded=()=>request.result.createObjectStore('state')
      request.onsuccess=()=>resolve(request.result)
      request.onerror=()=>reject(request.error)
    })
    this.channel=typeof BroadcastChannel!=='undefined'?new BroadcastChannel('inhouse-demo'):null
  }
  // Keep read, decision, effects, receipt and log in one IDB transaction across tabs.
  async transaction(change,{readOnly=false,logOnly=false}={}){
    const db=await this.database
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('state',readOnly?'readonly':'readwrite')
      const object=tx.objectStore('state')
      const key='revision-'+this.seed.revision
      const history=object.get(key+'-history')
      const request=object.get(key)
      let reply,err
      request.onsuccess=()=>{
        try{
          const state=request.result??(logOnly||readOnly?{...this.seed,log:[...(this.seed.log??[])],receipts:{},approvals:this.seed.approvals??{},sequence:this.seed.sequence??0}:fresh(this.seed))
          if(history.result)Object.assign(state,history.result)
          if((state.contentVersion??0)<this.seed.contentVersion){
            for(const [table,records] of Object.entries(this.seed.tables)){
              const current=state.tables[table]??=[]
              const known=new Set(current.map(row=>row.id))
              for(const row of records)if(!known.has(row.id))current.push(structuredClone(row))
            }
            state.directory=this.seed.directory
            if((state.contentVersion??0)<9){
              state.approvals={...this.seed.approvals,...state.approvals}
              for(const p of state.tables.person){
                const seed=this.seed.tables.person.find(r=>r.id===p.id)
                if(!seed)continue
                p.phone??=seed.phone
                p.grants.forEach((g,j)=>{g.id??=p.id+'-grant-'+j})
              }
            }
            if((state.contentVersion??0)<6){
              const link=state.tables.links?.find(l=>l.id==='example-visit')
              if(link)link.person_id='jomar'
              const liza=state.tables.person?.find(p=>p.id==='liza')
              if(liza)liza.name='Liza Cruz'
            }
            if((state.contentVersion??0)<10){
              const depot=state.tables.place?.find(p=>p.id==='cebu'&&p.company==='rosa')
              if(depot){depot.lat??=10.329;depot.lng??=123.932}
            }
            if((state.contentVersion??0)<11){
              const request=state.approvals?.['send-runs']
              if(request?.state==='waiting')request.scope=this.seed.approvals?.['send-runs']?.scope
              const run=state.tables.run?.find(r=>r.id==='R-119'&&r.version===1&&r.state==='planned'&&r.rider==='faithnjeri')
              const planned=this.seed.tables.run?.find(r=>r.id==='R-119')
              const rider=state.tables.rider?.find(r=>r.id===planned?.rider&&r.version===1&&r.work==='Free')
              if(run&&rider){
                const assignment={rider:rider.id,rider_name:rider.name}
                Object.assign(run,assignment)
                rider.work=run.id+', ready'
                for(const p of state.tables.parcel??[])if(p.run===run.id&&p.rider==='faithnjeri')Object.assign(p,assignment)
              }
            }
            state.contentVersion=this.seed.contentVersion
          }
          reply=change(state)
          if(reply?.then)throw Error('Changes must finish inside the transaction.')
          if(!readOnly){
            if(logOnly)object.put({sequence:state.sequence,log:state.log},key+'-history')
            else{object.put(state,key);object.delete(key+'-history')}
          }
        }catch(e){err=e;tx.abort()}
      }
      tx.oncomplete=()=>{if(!readOnly)this.channel?.postMessage('changed');resolve(reply)}
      tx.onabort=()=>reject(err??tx.error)
    })
  }
  async clearAll(){
    const db=await this.database
    await new Promise((resolve,reject)=>{
      const tx=db.transaction('state','readwrite')
      tx.objectStore('state').clear()
      tx.oncomplete=resolve
      tx.onabort=()=>reject(tx.error)
    })
  }
  async reset(){
    const db=await this.database
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('state','readwrite')
      tx.objectStore('state').clear()
      tx.oncomplete=()=>{this.channel?.postMessage('reset');resolve()}
      tx.onabort=()=>reject(tx.error)
    })
  }
}

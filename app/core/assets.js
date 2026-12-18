// Only static data is safe to retry. Never replay an action or a file upload.
export async function readAsset(path){
  for(let attempt=0;attempt<3;attempt++){
    let response
    try{
      response=await fetch(path,{referrerPolicy:'no-referrer',cache:attempt?'reload':'default'})
      if(response.ok)return await response.json()
    }catch(error){
      if(attempt===2||!navigator.onLine)throw error
    }
    if(response&&!response.ok&&![408,500,502,503,504].includes(response.status))break
    if(attempt<2)await new Promise(done=>setTimeout(done,attempt?600:200))
  }
  throw Error('Could not load '+path)
}

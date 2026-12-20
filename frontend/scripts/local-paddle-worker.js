const paddleStages = {
  opencv:'PADDLE_OPENCV_INIT',ortRuntime:'PADDLE_ORT_RUNTIME',models:'PADDLE_MODEL_LOAD',
  ortSessions:'PADDLE_ORT_SESSIONS',preprocess:'PADDLE_PREPROCESS',inference:'PADDLE_INFERENCE',
  result:'PADDLE_RESULT',close:'PADDLE_DISPOSE',
}
let instance=null,active=null
let assetMode=null
function paddleAsset(path){
 const url=new URL(path,self.location.origin)
 if(assetMode)url.searchParams.set('ocr-v344',assetMode)
 return url.href
}
async function release(){
 const previous=instance
 instance=null
 if(previous)await previous.dispose()
}

async function paddleStage(stage,operation){
 const started=performance.now()
 self.postMessage({id:active.id,kind:'paddle-stage',phase:stage,timing:active.timing})
 try{return await operation()}
 catch(error){if(!active.failure)active.failure=paddleStages[stage];throw error}
 finally{active.timing[stage+'Ms']=(active.timing[stage+'Ms']??0)+performance.now()-started}
}

function rgbaToMat(cv,source){
 if(!source||!Number.isSafeInteger(source.width)||!Number.isSafeInteger(source.height)||
     source.width<1||source.height<1||source.width>1800||source.height>1800||
     !(source.rgba instanceof ArrayBuffer)||source.rgba.byteLength!==source.width*source.height*4){
   throw Error('Invalid local pixel buffer')
 }
 const mat=cv.matFromArray(source.height,source.width,cv.CV_8UC4,new Uint8ClampedArray(source.rgba))
 return {width:source.width,height:source.height,mat,dispose:()=>mat.delete()}
}

self.onmessage=async({data})=>{
 if(active||!Number.isSafeInteger(data?.id)||!['open','read','close'].includes(data.operation))return
 active={id:data.id,timing:{},failure:null}
 let lines
 const expected=data.operation
 try{
   if(expected==='open'){
     if(instance)throw Error('Worker already opened')
     assetMode=['cache','load'].includes(data.assetMode)?data.assetMode:null
     const options=structuredClone(LOCAL_PADDLE_OPTIONS)
     options.ortOptions.wasmPaths={
       mjs:paddleAsset('/ocr-assets/ort/ort-wasm-simd-threaded.mjs'),
       wasm:paddleAsset('/ocr-assets/ort/ort-wasm-simd-threaded.wasm'),
     }
     for(const asset of Object.values(options.pipelineConfig.assets))asset.url=paddleAsset(asset.url)
     instance=new OcrPipelineRunner({...options,ensureServedFromHttp,sourceToMat:rgbaToMat})
     await instance.initialize()
   }else if(expected==='read'){
     if(!instance)throw Error('Worker not initialized')
     const results=await instance.predict(data.image)
     lines=await paddleStage('result',()=>{
       if(!Array.isArray(results)||!results[0]||!Array.isArray(results[0].items))throw Error('Result missing')
       return results[0]
     })
   }else if(instance){
     await paddleStage('close',release)
   }
   self.postMessage({id:data.id,ok:true,timing:active.timing,result:lines})
 }catch{
   if(expected!=='close')await release().catch(()=>{})
   self.postMessage({id:data.id,ok:false,timing:active.timing,code:active.failure??
     (expected==='open'?'PADDLE_WORKER_OPEN':expected==='read'?'PADDLE_RESULT':'PADDLE_DISPOSE')})
 }finally{
   if(data.image?.rgba instanceof ArrayBuffer)new Uint8Array(data.image.rgba).fill(0)
   active=null
 }
}
self.postMessage({kind:'paddle-ready'})

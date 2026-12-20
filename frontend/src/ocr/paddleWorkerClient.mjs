import {regroup} from './geometry'

export const paddleFailureCodes=new Set(['PADDLE_WORKER_CREATE','PADDLE_WORKER_SCRIPT','PADDLE_WORKER_OPEN',
 'PADDLE_OPENCV_INIT','PADDLE_ORT_RUNTIME','PADDLE_ORT_SESSIONS','PADDLE_MODEL_LOAD','PADDLE_DECODE',
 'PADDLE_PREPROCESS','PADDLE_INFERENCE','PADDLE_RESULT','PADDLE_TIMEOUT','PADDLE_DISPOSE'])
const phaseCodes={opencv:'PADDLE_OPENCV_INIT',ortRuntime:'PADDLE_ORT_RUNTIME',ortWasm:'PADDLE_ORT_RUNTIME',
 models:'PADDLE_MODEL_LOAD',ortSessions:'PADDLE_ORT_SESSIONS',detSession:'PADDLE_ORT_SESSIONS',recSession:'PADDLE_ORT_SESSIONS',
 preprocess:'PADDLE_PREPROCESS',inference:'PADDLE_INFERENCE',result:'PADDLE_RESULT',close:'PADDLE_DISPOSE',
 detRelease:'PADDLE_DISPOSE',recRelease:'PADDLE_DISPOSE'}
const safeStageKeys=new Set(['workerCreateMs','workerReadyMs','opencvMs','ortRuntimeMs','ortWasmMs','modelsMs','ortSessionsMs',
 'detSessionMs','recSessionMs','detReleaseMs','recReleaseMs','failedCleanupAcknowledged','closeMs',
 'decodeMs','preprocessMs','inferenceMs','resultMs','resultTransportMs'])
const numbers=object=>Object.fromEntries(Object.entries(object??{}).filter(([key,value])=>
 safeStageKeys.has(key)&&Number.isFinite(value)&&value>=0).map(([key,value])=>['paddle'+key[0].toUpperCase()+key.slice(1),Math.round(value)]))
const sources=new Set(['worker-response','worker-error-event','worker-messageerror','deadline','controller-changed',
 'worker-construction','post-message','client'])
const reasons=new Set(['allocation-reported','exception'])
function failureDiagnostic(failure){
 const phase=Object.hasOwn(phaseCodes,failure?.phase)?failure.phase:null
 return {phase,source:sources.has(failure?.source)?failure.source:'client',
  reason:failure?.source==='worker-response'&&reasons.has(failure.reason)?failure.reason:null}
}
export class PaddleStageError extends Error{
 constructor(code,timing={},failure){
  super(paddleFailureCodes.has(code)?code:'PADDLE_RESULT')
  this.code=this.message
  this.timing=numbers(timing)
  this.failure=failureDiagnostic(failure)
 }
}

async function pixels(image,signal){
 const start=performance.now()
 let bitmap,canvas
 try{
   signal.throwIfAborted()
   bitmap=await createImageBitmap(image)
   signal.throwIfAborted()
   if(bitmap.width>1800||bitmap.height>1800||!bitmap.width||!bitmap.height)throw Error('Bad size')
   canvas=document.createElement('canvas')
   canvas.width=bitmap.width;canvas.height=bitmap.height
   const ctx=canvas.getContext('2d',{alpha:false,willReadFrequently:true})
   if(!ctx)throw Error('No 2D context')
   ctx.drawImage(bitmap,0,0)
   const rgba=ctx.getImageData(0,0,canvas.width,canvas.height).data.buffer
   return {width:canvas.width,height:canvas.height,rgba}
 }catch{signal.throwIfAborted();throw new PaddleStageError('PADDLE_DECODE',{decodeMs:performance.now()-start})}
 finally{bitmap?.close();if(canvas)canvas.width=canvas.height=0}
}

let activeWorker=false
export async function openPaddle(signal,base){
 if(activeWorker)throw new PaddleStageError('PADDLE_WORKER_OPEN')

 signal.throwIfAborted()
 let worker,closed=false,id=0
 const controller=navigator.serviceWorker?.controller
 if(!controller)throw new PaddleStageError('PADDLE_WORKER_OPEN')
 const t0=performance.now()
 try{
   const path=base.replace('/ocr-assets/','/ocr-assets/cache/')+'paddle/worker.js'
   worker=new Worker(path,{type:'module'})
   activeWorker=true
 }
 catch{throw new PaddleStageError('PADDLE_WORKER_CREATE',{workerCreateMs:performance.now()-t0},{source:'worker-construction'})}
 const creation={workerCreateMs:performance.now()-t0}
 function terminate(){
  if(closed)return
  closed=true;signal.removeEventListener('abort',terminate)
  navigator.serviceWorker.removeEventListener('controllerchange',ownershipChanged)
  try{worker.terminate()}finally{activeWorker=false}
 }
 function ownershipChanged(){if(navigator.serviceWorker.controller!==controller)terminate()}
 signal.addEventListener('abort',terminate,{once:true})
 navigator.serviceWorker.addEventListener('controllerchange',ownershipChanged)
 function exchange({accept,message,transfer=[],timeout=30000,timing={}}){
   return new Promise((resolve,reject)=>{
     if(closed||signal.aborted){reject(signal.reason??new PaddleStageError('PADDLE_WORKER_SCRIPT',timing));return}
     const start=performance.now()
     let phase,phaseAt,lastTiming={},finished=false
     const timer=setTimeout(()=>{
       const elapsed=performance.now()
       const current=phase?{[phase+'Ms']:(lastTiming[phase+'Ms']??0)+elapsed-phaseAt}:{[message?'resultTransportMs':'workerReadyMs']:elapsed-start}
       finish(new PaddleStageError(phaseCodes[phase]??'PADDLE_TIMEOUT',{...timing,...lastTiming,...current},{phase,source:'deadline'}))
     },timeout)
     function finish(error,data){
       if(finished)return
       finished=true
       clearTimeout(timer);worker.removeEventListener('message',receive)
       worker.removeEventListener('error',workerError)
       worker.removeEventListener('messageerror',messageError)
       signal.removeEventListener('abort',cancelled)
       navigator.serviceWorker.removeEventListener('controllerchange',lostController)
       if(error)reject(error);else resolve(data)
     }
     function lostController(){
       if(navigator.serviceWorker.controller!==controller)finish(new PaddleStageError('PADDLE_WORKER_OPEN',timing,{phase,source:'controller-changed'}))
     }
     function cancelled(){finish(signal.reason??new DOMException('Cancelled','AbortError'))}
     function workerError(){failed('worker-error-event')}
     function messageError(){failed('worker-messageerror')}
     function failed(source){
       const elapsed=performance.now()
       const current=phase?{[phase+'Ms']:(lastTiming[phase+'Ms']??0)+elapsed-phaseAt}:{}
       finish(new PaddleStageError(phaseCodes[phase]??(message?'PADDLE_RESULT':'PADDLE_WORKER_SCRIPT'),
         {...timing,...lastTiming,...current},{phase,source}))
     }
     function receive({data}){
       if(!accept(data))return
       if(data.kind==='paddle-stage'){
         if(Object.hasOwn(phaseCodes,data.phase)){phase=data.phase;phaseAt=performance.now();lastTiming=data.timing??{}}
         return
       }
       if(data.ok===false){
         finish(new PaddleStageError(data.code,{...timing,...data.timing},
           {phase:data.phase??phase,source:'worker-response',reason:data.reason}))
         return
       }
       finish(null,data)
     }
     worker.addEventListener('message',receive)
     worker.addEventListener('error',workerError)
     worker.addEventListener('messageerror',messageError)
     signal.addEventListener('abort',cancelled,{once:true})
     navigator.serviceWorker.addEventListener('controllerchange',lostController)
     if(message)try{worker.postMessage(message,transfer)}catch{failed('post-message')}
   })
 }
 const request=(operation,timing,image,timeout)=>{
   const next=++id
   return exchange({accept:result=>result?.id===next,message:{id:next,operation,image},
      timing,transfer:image?[image.rgba]:[],timeout})
 }
 try{
   await exchange({accept:message=>message?.kind==='paddle-ready',timeout:15000,timing:creation})
   const startup={...creation,workerReadyMs:performance.now()-t0}
   const opened=await request('open',startup,undefined,25000)
   let closing
   return {
     startup:numbers({...startup,...opened.timing}),
     async read(image,onTiming){
       const at=performance.now()
       const input=await pixels(image,signal)
       const stage={decodeMs:performance.now()-at}
       const transferredAt=performance.now()
       let reply
       try { reply=await request('read',stage,input) }
       catch(error) { terminate(); throw error }
       finally { if(input.rgba.byteLength)new Uint8Array(input.rgba).fill(0) }
       stage.resultTransportMs=Math.max(0,performance.now()-transferredAt-Object.values(reply.timing??{}).reduce((sum,n)=>sum+n,0))
       try{
         const result=reply.result
         const slopes=result.items.flatMap(({poly})=>{
           const dx=poly[1][0]-poly[0][0]
           return dx>=22?[(poly[1][1]-poly[0][1])/dx]:[]
         }).sort((a,b)=>a-b)
         const slope=slopes[Math.floor(slopes.length/2)]??0
         const {width,height}=result.image
         const started=performance.now()
         const lines=regroup(result.items.map(({text,score,poly})=>{
           const xs=poly.map(point=>point[0]),ys=poly.map(point=>point[1])
           const x=Math.min(...xs),y=Math.min(...ys)
           return {text,score,x:x/width,y:y/height,w:(Math.max(...xs)-x)/width,h:(Math.max(...ys)-y)/height}
         }),Math.abs(slope)<.3?slope*width/height:0)
         onTiming?.(numbers({...stage,...reply.timing,resultMs:(reply.timing?.resultMs??0)+performance.now()-started}))
         return lines
       }catch{throw new PaddleStageError('PADDLE_RESULT',{...stage,...reply.timing})}
     },
     close(onTiming){
       return closing??=(async()=>{
         if(closed)return
         const at=performance.now()
         let acknowledged=false
         try{
           const reply=await request('close',{},undefined,450)
           acknowledged=true
           onTiming?.(numbers(reply.timing))
         }catch(error){
           onTiming?.(error instanceof PaddleStageError?error.timing:{})
         }finally{
           terminate()
           onTiming?.({paddleCloseAck:Number(acknowledged),paddleCloseWaitMs:Math.round(performance.now()-at)})
         }
       })()
     },
   }
 }catch(error){terminate();throw error}
}

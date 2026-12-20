import { isolatePaddleSessionStartup } from './isolatePaddleSessionStartup.mjs'
import { hardenPaddleWorker } from './hardenPaddleWorker.mjs'
import {createRequire} from 'node:module'
import {readFile,readdir} from 'node:fs/promises'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {createHash} from 'node:crypto'

export async function preparePaddleRuntime(frontend){
 const require=createRequire(resolve(frontend,'package.json'))
 const sdk=resolve(frontend,'node_modules/@paddleocr/paddleocr-js')
 const packageJson=JSON.parse(await readFile(resolve(sdk,'package.json'),'utf8'))
 if(packageJson.version!=='0.4.2')throw Error('Review Paddle runtime adapter against new SDK')
 const configSource=await readFile(resolve(sdk,'dist/index.mjs'),'utf8')
 const importFor=name=>JSON.stringify(pathToFileURL(require.resolve(name)).href)
 // Run the published pure options resolver with fixed local assets. OpenCV is
 // never called by this resolver and is excluded from the build-time evaluation.
 const pure=configSource.replace('"js-yaml"',()=>importFor('js-yaml'))
   .replace('"clipper-lib"',()=>importFor('clipper-lib'))
   .replace('import cvModule from "@techstark/opencv-js";','const cvModule=undefined;')
 const sdkConfig=await import('data:text/javascript;base64,'+Buffer.from(pure+'\nexport {resolvePaddleOCROptions};').toString('base64'))
 const options=sdkConfig.resolvePaddleOCROptions({
   textDetectionModelName:'PP-OCRv6_tiny_det',textRecognitionModelName:'PP-OCRv6_tiny_rec',
   textDetectionModelAsset:{url:'/ocr-assets/models/PP-OCRv6_tiny_det.tar'},
   textRecognitionModelAsset:{url:'/ocr-assets/models/PP-OCRv6_tiny_rec.tar'},
   ortOptions:{backend:'wasm',wasmPaths:'/ocr-assets/ort/',numThreads:1,simd:true,proxy:false},
 })
 const assets=resolve(sdk,'dist/assets')
 const entries=(await readdir(assets)).filter(name=>/^worker-entry-.*\.js$/.test(name))
 if(entries.length!==1)throw Error('Expected one locked Paddle worker')
 const sha=buffer=>createHash('sha256').update(buffer).digest('hex')
 let source=await readFile(resolve(assets,entries[0]),'utf8')
 if(sha(source)!=='477db3f009c118823a5f9ebe15f1e96c1c464165715ba28a9884290f61addf52')throw Error('Unexpected stock SDK worker digest')
 const rules=JSON.parse(await readFile(new URL('./paddle-embind-csp.json',import.meta.url),'utf8'))
 for(const rule of rules){
   if(source.split(rule.before).length!==2)throw Error('OpenCV Embind marker changed')
   source=source.replace(rule.before,()=>rule.after)
 }
 if(sha(source)!=='d69fcd3327d1865df1a33c1a967c6bdcbb0e5ed4fd1f26cd46e43128ae9b309a')throw Error('Unexpected CSP-compatible SDK worker digest')
 const find=/var wasmBinaryFile = "data:application\/octet-stream;base64,([A-Za-z0-9+/=]+)";\s+if \(!isDataURI\(wasmBinaryFile\)\) \{\s+wasmBinaryFile = locateFile\(wasmBinaryFile\);\s+\}/
 const inline=source.match(find)
 if(!inline||source.match(new RegExp(find.source,'g')).length!==1)throw Error('Expected one built-in OpenCV WASM')
 const bytes=Buffer.from(inline[1],'base64')
 if(bytes.subarray(0,8).toString('hex')!=='0061736d01000000')throw Error('Unexpected OpenCV WASM content')
 let worker=source.replace(find,'var wasmBinaryFile = new URL("./opencv-4.10.0.wasm", import.meta.url).href;')
 function once(from,to){
   if(worker.split(from).length!==2)throw Error('Paddle adapter marker no longer unique: '+from.slice(0,100))
   worker=worker.replace(from,()=>to)
 }
 once('var opencvExports = requireOpencv();\nvar cvModule = /* @__PURE__ */ getDefaultExportFromCjs(opencvExports);','')
 once('    return cv(Module);','    return cv({...Module, wasmBinary: localOpenCvBytes});')
 once('async function getOpenCv() {\n  let cv;', `let localOpenCvBytes
async function getOpenCv() {
 const url=new URL('./opencv-4.10.0.wasm',import.meta.url)
 const response=await fetch(url,{credentials:'same-origin',redirect:'error'})
 if(!response.ok||!/^application\\/wasm(?:;|$)/i.test(response.headers.get('Content-Type')??''))throw Error('OpenCV binary unavailable')
 localOpenCvBytes=await response.arrayBuffer()
 let cvModule
 try{cvModule=getDefaultExportFromCjs(requireOpencv())}
 finally{localOpenCvBytes=null}
 let cv;`)
 once('const { cv } = await initOpenCvRuntime();','const { cv } = await paddleStage("opencv", () => initOpenCvRuntime());')
 once('const { ort, webgpuState, backend } = await initOrtRuntime(this.options.ortOptions || {});','const { ort, webgpuState, backend } = await paddleStage("ortRuntime", () => initOrtRuntime(this.options.ortOptions || {}));')
 once('const loadedAssets = await Promise.all([\n      loadModelAsset(assets.det, fetchImpl),\n      loadModelAsset(assets.rec, fetchImpl)\n    ]);','const loadedAssets = await paddleStage("models", () => Promise.all([\n      loadModelAsset(assets.det, fetchImpl),\n      loadModelAsset(assets.rec, fetchImpl)\n    ]));')
 once('const [detModel, recModel] = await Promise.all([','const [detModel, recModel] = await paddleStage("ortSessions", () => Promise.all([')
 once('    ]);\n    this.detModel = detModel;','    ]));\n    this.detModel = detModel;')
 once('const sourceImages = await Promise.all(\n        batchSources.map((source) => Promise.resolve(sourceToMat(cv, source)))\n      );','const sourceImages = await paddleStage("preprocess", () => Promise.all(batchSources.map(source => sourceToMat(cv, source))));')
 once('const detResults = await detModel.predict(\n          cv,\n          sourceImages.map((s) => s.mat),\n          resolved.det\n        );','const detResults = await paddleStage("inference", () => detModel.predict(cv, sourceImages.map(s => s.mat), resolved.det));')
 once('const recResults = cropMats.length ? await recModel.predict(cv, cropMats) : [];','const recResults = cropMats.length ? await paddleStage("inference", () => recModel.predict(cv, cropMats)) : [];')
 once('attachWorkerMessageHandler(createPaddleOCRWorkerMessageHandler());','')
 worker=hardenPaddleWorker(worker)
 // The verified Lab wrapper uses CRLF. Canonicalize this suffix for a reproducible digest.
 const entry=(await readFile(new URL('./local-paddle-worker.js',import.meta.url),'utf8')).replace(/\r?\n/g,'\r\n')
 const entryBytes=Buffer.from(worker+'\nconst LOCAL_PADDLE_OPTIONS='+JSON.stringify(options)+';\n'+entry)
 if(sha(entryBytes)!=='f3a61a229ab1b6f989dcb488b9a31e2eba359dc5ff62b1cdd7d1811f32d439ce')
   throw Error('Unexpected Phase 3.4.4 Paddle worker digest: '+sha(entryBytes))
 if(sha(bytes)!=='fe8e126d8c3e517bcb0e0c6401dbd6a714f4cd8d78705e6a3edbc7c813a0aae3')
   throw Error('Unexpected OpenCV WASM digest')
 // Keep the approved bytes verifiable before adapting the resource transport.
 const versionedEntry=entryBytes.toString('utf8').replace(
   "const url=new URL(path,self.location.origin)\r\n if(assetMode)url.searchParams.set('ocr-v344',assetMode)",
   "const url=new URL('..'+path.slice('/ocr-assets'.length),import.meta.url)")
 if(versionedEntry===entryBytes.toString('utf8'))throw Error('Paddle resource adapter marker changed')
 return {worker:Buffer.from(isolatePaddleSessionStartup(versionedEntry)),opencv:bytes}
}

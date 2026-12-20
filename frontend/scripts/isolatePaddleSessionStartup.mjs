/**
 * Applied after verifying the approved Paddle SDK and versioned worker adapter.
 * Keep each public model archive scoped to the session it initializes.
 */
export function isolatePaddleSessionStartup(source) {
  const eol = source.includes('\r\n') ? '\r\n' : '\n'
  const entryAt = source.indexOf('const paddleStages = {')
  if (entryAt < 0) throw Error('Paddle worker entry changed')
  const edit = (text, before, after) => {
    if (text.split(before).length !== 2) throw Error('Paddle startup marker changed: ' + before.slice(0, 90))
    return text.replace(before, () => after)
  }
  let sdk = source.slice(0, entryAt)
  let entry = source.slice(entryAt).replaceAll('\r\n', '\n')

  sdk = edit(sdk, 'entries.set(name, bytes.slice(dataStart, dataEnd));',
    'entries.set(name, bytes.subarray(dataStart, dataEnd));')
  sdk = edit(sdk, '      tp(), await qc(), await Kc(e);',
    '      tp(); await paddleStage("ortWasm", () => qc()); await Kc(e);')

  const start = sdk.indexOf('    const loadedAssets = await paddleStage("models"')
  const end = sdk.indexOf('    this.modelConfig = {', start)
  if (start < 0 || end < 0) throw Error('Paddle model initialization marker changed')
  sdk = sdk.slice(0, start) + `    await this.disposeModelsOnly();
    const initModel = async (key, label, expected, batchSize, create, stage) => {
      const model = await paddleStage("models", async () => {
        const loaded = await loadModelAsset(assets[key], fetchImpl);
        validateLoadedModelName(label, expected, loaded.configText);
        return loaded;
      });
      const download = model.download;
      try {
        this[key + "Model"] = await paddleStage(stage, () => create({
          ort: this.ort, modelBytes: model.modelBytes, configText: model.configText,
          backend, webgpuState, batchSize
        }));
        return download;
      } finally {
        model.modelBytes = null;
      }
    };
    const downloaded = [];
    downloaded.push(await initModel("det", "TextDetection", this.pipelineConfig.modelSelection.textDetectionModelName,
      this.pipelineConfig.textDetectionBatchSize, createDetModel, "detSession"));
    downloaded.push(await initModel("rec", "TextRecognition", this.pipelineConfig.modelSelection.textRecognitionModelName,
      this.pipelineConfig.textRecognitionBatchSize, createRecModel, "recSession"));
` + sdk.slice(end)
  sdk = edit(sdk, 'assets: loadedAssets.map((asset) => asset.download),', 'assets: downloaded,')
  sdk = edit(sdk, '    try { await det?.dispose(); } finally { await rec?.dispose(); }',
    '    try { if (det) await paddleStage("detRelease", () => det.dispose()); } finally { if (rec) await paddleStage("recRelease", () => rec.dispose()); }')
  sdk = edit(sdk, `  async dispose() {
    await this.disposeModelsOnly();
  }
}`, `  async dispose() {
    try { await this.disposeModelsOnly(); }
    finally { this.cv = null; this.ort = null; this.modelConfig = null; this.lastInitializationSummary = null; }
  }
}`)

  entry = edit(entry, "  ortSessions:'PADDLE_ORT_SESSIONS',preprocess:",
    "  detSession:'PADDLE_ORT_SESSIONS',recSession:'PADDLE_ORT_SESSIONS',ortWasm:'PADDLE_ORT_RUNTIME',\n  detRelease:'PADDLE_DISPOSE',recRelease:'PADDLE_DISPOSE',preprocess:")
  entry = edit(entry, ` const started=performance.now()
 self.postMessage({id:active.id,kind:'paddle-stage',phase:stage,timing:active.timing})
 try{return await operation()}
 catch(error){if(!active.failure)active.failure=paddleStages[stage];throw error}
 finally{active.timing[stage+'Ms']=(active.timing[stage+'Ms']??0)+performance.now()-started}`, ` const started=performance.now()
 const parent=active.phase
 active.phase=stage
 self.postMessage({id:active.id,kind:'paddle-stage',phase:stage,timing:active.timing})
 try{return await operation()}
 catch(error){
   if(!active.failure){
     // The message stays in this worker. Only the allowlisted category leaves.
     const message=typeof error?.message==='string'?error.message.slice(0,512):''
     const reason=/out of memory|cannot allocate memory|unable to allocate|allocation failed|bad_alloc|failed to grow (?:wasm |webassembly )?memory/i.test(message)
       ?'allocation-reported':'exception'
     active.failure={code:paddleStages[stage],phase:stage,reason}
   }
   throw error
 }
 finally{
   active.timing[stage+'Ms']=(active.timing[stage+'Ms']??0)+performance.now()-started
   active.phase=parent
   if(parent)self.postMessage({id:active.id,kind:'paddle-stage',phase:parent,timing:active.timing})
 }`)
  entry = edit(entry, ` }catch{
   if(expected!=='close')await release().catch(()=>{})
   self.postMessage({id:data.id,ok:false,timing:active.timing,code:active.failure??
     (expected==='open'?'PADDLE_WORKER_OPEN':expected==='read'?'PADDLE_RESULT':'PADDLE_DISPOSE')})`, ` }catch{
   // Capture the failing phase before cleanup emits its own timing.
   const failure=active.failure
   if(expected!=='close'){
     try{await release();active.timing.failedCleanupAcknowledged=1}
     catch{active.timing.failedCleanupAcknowledged=0}
   }
   self.postMessage({id:data.id,ok:false,timing:active.timing,phase:failure?.phase,
     reason:failure?.reason??'exception',code:failure?.code??
     (expected==='open'?'PADDLE_WORKER_OPEN':expected==='read'?'PADDLE_RESULT':'PADDLE_DISPOSE')})`)
  return sdk + entry.replaceAll('\n', eol)
}

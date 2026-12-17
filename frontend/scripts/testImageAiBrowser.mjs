// Local synthetic UI/transport only; no Auth SDK initialization or real provider calls.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { createBrowserSession, delay } from './browserSession.mjs'

const frontend = fileURLToPath(new URL('..', import.meta.url))
const output = path.resolve(process.argv[2] ?? 'D:/Codex/EdenOS-Security/20261209-phase02a/browser')
const legacy = process.argv.includes('--legacy')
const baseline = '9dbe42ff5c4abdb2943465cb69d9ca37c3c34878'
const legacyPaths = ['components/capture/ReceiptCaptureForm.tsx', 'components/capture/FitnessScreenshotCaptureForm.tsx',
  'components/finance/BatchScreenshotInput.tsx', 'services/receiptOcrService.ts', 'services/fitnessScreenshotService.ts', 'services/batchScreenshotService.ts']
assert(output.startsWith(path.resolve('D:/Codex/EdenOS-Security') + path.sep))
await mkdir(path.join(output, 'tmp'), { recursive: true })
process.env.TEMP = process.env.TMP = path.join(output, 'tmp')
const harness = `
import React,{useState} from 'react'
import {createRoot} from 'react-dom/client'
import '/src/index.css'
import {ReceiptCaptureForm} from '/src/components/capture/ReceiptCaptureForm'
import {FitnessScreenshotCaptureForm} from '/src/components/capture/FitnessScreenshotCaptureForm'
import {BatchScreenshotInput} from '/src/components/finance/BatchScreenshotInput'
import {PwaUpdatePrompt} from '/src/pwa/PwaUpdatePrompt'
import {PwaContext} from '/src/pwa/pwaContextDefinition'
import {RecordsContext} from '/src/state/recordsContextDefinition'
import {CaptureSheet} from '/src/components/capture/CaptureSheet'
import {BatchImportDialog} from '/src/components/finance/BatchImportDialog'
const root=createRoot(document.getElementById('root'))
window.imageAiTest={calls:[],code:'ai-forbidden',manual:0}
window.fetch=async (url,options)=>{
 if(!String(url).startsWith('/.netlify/functions/')) throw Error('Synthetic harness forbids external fetch')
 window.imageAiTest.calls.push({key:options.headers['Idempotency-Key'],operation:String(url).split('/').pop()})
 if(window.imageAiTest.code==='success'){
  const receipt={merchant:'Synthetic Cafe',amountSen:1270,currency:'MYR',receiptDate:'2026-12-10',category:'food',amountIssue:null,fallbackUsed:false}
  const fitness={activity:'Running',durationSeconds:1800,distanceMetres:5000,workoutDate:'2026-12-10',workoutTime:'10:00',reportedActiveCaloriesKcal:300,reportedTotalCaloriesKcal:null,reportedAverageHeartRateBpm:null,reportedSteps:null,stepsScope:'none',metricsSource:'Apple Fitness',multipleWorkouts:false,uncertain:false}
  const batch={rows:[{date:'2026-12-10',time:'10:00',description:'Synthetic Lunch',amountSen:1400,amountSign:'negative',currency:'MYR',sourceText:'-RM14.00',transactionKind:'payment',dateInferred:false,uncertain:false,issues:[]}],totalVisibleRows:1,partial:false,issues:[]}
  return new Response(JSON.stringify(String(url).endsWith('receipt-ocr')?receipt:String(url).endsWith('fitness-screenshot')?fitness:batch),{status:200,headers:{'Content-Type':'application/json'}})
 }
 if(window.imageAiTest.code==='network') throw new Error('Synthetic network interruption')
 const status={ 'request-key':400, 'ai-forbidden':403, 'ai-quota':429, 'ai-busy':429, 'request-in-progress':409, 'ai-timeout':504 }[window.imageAiTest.code]??503
 const headers={'Content-Type':'application/json'}
 if(['ai-busy','provider-unknown','request-in-progress'].includes(window.imageAiTest.code)) headers['Retry-After']='2'
 if(window.imageAiTest.code==='ai-timeout') headers['X-Image-AI-Request-State']='not-sent'
 return new Response(JSON.stringify({code:window.imageAiTest.code}),{status,headers})
}
window.showImageOperation=(operation,code)=>{
 window.imageAiTest={calls:[],code,manual:0,updates:0}
 const manual=()=>{window.imageAiTest.manual++}
 const props={onContinue:()=>{throw Error('Unexpected synthetic recognition')},onCancel:manual,onManual:manual,onDirtyChange:()=>{}}
 const Component=operation==='receipt-ocr'?ReceiptCaptureForm:operation==='fitness-screenshot'?FitnessScreenshotCaptureForm:BatchScreenshotInput
 const content=React.createElement('main',{style:{maxWidth:700,padding:24,margin:'auto'}},React.createElement(Component,{key:operation+code,...props}))
 const prompt=${legacy}?React.createElement(PwaUpdatePrompt,{key:operation+code}):null
 root.render(React.createElement(PwaContext.Provider,{value:{updateAvailable:true,applyUpdate:async()=>{window.imageAiTest.updates++},dismissUpdate:()=>{}}},React.createElement(RecordsContext.Provider,{value:{drafts:[]}},content,prompt)))
}
window.showImageOperation('receipt-ocr','ai-forbidden')
function SuccessFlow({operation}){
 const [drafts,setDrafts]=useState([])
 const forbidden=()=>{throw Error('Synthetic harness forbids real record confirmation')}
 const create=(kind,data)=>{const id=crypto.randomUUID();setDrafts(current=>[...current,{id,kind,status:'draft',data,createdAt:data.occurredAt,updatedAt:data.occurredAt}]);return id}
 const update=(id,data)=>setDrafts(current=>current.map(draft=>draft.id===id?{...draft,data}:draft))
 const records={drafts,expenses:[],incomes:[],exerciseRecords:[],expenseStatus:'loaded',incomeStatus:'loaded',exerciseStatus:'loaded',createExpenseDraft:data=>create('expense',data),createExerciseDraft:data=>create('exercise',data),updateExpenseDraft:update,updateExerciseDraft:update,discardDraft:id=>setDrafts(current=>current.filter(draft=>draft.id!==id)),confirmExpenseDraft:forbidden,confirmExerciseDraft:forbidden,createExpense:forbidden,createIncome:forbidden}
 const flow=operation==='batch-transactions-screenshot'?React.createElement(BatchImportDialog,{open:true,onClose:()=>{}}):React.createElement(CaptureSheet,null,React.createElement('button',{id:'start-capture'},'Capture'))
 return React.createElement(RecordsContext.Provider,{value:records},flow)
}
window.showSuccessOperation=operation=>{window.imageAiTest={calls:[],code:'ai-timeout'};root.render(React.createElement(SuccessFlow,{key:operation,operation}))}
`
const server = await createServer({
  configFile: false, root: frontend, cacheDir: path.join(output, '.vite'),
  plugins: [react(), tailwindcss(), {
    name: 'isolated-image-ai-browser', enforce: 'pre',
    resolveId(id) { if (id === '/__image-ai-harness.tsx') return '\0image-ai-harness.tsx' },
    load(id) {
      if (id === '\0image-ai-harness.tsx') return harness
      const normalized = id.replaceAll('\\', '/')
      const oldPath = legacyPaths.find((file) => normalized.endsWith('/src/' + file))
      if (legacy && oldPath) return execFileSync('git', ['show', baseline + ':frontend/src/' + oldPath], { cwd: frontend, encoding: 'utf8' })
      if (id.replaceAll('\\', '/').endsWith('/src/lib/firebase.ts')) return `export const firebaseInitialization={status:'ready',services:{auth:{currentUser:{uid:'synthetic-browser-only',getIdToken:async()=>'synthetic-not-a-token'}}}}`
    },
    configureServer(vite) { vite.middlewares.use('/__image-ai-check', async (_req, res, next) => {
      try {
      res.setHeader('Content-Type', 'text/html')
      res.end(await vite.transformIndexHtml('/__image-ai-check', '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="root"></div><script type="module" src="/__image-ai-harness.tsx"></script></body></html>'))
      } catch (error) { next(error) }
    }) },
  }],
  optimizeDeps: { entries: [] },
  server: { host: '127.0.0.1', port: 0, strictPort: true },
})
let session
const results = []
try {
  await server.listen()
  session = await createBrowserSession()
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`
  await session.send('Page.navigate', { url: origin + '/__image-ai-check' })
  await session.waitFor('window.showImageOperation', 'local synthetic harness')
  const chooseSyntheticImage = `new Promise(resolve=>{const canvas=document.createElement('canvas');canvas.width=200;canvas.height=80;canvas.getContext('2d').fillRect(0,0,200,80);canvas.toBlob(blob=>{const transfer=new DataTransfer();transfer.items.add(new File([blob],'synthetic.png',{type:'image/png'}));const input=document.querySelector('input[type=file]');input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));resolve()})})`
  for (const width of [390, 1440]) {
    await session.send('Emulation.setDeviceMetricsOverride', { width, height: width === 390 ? 844 : 1000, deviceScaleFactor: 1, mobile: width === 390 })
    for (const operation of ['receipt-ocr', 'fitness-screenshot', 'batch-transactions-screenshot']) {
      const cases = legacy ? [['request-key', 'temporarily unavailable']] : [['ai-forbidden', 'approved Google accounts'], ['ai-quota', 'allowance is currently unavailable'], ['provider-unknown', 'uncertain outcome'], ['request-in-progress', 'still being processed'], ['ai-busy', 'Previous request is still processing'], ['network', 'Check your connection'], ['request-key', 'Update EdenOS']]
      for (const [code, message] of cases) {
        await session.evaluate(`window.showImageOperation(${JSON.stringify(operation)},${JSON.stringify(code)})`)
        await session.waitFor('document.querySelector("input[type=file]") && !document.querySelector("img")', 'fresh image form')
        await session.evaluate(chooseSyntheticImage)
        await session.waitFor('document.querySelector("img")', 'synthetic image prepared')
        const clickLast = `Array.from(document.querySelectorAll('main button')).at(-1).click()`
        await session.evaluate(clickLast)
        await session.waitFor(`document.body.textContent.includes(${JSON.stringify(message)})`, 'friendly guarded error')
        const waits = ['ai-busy','provider-unknown','request-in-progress'].includes(code)
        if (waits) {
          await session.waitFor('document.querySelector("[role=timer]")?.textContent.includes("00:02")', 'live countdown')
          assert(await session.evaluate('Array.from(document.querySelectorAll("main button")).at(-1).disabled'))
          await session.evaluate(clickLast)
          assert.equal(await session.evaluate('window.imageAiTest.calls.length'), 1)
          await session.waitFor('!document.querySelector("[role=timer]")', 'retry re-enabled after countdown')
          assert.equal(await session.evaluate('window.imageAiTest.calls.length'), 1)
          await session.evaluate('window.imageAiTest.code = "network"')
        }
        if (code === 'provider-unknown') assert(await session.evaluate('document.body.innerText.includes("Starting a new request may use another")'))
        await session.evaluate(legacy ? clickLast : `${clickLast};${clickLast}`)
        await session.waitFor('window.imageAiTest.calls.length===2', 'one explicit retry or new request')
        const check = await session.evaluate(`({sameKey:window.imageAiTest.calls[0].key===window.imageAiTest.calls[1].key,operations:window.imageAiTest.calls.map(x=>x.operation),overflow:document.documentElement.scrollWidth>innerWidth+1,buttons:Array.from(document.querySelectorAll('button')).map(b=>({text:b.textContent,disabled:b.disabled}))})`)
        assert.equal(check.sameKey, code !== 'provider-unknown')
        if (legacy) {
          assert.equal(await session.evaluate('window.imageAiTest.calls.every(call=>call.key===undefined)'), true)
          await session.waitFor('document.body.textContent.includes("An EdenOS update is ready")', 'existing PWA update prompt')
          assert.equal(await session.evaluate('window.imageAiTest.updates'), 0)
          await session.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent==='Update now').click()`)
          await session.waitFor('window.imageAiTest.updates===1', 'explicit PWA update consent')
        }
        assert.deepEqual(check.operations, [operation, operation])
        assert.equal(check.overflow, false)
        assert(check.buttons.every((b) => !b.disabled))
        if (code === 'ai-forbidden') await session.shot(path.join(output, `${width}-${operation}.png`), true)
        await session.evaluate(`Array.from(document.querySelectorAll('button')).find(b=>b.textContent===${JSON.stringify(operation === 'batch-transactions-screenshot' ? 'Cancel' : 'Enter manually')}).click()`)
        assert.equal(await session.evaluate('window.imageAiTest.manual'), 1)
        results.push({ width, operation, code, sameRetryKey: check.sameKey && !legacy, countdown: waits,
          legacyKeyAbsent: legacy, explicitUpdateOnly: legacy, manualExit: true, noOverflow: true })
      }
    }
    if (!legacy) for (const operation of ['receipt-ocr', 'fitness-screenshot', 'batch-transactions-screenshot']) {
      await session.evaluate(`window.showSuccessOperation(${JSON.stringify(operation)})`)
      if (operation === 'batch-transactions-screenshot') {
        await session.waitFor('Array.from(document.querySelectorAll("button")).some(button=>button.textContent==="Upload Screenshot")', 'batch screenshot mode')
        await session.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent==='Upload Screenshot').click()`)
      } else {
        await session.waitFor('document.querySelector("#start-capture")', 'capture trigger')
        await session.click('#start-capture')
        const label = operation === 'receipt-ocr' ? 'Expense Receipt' : 'Exercise Fitness Screenshot'
        await session.waitFor(`document.querySelector('[aria-label="${label}"]')`, 'original capture menu')
        await session.click(`[aria-label="${label}"]`)
      }
      await session.waitFor('document.querySelector("input[type=file]")', 'success image input')
      await session.evaluate(chooseSyntheticImage)
      await session.waitFor('document.querySelector("img")', 'success preview')
      const readImage = `Array.from(document.querySelectorAll('button')).find(button=>['Continue','Extract Transactions'].includes(button.textContent)&&!button.disabled)`
      await session.evaluate(`${readImage}.click()`)
      await session.waitFor('document.body.textContent.includes("Image reading timed out")', 'recoverable first upload timeout')
      await session.evaluate('window.imageAiTest.code="success"')
      const startNew = `Array.from(document.querySelectorAll('button')).find(button=>button.textContent==='Start new request'&&!button.disabled)`
      await session.waitFor(startNew, 'start new request immediately with existing image')
      assert(await session.evaluate('Boolean(document.querySelector("img"))'))
      await session.evaluate(`${startNew}.click()`)
      if (operation === 'receipt-ocr') {
        await session.waitFor('Array.from(document.querySelectorAll("button")).some(button=>button.textContent==="Review")', 'receipt editable candidate')
        await session.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent==='Review').click()`)
      }
      const confirm = operation === 'receipt-ocr' ? 'Confirm expense' : operation === 'fitness-screenshot' ? 'Confirm exercise' : 'Confirm Transactions'
      await session.waitFor(`Array.from(document.querySelectorAll('button')).some(button=>button.textContent.startsWith(${JSON.stringify(confirm)}))`, 'original OCR review screen: ' + operation)
      const keys = await session.evaluate('window.imageAiTest.calls.map(call=>call.key)')
      assert.equal(keys.length, 2)
      assert(keys.every(Boolean) && keys[0] !== keys[1])
      await delay(350)
      const layout = await session.evaluate(`(()=>{const dialog=document.querySelector('[role=dialog]');const r=dialog.getBoundingClientRect(),s=getComputedStyle(dialog);return{bounds:{x:r.x,y:r.y,width:r.width,height:r.height},width:innerWidth,height:innerHeight,scrollX,scrollY,translate:s.translate,transform:s.transform,top:s.top,left:s.left,animation:s.animationName}})()`)
      assert(layout.bounds.x >= -1 && layout.bounds.y >= -1)
      assert(layout.bounds.x + layout.bounds.width <= width + 1 && layout.bounds.y + layout.bounds.height <= layout.height + 1)
      const expected = operation === 'receipt-ocr' ? 'Synthetic Cafe' : operation === 'fitness-screenshot' ? 'Running' : 'Synthetic Lunch'
      assert(await session.evaluate(`document.body.innerText.includes(${JSON.stringify(expected)})||Array.from(document.querySelectorAll('input,textarea')).some(input=>input.value.includes(${JSON.stringify(expected)}))`))
      // 固定对话框使用视口截图；整页截图会临时扩展viewport并重新触发其入场动画。
      await session.shot(path.join(output, `${width}-${operation}-review.png`))
      results.push({ width, operation, code: 'success', recoveredFirstTimeout: true, freshUploadKey: true,
        originalReviewReached: true, reviewWithinViewport: true, noRecordConfirmation: true, layout })
    }
  }
  if (!legacy) {
    await session.send('Page.reload')
    await session.waitFor('window.showImageOperation && !document.querySelector("img")', 'fresh form after reopening')
    assert.equal(await session.evaluate('window.imageAiTest.calls.length'), 0)
    await session.evaluate('window.showImageOperation("receipt-ocr","ai-busy")')
    await session.waitFor('document.querySelector("input[type=file]")', 'ready to reselect image')
    await session.evaluate(chooseSyntheticImage)
    await session.waitFor('document.querySelector("img")', 'reopened preview')
    await session.evaluate('Array.from(document.querySelectorAll("main button")).at(-1).click()')
    await session.waitFor('document.querySelector("[role=timer]")', 'server restores wait after reopening')
    results.push({ width: 1440, operation: 'receipt-ocr', code: 'reopen', noAutomaticUpload: true, restoredServerWait: true })
  }
  assert.deepEqual(session.errors, [])
  assert(session.requests.every((url) => url.startsWith(origin) || url.startsWith('data:') || url.startsWith('blob:')))
  await writeFile(path.join(output, 'results.json'), JSON.stringify({ success: true, syntheticOnly: true, legacyBaseline: legacy ? baseline : null, results, runtimeErrors: session.errors }, null, 2))
  console.log(JSON.stringify({ success: true, cases: results.length, legacy, widths: [390, 1440], realAuth: false, realProvider: false }))
} catch (error) {
  if (session) {
    await session.shot(path.join(output, 'failure.png'), true)
    console.error(JSON.stringify({ message: error.message, syntheticBody: await session.evaluate('document.body.innerText.slice(0,1800)'), errors: session.errors }))
  }
  throw error
} finally { await session?.close(); await server.close() }

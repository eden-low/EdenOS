// Local synthetic UI/transport only; no Auth SDK initialization or real provider calls.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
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
const trial = process.argv.includes('--trial')
assert(!(trial && legacy))
const trialPath = trial ? path.resolve(process.argv[process.argv.indexOf('--trial') + 1]) : ''
const trialSha = '09e263c3180bb7939acdf610cab3c68edd65629232cd34dab0b587e05318ea2c'
const trialBytes = trial ? await readFile(trialPath) : null
if (trial) assert.equal(createHash('sha256').update(trialBytes).digest('hex'), trialSha)
const correlation = '1234abcd-5678-4ef0-9876-0123456789ab'
const widths = [320, 390, 1440]
const localSource = 'Tesseract · On Device'
const cloudSource = 'Gemini · Cloud'
const baseline = '9dbe42ff5c4abdb2943465cb69d9ca37c3c34878'
const legacyPaths = ['components/capture/ReceiptCaptureForm.tsx', 'components/capture/FitnessScreenshotCaptureForm.tsx',
  'components/finance/BatchScreenshotInput.tsx', 'services/receiptOcrService.ts', 'services/fitnessScreenshotService.ts', 'services/batchScreenshotService.ts']
assert([path.resolve('D:/Codex/EdenOS-Security'), path.resolve('D:/DevArtifacts/EdenOS')]
  .some(root => output.startsWith(root + path.sep)))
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
import {FirebaseAuthContext} from '/src/state/firebaseAuthContextDefinition'
import {CaptureSheet} from '/src/components/capture/CaptureSheet'
import {BatchImportDialog} from '/src/components/finance/BatchImportDialog'
const root=createRoot(document.getElementById('root'))
const session={uid:'synthetic-browser-only',isAnonymous:false}
const render=(child,guest=false)=>root.render(React.createElement(FirebaseAuthContext.Provider,{value:guest?{...session,isAnonymous:true}:session},child))
const reset=code=>{window.imageAiTest={calls:[],code,manual:0,updates:0,eligibleChecks:0,sampleChecks:0,confirmations:0,localReads:0,drafts:0}}
window.confirm=message=>{
 if(!message.includes('Gemini')||!message.includes('charged')) throw Error('Unexpected synthetic consent prompt')
 window.imageAiTest.confirmations++
 return !window.imageAiTest.decline
}
window.fetch=async (url,options)=>{
 if(!String(url).startsWith('/.netlify/functions/')) throw Error('Synthetic harness forbids external fetch')
 const headersIn=new Headers(options.headers)
 if(url==='/.netlify/functions/receipt-eligibility'){
  if(options.body || (options.method??'GET')!=='GET' || headersIn.get('authorization')!=='Bearer synthetic-not-a-token'||options.cache!=='no-store'||options.redirect!=='error') throw Error('Unexpected eligibility request')
  if(headersIn.has('x-edenos-sample')){
   window.imageAiTest.sampleChecks++
   if(!${trial}||headersIn.get('x-edenos-sample')!=='phase441-a') throw Error('Unexpected sample request')
   const state=window.imageAiTest.code
   if(state==='used'||state==='expired') return Response.json({eligible:false,trial:state},{status:403})
   if(state==='denied') return Response.json({eligible:false},{status:403})
   const sampleBase64=${JSON.stringify(trialBytes?.toString('base64') ?? '')}
   return Response.json({eligible:true,sampleBase64,trial:'ready',expiresAt:Date.now()+3600000})
  }
  window.imageAiTest.eligibleChecks++
  if(window.imageAiTest.code==='used-after-load') return Response.json({eligible:false,trial:'used'},{status:403})
  return Response.json({eligible:true})
 }
 if(headersIn.has('x-edenos-sample')) throw Error('Sample marker on a non-eligibility request')
 if(${trial}){
  const file=options.body.get('image')
  const key=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join('')
  if(!String(url).endsWith('receipt-ocr')||file.size!==38273||file.type!=='image/png'||key!=='${trialSha}'||headersIn.get('x-edenos-receipt-trial')!=='phase441-a')throw Error('Unexpected synthetic receipt')
  for(const name of ['x-edenos-preprocessing-ms','x-edenos-eligibility-ms']){
   const value=headersIn.get(name)
   if(!/^[0-9]{1,5}$/.test(value)||Number(value)>60000)throw Error('Missing or invalid trial phase timing')
  }
 }
 window.imageAiTest.calls.push({key:options.headers['Idempotency-Key'],operation:String(url).split('/').pop()})
 const headers={'Content-Type':'application/json'}
 if(${trial}){
  headers['X-EdenOS-Admission']=window.imageAiTest.code==='ai-timeout'?'rejected':'accepted'
  headers['X-EdenOS-Correlation']='${correlation}'
 }
 if(window.imageAiTest.code==='delayed'){
  await new Promise(resolve=>{window.releaseTrial=resolve})
  window.imageAiTest.code='success'
 }
 if(window.imageAiTest.code==='success'){
  const receipt={merchant:'Synthetic Cafe',amountSen:${trial ? 1470 : 1270},currency:'MYR',receiptDate:'${trial ? '2026-12-18' : '2026-12-10'}',category:'food',decision: { direction: 'expense', status: 'paid', platform: 'Unknown', service: 'Retail', evidence: 'matched', reviewSen: ${trial ? 1470 : 1270} }, amountIssue: null,fallbackUsed:false}
  const fitness={activity:'Running',durationSeconds:1800,distanceMetres:5000,workoutDate:'2026-12-10',workoutTime:'10:00',reportedActiveCaloriesKcal:300,reportedTotalCaloriesKcal:null,reportedAverageHeartRateBpm:null,reportedSteps:null,stepsScope:'none',metricsSource:'Apple Fitness',multipleWorkouts:false,uncertain:false}
  const batch={rows:[{date:'2026-12-10',time:'10:00',description:'Synthetic Lunch',amountSen:1400,amountSign:'negative',currency:'MYR',sourceText:'-RM14.00',transactionKind:'payment',dateInferred:false,uncertain:false,issues:[]}],totalVisibleRows:1,partial:false,issues:[]}
  return new Response(JSON.stringify(String(url).endsWith('receipt-ocr')?receipt:String(url).endsWith('fitness-screenshot')?fitness:batch),{status:200,headers})
 }
 if(window.imageAiTest.code==='network') throw new Error('Synthetic network interruption')
 const status={ 'request-key':400, 'ai-forbidden':403, 'ai-quota':429, 'ai-busy':429, 'request-in-progress':409, 'ai-timeout':504 }[window.imageAiTest.code]??503
 if(['ai-busy','provider-unknown','request-in-progress'].includes(window.imageAiTest.code)) headers['Retry-After']='2'
 if(window.imageAiTest.code==='ai-timeout') headers['X-Image-AI-Request-State']='not-sent'
 return new Response(JSON.stringify({code:window.imageAiTest.code}),{status,headers})
}
window.showImageOperation=(operation,code)=>{
 reset(code)
 const manual=()=>{window.imageAiTest.manual++}
 const props={onContinue:()=>{throw Error('Unexpected synthetic recognition')},onCancel:manual,onManual:manual,onDirtyChange:()=>{}}
 const Component=operation==='receipt-ocr'?ReceiptCaptureForm:operation==='fitness-screenshot'?FitnessScreenshotCaptureForm:BatchScreenshotInput
 const content=React.createElement('main',{style:{maxWidth:700,padding:24,margin:'auto'}},React.createElement(Component,{key:operation+code,...props}))
 const prompt=${legacy}?React.createElement(PwaUpdatePrompt,{key:operation+code}):null
 render(React.createElement(PwaContext.Provider,{value:{updateAvailable:true,applyUpdate:async()=>{window.imageAiTest.updates++},dismissUpdate:()=>{}}},React.createElement(RecordsContext.Provider,{value:{drafts:[]}},content,prompt)),code==='guest')
}
window.showImageOperation('receipt-ocr','ai-forbidden')
function SuccessFlow({operation}){
 const [drafts,setDrafts]=useState([])
 const forbidden=()=>{throw Error('Synthetic harness forbids real record confirmation')}
 const create=(kind,data)=>{window.imageAiTest.drafts++;const id=crypto.randomUUID();setDrafts(current=>[...current,{id,kind,status:'draft',data,createdAt:data.occurredAt,updatedAt:data.occurredAt}]);return id}
 const update=(id,data)=>setDrafts(current=>current.map(draft=>draft.id===id?{...draft,data}:draft))
 const records={drafts,expenses:[],incomes:[],exerciseRecords:[],expenseStatus:'loaded',incomeStatus:'loaded',exerciseStatus:'loaded',createExpenseDraft:data=>create('expense',data),createExerciseDraft:data=>create('exercise',data),updateExpenseDraft:update,updateExerciseDraft:update,discardDraft:id=>setDrafts(current=>current.filter(draft=>draft.id!==id)),confirmExpenseDraft:forbidden,confirmExerciseDraft:forbidden,createExpense:forbidden,createIncome:forbidden}
 const flow=operation==='batch-transactions-screenshot'?React.createElement(BatchImportDialog,{open:true,onClose:()=>{}}):React.createElement(CaptureSheet,null,React.createElement('button',{id:'start-capture'},'Capture'))
 return React.createElement(RecordsContext.Provider,{value:records},flow)
}
window.showSuccessOperation=operation=>{reset('ai-timeout');render(React.createElement(SuccessFlow,{key:operation,operation}))}
`
const server = await createServer({
  configFile: false, root: frontend, envDir: false, cacheDir: path.join(output, '.vite'),
  define: { __EDENOS_STAGING_BUILD__: JSON.stringify(trial ? { schema: 1, sha: 'a'.repeat(40) } : null) },
  plugins: [react(), tailwindcss(), {
    name: 'isolated-image-ai-browser', enforce: 'pre',
    resolveId(id) { if (id === '/__image-ai-harness.tsx') return '\0image-ai-harness.tsx' },
    load(id) {
      if (id === '\0image-ai-harness.tsx') return harness
      const normalized = id.replaceAll('\\', '/')
      const oldPath = legacyPaths.find((file) => normalized.endsWith('/src/' + file))
      if (legacy && oldPath) return execFileSync('git', ['show', baseline + ':frontend/src/' + oldPath], { cwd: frontend, encoding: 'utf8' })
      if (!legacy && normalized.endsWith('/src/ocr/localReceipt.ts')) return `export async function recognizeLocalReceipt(){
        window.imageAiTest.localReads++
        if(window.imageAiTest.returnLocal)return {
          engine:'tess',context:{merchant:'Synthetic Cafe',platform:'receipt',service:'retail',direction:'expense',category:'food'},
          candidate:{title:'Synthetic Cafe',amountSen:1470,currency:'MYR',category:'food',occurredAt:'2026-12-18T10:00:00Z'},
          confirmedAmount:{amount:1470,currency:'MYR'},receiptDate:'2026-12-18',amountNeedsReview:false,confidence:0.99,
        }
        throw Error('Synthetic on-device failure')
      }`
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
  server: { host: '127.0.0.1', port: 0, strictPort: true, watch: null },
})
let session
const results = []
try {
  await server.listen()
  session = await createBrowserSession()
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`
  let cancelledLocalIntercepts = 0
  session.onIntercept = async ({ requestId, request }) => {
    if (!request.url.startsWith(origin + '/')) {
      await session.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' })
      return
    }
    // Vite 首次优化依赖时会刷新页面，Chrome 已取消的旧页面请求无法再放行。
    try { await session.send('Fetch.continueRequest', { requestId }) }
    catch (error) {
      if (error.message !== 'Invalid InterceptionId.') throw error
      cancelledLocalIntercepts++
    }
  }
  await session.send('Fetch.enable', { patterns: [{ urlPattern: 'http://*' }, { urlPattern: 'https://*' }] })
  await session.send('Page.navigate', { url: origin + '/__image-ai-check' })
  await session.waitFor('window.showImageOperation', 'local synthetic harness')
  const action = labels => `Array.from(document.querySelectorAll('button')).find(b=>${JSON.stringify(labels)}.includes(b.textContent))`
  const recognize = action(['Recognize Receipt'])
  const deviceInstead = action(['Use On-Device Instead'])
  const sample = action(['Use Synthetic Receipt A'])
  const viewport = width => session.send('Emulation.setDeviceMetricsOverride', {
    width, height: width === 320 ? 740 : width === 390 ? 844 : 1000, deviceScaleFactor: 1, mobile: width < 768,
  })
  const originalAction = action(['Continue', 'Extract Transactions', 'Start new request', 'Retry', 'Retry extraction'])
  const releasedReceipt = `!document.querySelector('img[alt="Receipt preview"]') && !document.querySelector('#receipt-file')?.files.length`
  const assertDeviceResult = async () => {
    await session.waitFor(`${releasedReceipt} && document.body.innerText.includes("${localSource}")`, 'completed device result released image')
  }
  const assertDetails = async ({ engine = localSource, mode = 'Cloud First', eligible = 'No', sent = 'No',
    admission = 'Unknown', status = 'Unknown', reason = 'None', id = 'Unknown' } = {}) => {
    const summary = `[...document.querySelectorAll('details > summary')].find(el=>el.textContent==='Technical Details')`
    await session.waitFor(summary, 'technical details disclosure')
    const details = await session.evaluate(`(()=>{
      const label=${summary}, container=label.parentElement
      if (!container.open) label.click()
      return Object.fromEntries([...container.querySelectorAll('dt')].map(term=>[term.innerText,term.nextElementSibling.innerText]))
    })()`)
    assert.match(details['Total elapsed'], /^\d+ ms$/)
    assert.deepEqual(details, {
      Engine: engine, 'Selected mode': mode, 'Total elapsed': details['Total elapsed'],
      'Eligibility completed': eligible, 'Cloud request sent': sent, 'Server admission': admission,
      'HTTP status': status, 'Local takeover': reason === 'None' ? 'No' : 'Yes', 'Takeover reason': reason, 'Correlation ID': id,
    })
    assert(await session.evaluate(`document.documentElement.scrollWidth<=innerWidth+1 &&
      !['${correlation}','${trialSha}','synthetic-browser-only','synthetic-not-a-token','base64,'].some(v=>document.body.textContent.includes(v))`))
  }
  const assertDeviceFallback = async count => {
    await session.waitFor(`window.imageAiTest.localReads===${count} && document.body.innerText.includes('Local reading could not finish')`, 'automatic on-device fallback')
    assert.equal(await session.evaluate('window.imageAiTest.eligibleChecks'), count)
    assert.equal(await session.evaluate('window.imageAiTest.confirmations'), count)
    assert.equal(await session.evaluate('window.imageAiTest.calls.length'), count)
    assert(await session.evaluate(`document.querySelector('img[alt="Receipt preview"]') && !${deviceInstead}.disabled && !${action(['Enter manually'])}.disabled`))
  }
  if (!legacy) {
    const settings = action(['OCR & Camera'])
    await session.waitFor(settings, 'receipt settings')
    await session.evaluate(`${settings}.click()`)
    const cloudOption = `Array.from(document.querySelectorAll('label')).find(label=>label.textContent.startsWith('Cloud First'))?.querySelector('input')`
    await session.waitFor(cloudOption, 'available Cloud First option')
    await session.evaluate(`${cloudOption}.click()`)
    await session.waitFor(`${cloudOption}.checked`, 'explicit eligible Cloud First preference')
    assert.equal(await session.evaluate('window.imageAiTest.eligibleChecks'), 1)
    assert.equal(await session.evaluate('window.imageAiTest.sampleChecks'), 0)
    assert.equal(await session.evaluate('window.imageAiTest.calls.length'), 0)
    await session.evaluate(`${settings}.click()`)
  }
  const chooseSyntheticImage = `new Promise(resolve=>{const canvas=document.createElement('canvas');canvas.width=200;canvas.height=80;canvas.getContext('2d').fillRect(0,0,200,80);canvas.toBlob(blob=>{const transfer=new DataTransfer();transfer.items.add(new File([blob],'synthetic.png',{type:'image/png'}));const input=document.querySelector('input[type=file]');input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));resolve()})})`
  if (trial) {
    const bytes = Buffer.from(trialBytes)
    bytes[bytes.length - 1] ^= 1
    const changed = path.join(output, 'synthetic-changed.png')
    await writeFile(changed, bytes)
    const setFile = async file => {
      const { root } = await session.send('DOM.getDocument')
      const { nodeId } = await session.send('DOM.querySelector', { nodeId: root.nodeId, selector: 'input[type=file]' })
      await session.send('DOM.setFileInputFiles', { nodeId, files: [file] })
      await session.waitFor('document.querySelector("img")?.complete', 'trial preview')
    }
    const finishLocalTrial = async () => {
      await session.waitFor(`document.body.innerText.includes("${localSource}") && document.body.innerText.includes("Saving is disabled")`, 'device test is read-only')
      assert(await session.evaluate('!window.imageAiTest.drafts && !document.body.innerText.includes("Confirm expense")'))
      await session.evaluate(`${action(['Finish test without saving'])}.click()`)
      await session.waitFor('!document.querySelector("[role=dialog]")', 'device test ends')
      assert.equal(await session.evaluate('window.imageAiTest.drafts'), 0)
    }
    for (const width of widths) {
      await viewport(width)
      await session.evaluate('window.showImageOperation("receipt-ocr","guest")')
      await session.waitFor(`document.querySelector("#receipt-file") && !document.querySelector('[aria-label="Cloud test"]')`, 'guest blocked from staging sample')
      assert(await session.evaluate(`!${sample} && !window.imageAiTest.sampleChecks && !window.imageAiTest.calls.length`))
      results.push({ width, guestNoSample: true })
      // Eligibility for downloading the sample never authorizes the subsequent upload.
      await session.evaluate('window.showImageOperation("receipt-ocr","used-after-load");window.imageAiTest.returnLocal=true')
      await session.waitFor(sample, 'sample before permission changes')
      assert(await session.evaluate(`${recognize}.disabled && ${deviceInstead}.disabled`))
      await session.evaluate(`${sample}.click()`)
      await session.waitFor('document.body.innerText.includes("Ready for cloud test")', 'verified sample before rechecking')
      await session.evaluate(`${recognize}.click()`)
      await session.waitFor('document.body.innerText.includes("Trial already used")', 'recheck prior to upload')
      await assertDeviceResult()
      await assertDetails({ eligible: 'Yes', reason: 'Cloud access not verified' })
      assert(await session.evaluate('window.imageAiTest.sampleChecks===1 && window.imageAiTest.eligibleChecks===1 && window.imageAiTest.confirmations===1 && !window.imageAiTest.calls.length'))
      results.push({ width, freshCheckBlockedUpload: true, retainedDeviceResult: true })
      for (const [state, message] of [['expired', 'Trial expired'], ['used', 'Trial already used'], ['denied', 'Could not verify access']]) {
        await session.evaluate(`window.showImageOperation("receipt-ocr","${state}")`)
        await session.waitFor(sample, 'restricted sample entry')
        await session.evaluate(`${sample}.click()`)
        await session.waitFor(`document.body.innerText.includes("${message}")`, 'restricted sample ' + state)
        assert(await session.evaluate(`${releasedReceipt} && window.imageAiTest.sampleChecks===1 && !window.imageAiTest.eligibleChecks &&
          !window.imageAiTest.confirmations && !window.imageAiTest.calls.length && (!${recognize} || ${recognize}.disabled) && !${action(['Enter manually'])}.disabled`))
        if (state !== 'denied') assert(await session.evaluate(`!${sample}`))
        results.push({ width, state, noImageOrUpload: true, manualAvailable: true })
      }
      await session.evaluate('window.showSuccessOperation("receipt-ocr")')
      await session.waitFor('document.querySelector("#start-capture")', 'capture trigger')
      await session.click('#start-capture')
      await session.waitFor('document.querySelector(\'[aria-label="Expense Receipt"]\')', 'receipt entry')
      assert(await session.evaluate(`document.querySelector('[aria-label="Enter fitness manually"]') && !document.querySelector('[aria-label="Exercise Fitness Screenshot"]')`))
      await session.click('[aria-label="Expense Receipt"]')
      await session.waitFor(sample, 'trial gate')
      assert(await session.evaluate('!window.imageAiTest.sampleChecks && !window.imageAiTest.eligibleChecks'))
      await delay(350)
      await session.shot(path.join(output,`trial-entry-${width}.png`))
      await setFile(changed)
      await session.evaluate(`${recognize}.click()`)
      await session.waitFor('document.body.innerText.includes("No image was sent")', 'reject a one-byte change')
      await delay(350)
      assert(await session.evaluate(`[...document.querySelectorAll('[role=status]')].some(el=>{const r=el.getBoundingClientRect();return el.textContent.includes("No image was sent")&&r.top>=0&&r.bottom<=innerHeight})`))
      assert.equal(await session.evaluate('window.imageAiTest.calls.length+window.imageAiTest.eligibleChecks+window.imageAiTest.confirmations'), 0)
      await session.shot(path.join(output,`trial-rejected-${width}.png`))
      await assertDetails({ engine: 'Unknown' })
      await session.evaluate(`${action(['Remove'])}.click()`)
      await session.waitFor(sample, 'ready for built-in trial sample')
      await session.evaluate(`{const button=${sample};button.click();button.click()}`)
      await session.waitFor('document.body.innerText.includes("Eligibility verified") && document.body.innerText.includes("Ready for cloud test") && document.querySelector("img")?.complete', 'original sample verified')
      assert(await session.evaluate(`!!${recognize} && !!${deviceInstead} && window.imageAiTest.sampleChecks===1 && !window.imageAiTest.eligibleChecks && !window.imageAiTest.calls.length`))
      await session.evaluate(`document.querySelector('[aria-label="Cloud test"]').scrollIntoView({block:'nearest'})`)
      assert(await session.evaluate(`[${recognize},${deviceInstead}].every(button=>{
        const rect=button.getBoundingClientRect()
        return !!button.closest('[aria-label="Cloud test"]') && rect.top>=0 && rect.bottom<=innerHeight && rect.right<=innerWidth
      })`))
      await session.shot(path.join(output,`trial-ready-${width}.png`))
      await session.evaluate(`window.imageAiTest.decline=true;${recognize}.click()`)
      assert(await session.evaluate('document.querySelector("img") && !window.imageAiTest.eligibleChecks && !window.imageAiTest.calls.length'))
      await session.evaluate('window.imageAiTest.decline=false')
      await session.evaluate('window.imageAiTest.code="success"')
      await session.evaluate(`{const button=${recognize};button.click();button.click()}`)
      await session.waitFor(`document.body.innerText.includes("${cloudSource}") && document.body.innerText.includes("Gemini completed") && document.body.innerText.includes("Saving is disabled")`, 'authorized synthetic edit')
      await assertDetails({ engine: cloudSource, eligible: 'Yes', sent: 'Yes', admission: 'Accepted', status: '200', id: correlation.slice(0, 8) })
      assert(await session.evaluate(`['Synthetic Cafe','14.70'].every(value=>[...document.querySelectorAll('input')].some(field=>field.value===value))`))
      assert.equal(await session.evaluate('window.imageAiTest.eligibleChecks'), 1)
      assert.equal(await session.evaluate('window.imageAiTest.calls.length'), 1)
      assert.equal(await session.evaluate('window.imageAiTest.drafts'), 0)
      assert(await session.evaluate('!document.querySelector("img")&&!document.body.innerText.includes("Confirm expense")'))
      await delay(350)
      await session.shot(path.join(output,`trial-edit-${width}.png`))
      await session.evaluate(`${action(['Finish test without saving'])}.click()`)
      await session.waitFor('!document.querySelector("[role=dialog]")', 'trial ends without saving')
      assert.equal(await session.evaluate('window.imageAiTest.drafts'), 0)
      results.push({ width, originalBytesVerified: true, trialHeaderVerified: true, boundedTimingsVerified: true, changedByteRejected: true,
        builtInSampleCheckedOnce: true, consentDeclinedBeforeSuccess: true, oneMockReceipt: true, admission: 'Accepted', correlationPrefixOnly: true, noDraftOrSave: true })
      await session.evaluate('window.showImageOperation("receipt-ocr","network")')
      await session.waitFor('document.querySelector("input[type=file]")', 'receipt form')
      await session.evaluate('localStorage.setItem("eden:receipt-route:local:synthetic-browser-only","smart");window.dispatchEvent(new Event("storage"))')
      await setFile(trialPath)
      await session.evaluate(`${recognize}.click()`)
      await session.waitFor('window.imageAiTest.localReads===1 && document.body.innerText.includes("Local reading could not finish")', 'incomplete Smart read')
      assert(await session.evaluate(`!!document.querySelector('img[alt="Receipt preview"]') && !${action(['Try Gemini'])} && !${sample} &&
        !window.imageAiTest.calls.length && !window.imageAiTest.eligibleChecks && !window.imageAiTest.sampleChecks`))
      await session.evaluate('localStorage.setItem("eden:receipt-route:local:synthetic-browser-only","cloud-first");window.dispatchEvent(new Event("storage"))')
      results.push({ width, stagingSmartNeverOffersGemini: true })
      await session.evaluate('window.showSuccessOperation("receipt-ocr")')
      await session.waitFor('document.querySelector("#start-capture")', 'takeover capture')
      await session.click('#start-capture')
      await session.waitFor('document.querySelector(\'[aria-label="Expense Receipt"]\')', 'takeover receipt')
      await session.click('[aria-label="Expense Receipt"]')
      await session.waitFor('document.querySelector("input[type=file]")', 'takeover input')
      await setFile(trialPath)
      await session.evaluate('window.imageAiTest.code="delayed";window.imageAiTest.returnLocal=true')
      await session.evaluate(`${recognize}.click()`)
      await session.waitFor('window.imageAiTest.calls.length===1 && document.body.innerText.includes("Waiting for Gemini")', 'delayed cloud')
      await delay(350)
      const takeover = action(['Use device now'])
      assert(await session.evaluate(`(()=>{const b=${takeover},r=b.getBoundingClientRect();return !b.disabled&&r.top>=0&&r.bottom<=innerHeight&&b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})()`))
      await session.shot(path.join(output,`trial-takeover-${width}.png`))
      await session.evaluate(`${takeover}.click()`)
      await session.waitFor(action(['Review Expense']), 'device took over')
      await assertDeviceResult()
      const takeoverDetails = { eligible: 'Yes', sent: 'Unknown', reason: 'User switched to device' }
      await assertDetails(takeoverDetails)
      assert(await session.evaluate(`!${recognize} && window.imageAiTest.calls.length===1 && window.imageAiTest.localReads===1`))
      await session.evaluate(`${action(['Review Expense'])}.click()`)
      await session.waitFor('document.body.innerText.includes("Tesseract · On Device")', 'device source')
      await session.evaluate('window.releaseTrial()')
      await delay(350)
      assert(await session.evaluate('window.imageAiTest.calls.length===1 && !document.body.textContent.includes("Gemini · Cloud") && document.body.innerText.includes("Local fallback")'))
      await assertDetails(takeoverDetails)
      await session.shot(path.join(output,`trial-device-edit-${width}.png`))
      await finishLocalTrial()
      results.push({ width, fitnessManualOnly: true, immediateDeviceSwitchVisible: true, ignoredLateCloudResult: true, noResend: true, deviceTrialNoSave: true, releasedDevicePreview: true })
      // 本机抛错时没有结果可恢复，用户必须还能重用同一张图。迟到的云端响应无权清除它。
      await session.evaluate('window.showImageOperation("receipt-ocr","delayed")')
      await session.waitFor('document.querySelector("#receipt-file")', 'takeover failure input')
      await setFile(trialPath)
      await session.evaluate(`${recognize}.click()`)
      await session.waitFor('window.imageAiTest.calls.length===1 && document.body.innerText.includes("Waiting for Gemini")', 'takeover failure pending')
      await session.evaluate(`${takeover}.click()`)
      await assertDeviceFallback(1)
      await session.evaluate('window.releaseTrial()')
      await delay(350)
      await assertDeviceFallback(1)
      assert(await session.evaluate(`!${recognize} && !window.imageAiTest.drafts`))
      results.push({ width, takeoverFailureRetainedPreview: true, ignoredLateCloudResult: true, noResend: true })
      for (const mode of ['timeout', 'offline', 'smart', 'edited', 'ordinary']) {
        const route = mode === 'smart' || mode === 'ordinary' ? 'smart' : 'cloud-first'
        await session.evaluate(`localStorage.setItem("eden:receipt-route:local:synthetic-browser-only","${route}");window.dispatchEvent(new Event("storage"));window.showSuccessOperation("receipt-ocr");window.imageAiTest.returnLocal=true`)
        await session.click('#start-capture')
        await session.waitFor('document.querySelector(\'[aria-label="Expense Receipt"]\')', 'local test receipt')
        await session.click('[aria-label="Expense Receipt"]')
        await session.waitFor('document.querySelector("input[type=file]")', 'local test input')
        if (mode === 'ordinary') {
          await session.evaluate(chooseSyntheticImage)
          await session.waitFor('document.querySelector("img")?.complete', 'unrelated image')
        } else await setFile(trialPath)
        if (mode === 'edited') {
          await session.evaluate(`window.originalPreview=document.querySelector("img").src;${action(['Rotate'])}.click()`)
          await session.waitFor('document.querySelector("img")?.src && document.querySelector("img").src!==window.originalPreview', 'edited receipt')
        }
        if (mode === 'offline') await session.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 })
        const read = mode === 'edited' ? deviceInstead : recognize
        await session.waitFor(`${read} && !${read}.disabled`, 'local trial read')
        await session.evaluate(`${read}.click()`)
        if (route !== 'smart') {
          await session.waitFor(action(['Review Expense']), 'local result for ' + mode)
          await assertDeviceResult()
          await session.evaluate(`${action(['Review Expense'])}.click()`)
        }
        if (mode === 'offline') await session.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 })
        await session.waitFor('document.body.innerText.includes("Tesseract · On Device")', 'local edit for ' + mode)
        if (mode === 'timeout' || mode === 'offline') {
          assert(await session.evaluate('document.body.innerText.includes("Cloud unavailable · Read on device") && document.body.innerText.includes("Local fallback")'))
          await assertDetails(mode === 'timeout'
            ? { eligible: 'Yes', sent: 'Yes', admission: 'Rejected', status: '504', reason: 'Cloud timeout', id: correlation.slice(0, 8) }
            : { reason: 'Offline' })
        } else await assertDetails({ mode: route === 'smart' ? 'Smart' : 'Cloud First' })
        assert(await session.evaluate(releasedReceipt))
        assert.equal(await session.evaluate('window.imageAiTest.calls.length'), mode === 'timeout' ? 1 : 0)
        assert.equal(await session.evaluate('window.imageAiTest.localReads'), 1)
        if (mode === 'ordinary') {
          assert(await session.evaluate(`!!${action(['Review'])} && !document.body.innerText.includes("Saving is disabled")`))
        } else await finishLocalTrial()
        results.push({ width, mode, deviceTrialNoSave: mode !== 'ordinary', ordinaryReviewUnaffected: mode === 'ordinary' })
      }
      await session.evaluate('localStorage.setItem("eden:receipt-route:local:synthetic-browser-only","cloud-first");window.dispatchEvent(new Event("storage"))')
      await session.evaluate('window.showImageOperation("receipt-ocr","network")')
      await session.waitFor('document.querySelector("input[type=file]")&&!document.querySelector("img")', 'reset trial form')
    }
  }
  if (!trial) for (const width of widths) {
    await viewport(width)
    for (const operation of ['receipt-ocr', 'fitness-screenshot', 'batch-transactions-screenshot']) {
      const cases = legacy ? [['request-key', 'temporarily unavailable']] : [['ai-forbidden', 'approved Google accounts'], ['ai-quota', 'allowance is currently unavailable'], ['provider-unknown', 'uncertain outcome'], ['request-in-progress', 'still being processed'], ['ai-busy', 'Previous request is still processing'], ['network', 'Check your connection'], ['request-key', 'Update EdenOS']]
      for (const [code, message] of cases) {
        await session.evaluate(`window.showImageOperation(${JSON.stringify(operation)},${JSON.stringify(code)})`)
        await session.waitFor('document.querySelector("input[type=file]") && !document.querySelector("img")', 'fresh image form')
        await session.evaluate(chooseSyntheticImage)
        await session.waitFor('document.querySelector("img")', 'synthetic image prepared')
        const hybrid = !legacy && operation === 'receipt-ocr'
        const read = hybrid ? recognize : originalAction
        const clickRead = `${read}.click()`
        assert.equal(await session.evaluate('window.imageAiTest.calls.length'), 0)
        await session.evaluate(clickRead)
        await session.waitFor(`document.body.textContent.includes(${JSON.stringify(message)})`, 'friendly guarded error')
        if (hybrid) await assertDeviceFallback(1)
        const waits = ['ai-busy','provider-unknown','request-in-progress'].includes(code)
        if (waits) {
          await session.waitFor('document.querySelector("[role=timer]")?.textContent.includes("00:02")', 'live countdown')
          if (hybrid) assert(await session.evaluate(`!${read}`))
          else {
            assert(await session.evaluate(`${read}.disabled`))
            await session.evaluate(clickRead)
          }
          assert.equal(await session.evaluate('window.imageAiTest.calls.length'), 1)
          await session.waitFor('!document.querySelector("[role=timer]")', 'countdown ended')
          assert.equal(await session.evaluate('window.imageAiTest.calls.length'), 1)
          await session.evaluate('window.imageAiTest.code = "network"')
        }
        if (hybrid) {
          assert(await session.evaluate(`!${read} && document.body.innerText.includes('won’t be sent again')`))
          await session.evaluate(`${deviceInstead}.click()`)
          await session.waitFor('window.imageAiTest.localReads===2 && document.body.innerText.includes("Local reading could not finish")', 'local retry')
          assert.equal(await session.evaluate('window.imageAiTest.calls.length'), 1)
          assert.equal(await session.evaluate('window.imageAiTest.confirmations'), 1)
        } else {
          if (code === 'provider-unknown') assert(await session.evaluate('document.body.innerText.includes("Starting a new request may use another")'))
          await session.evaluate(legacy ? clickRead : `{const button=${read};button.click();button.click()}`)
          await session.waitFor('window.imageAiTest.calls.length===2', 'one explicit retry or new request')
        }
        const check = await session.evaluate(`({sameKey:window.imageAiTest.calls.length>1&&window.imageAiTest.calls[0].key===window.imageAiTest.calls[1].key,operations:window.imageAiTest.calls.map(x=>x.operation),overflow:document.documentElement.scrollWidth>innerWidth+1,buttons:Array.from(document.querySelectorAll('button')).map(b=>({text:b.textContent,disabled:b.disabled}))})`)
        if (!hybrid) assert.equal(check.sameKey, code !== 'provider-unknown')
        if (legacy) {
          assert.equal(await session.evaluate('window.imageAiTest.calls.every(call=>call.key===undefined)'), true)
          await session.waitFor('document.body.textContent.includes("An EdenOS update is ready")', 'existing PWA update prompt')
          assert.equal(await session.evaluate('window.imageAiTest.updates'), 0)
          await session.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent==='Update now').click()`)
          await session.waitFor('window.imageAiTest.updates===1', 'explicit PWA update consent')
        }
        assert.deepEqual(check.operations, hybrid ? [operation] : [operation, operation])
        assert.equal(check.overflow, false)
        assert(check.buttons.every((b) => !b.disabled))
        if (code === 'ai-forbidden') await session.shot(path.join(output, `${width}-${operation}.png`), true)
        await session.evaluate(`Array.from(document.querySelectorAll('button')).find(b=>b.textContent===${JSON.stringify(operation === 'batch-transactions-screenshot' ? 'Cancel' : 'Enter manually')}).click()`)
        assert.equal(await session.evaluate('window.imageAiTest.manual'), 1)
        results.push({ width, operation, code, sameRetryKey: check.sameKey && !legacy, countdown: waits,
          legacyKeyAbsent: legacy, explicitUpdateOnly: legacy, manualExit: true, noOverflow: true,
          ...(hybrid ? { explicitConsents: 1, eligibilityChecks: 1, deviceFallbacks: 1, localRetries: 1, imageRetained: true } : {}) })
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
      const readImage = operation === 'receipt-ocr' ? recognize : originalAction
      await session.evaluate(`${readImage}.click()`)
      await session.waitFor('document.body.textContent.includes("Image reading timed out")', 'recoverable first upload timeout')
      await session.evaluate('window.imageAiTest.code="success"')
      if (operation === 'receipt-ocr') {
        await assertDeviceFallback(1)
        await session.evaluate(chooseSyntheticImage)
        await session.waitFor('document.body.textContent.includes("A cloud attempt was already requested")', 'same bytes blocked')
        assert(await session.evaluate(`!${recognize} && window.imageAiTest.calls.length===1`))
        await session.evaluate(chooseSyntheticImage.replace('width=200', 'width=201'))
        await session.waitFor('document.querySelector("img")?.naturalWidth===201', 'new image')
      }
      const startNew = operation === 'receipt-ocr' ? recognize : action(['Start new request'])
      await session.waitFor(`${startNew} && !${startNew}.disabled`, 'new request only on eligible image')
      assert(await session.evaluate('Boolean(document.querySelector("img"))'))
      await session.evaluate(`${startNew}.click()`)
      if (operation === 'receipt-ocr') {
        await session.waitFor('Array.from(document.querySelectorAll("button")).some(button=>button.textContent==="Review")', 'receipt editable candidate')
        assert(await session.evaluate('document.body.innerText.includes("Gemini · Cloud") && !window.imageAiTest.drafts && !document.body.innerText.includes("Technical Details")'))
        await session.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent==='Review').click()`)
      }
      const confirm = operation === 'receipt-ocr' ? 'Confirm expense' : operation === 'fitness-screenshot' ? 'Confirm exercise' : 'Confirm Transactions'
      await session.waitFor(`Array.from(document.querySelectorAll('button')).some(button=>button.textContent.startsWith(${JSON.stringify(confirm)}))`, 'original OCR review screen: ' + operation)
      const keys = await session.evaluate('window.imageAiTest.calls.map(call=>call.key)')
      assert.equal(keys.length, 2)
      assert(keys.every(Boolean) && keys[0] !== keys[1])
      if (operation === 'receipt-ocr') {
        assert(await session.evaluate(`!${sample} && !window.imageAiTest.sampleChecks && document.body.innerText.includes("${cloudSource}") && !document.body.innerText.includes("Technical Details")`))
        assert.equal(await session.evaluate('window.imageAiTest.eligibleChecks'), 2)
        assert.equal(await session.evaluate('window.imageAiTest.confirmations'), 2)
        assert.equal(await session.evaluate('window.imageAiTest.drafts'), 1)
      }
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
  if (!legacy && !trial) {
    await session.send('Page.reload')
    await session.waitFor('window.showImageOperation && !document.querySelector("img")', 'fresh form after reopening')
    assert.equal(await session.evaluate('window.imageAiTest.calls.length'), 0)
    await session.evaluate('window.showImageOperation("receipt-ocr","ai-busy")')
    await session.waitFor('document.querySelector("input[type=file]")', 'ready to reselect image')
    await session.evaluate(chooseSyntheticImage)
    await session.waitFor('document.querySelector("img")', 'reopened preview')
    await session.evaluate(`${recognize}.click()`)
    await session.waitFor('document.querySelector("[role=timer]")', 'server restores wait after reopening')
    await assertDeviceFallback(1)
    results.push({ width: 1440, operation: 'receipt-ocr', code: 'reopen', noAutomaticUpload: true, restoredServerWait: true })
  }
  assert.deepEqual(session.errors, [])
  assert(session.requests.every((url) => url.startsWith(origin) || url.startsWith('data:') || url.startsWith('blob:')))
  await writeFile(path.join(output, 'results.json'), JSON.stringify({ success: true, syntheticOnly: true, legacyBaseline: legacy ? baseline : null, results, cancelledLocalIntercepts, runtimeErrors: session.errors }, null, 2))
  console.log(JSON.stringify({ success: true, cases: results.length, legacy, widths, realAuth: false, realProvider: false }))
} catch (error) {
  if (session) {
    await session.shot(path.join(output, 'failure.png'), true)
    console.error(JSON.stringify({ message: error.message, syntheticBody: await session.evaluate('document.body.innerText.slice(0,1800)'), errors: session.errors }))
  }
  throw error
} finally { await session?.close(); await server.close() }

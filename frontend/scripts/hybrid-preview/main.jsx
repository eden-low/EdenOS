import { createRoot } from 'react-dom/client'
import { useEffect, useState } from 'react'
import { ScanLine, FlaskConical, ShieldCheck } from 'lucide-react'
import './preview.css'
import { OcrCameraSettings } from '../../src/components/capture/OcrCameraSettings'
import { ReceiptCaptureForm } from '../../src/components/capture/ReceiptCaptureForm'
import { ReceiptRecognitionInfo } from '../../src/components/capture/ReceiptRecognitionInfo'
import { ExpenseForm } from '../../src/components/capture/ExpenseForm'
import { ReviewExpense } from '../../src/components/capture/ReviewExpense'
import { FirebaseAuthContext } from '../../src/state/firebaseAuthContextDefinition'
import { Button } from '../../src/components/ui/button'
import { useReceiptRoute } from '../../src/ocr/useOcrMode'

// This entry is a separate loopback-only build. It never imports the real Firebase SDK.
const account = { uid: 'preview', isAnonymous: false }
const idle = () => {}
const nativeFetch = window.fetch.bind(window)
const mock = { scenario: 'success', count: 0, refresh: idle }
window.fetch = async (input, options) => {
  const url = new URL(input instanceof Request ? input.url : input, location.href)
  if (url.origin !== location.origin) throw Error('Offline preview')
  if (url.pathname === '/.netlify/functions/receipt-eligibility') {
    return Response.json({ eligible: mock.scenario !== 'denied' })
  }
  if (url.pathname === '/.netlify/functions/receipt-ocr') {
    const scenario = mock.scenario
    mock.count++
    mock.refresh()
    await new Promise(resolve => setTimeout(resolve, scenario === 'late' ? 28500 : 550))
    if (scenario === 'success' || scenario === 'late') {
      return Response.json({ merchant: 'Larch Cafe', amountSen: 1850, currency: 'MYR', category: 'food',
        receiptDate: '2026-12-05', decision: { direction: 'expense', status: 'paid', platform: 'Unknown', service: 'Retail', evidence: 'matched', reviewSen: 1850 }, amountIssue: null, fallbackUsed: false })
    }
    return Response.json({ code: scenario }, { status: scenario === 'ai-timeout' ? 504 : 429,
      headers: scenario === 'ai-busy' ? { 'Retry-After': '300', 'X-Image-AI-Request-State': 'unknown' } : {} })
  }
  if (url.pathname.startsWith('/ocr-assets/') || url.pathname.startsWith('/assets/')) return nativeFetch(input, options)
  throw Error('Preview does not send requests')
}

async function sample(incomplete) {
  const input = document.getElementById('receipt-file')
  if (!input) return
  const canvas = document.createElement('canvas')
  canvas.width = 960
  canvas.height = 1100
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, 960, 1100)
  ctx.fillStyle = '#111'
  const lines = ['LARCH CAFE', 'Date 2026-12-05', 'Coffee RM 10.00', 'Cake RM 8.50']
  if (!incomplete) lines.push('TOTAL RM 18.50', 'CASH RM 20.00', 'CHANGE RM 1.50')
  lines.forEach((line, index) => {
    ctx.font = index === 0 ? 'bold 62px Arial' : '48px Arial'
    ctx.fillText(line, 95, 150 + index * 119)
  })
  const image = await new Promise(resolve => canvas.toBlob(resolve))
  const transfer = new DataTransfer()
  transfer.items.add(new File([image], 'example.png', { type: 'image/png' }))
  input.files = transfer.files
  input.dispatchEvent(new Event('change', { bubbles: true }))
}

const routes = { smart: 'Smart', 'cloud-first': 'Cloud First', 'local-only': 'Local Only', manual: 'Manual' }
export function Lab() {
  const [route] = useReceiptRoute()
  const [step, setStep] = useState('scan')
  const [candidate, setCandidate] = useState()
  const [recognition, setRecognition] = useState()
  const [data, setData] = useState()
  const [count, update] = useState(mock.count)
  const [scenario, setScenario] = useState(mock.scenario)
  const [revision, setRevision] = useState(0)
  const [times, setTimes] = useState([])
  useEffect(() => {
    mock.refresh = () => update(mock.count)
    const timer = setInterval(() => {
      setTimes(performance.getEntriesByType('measure').filter(entry => entry.name.startsWith('eden:receipt:')))
    }, 500)
    return () => { clearInterval(timer); mock.refresh = idle }
  }, [])
  function reset() {
    mock.count = 0
    update(0)
    setRevision(current => current + 1)
    setCandidate(undefined)
    setRecognition(undefined)
    setData(undefined)
    performance.clearMeasures()
    setStep('scan')
  }
  return <main className="lab">
    <header><span><ScanLine size={24} /> Eden OS <small>4.4</small></span>
      <span className="safe"><ShieldCheck size={16}/> Local preview</span></header>
    <h1>Receipt recognition</h1>
    <p className="intro">Try a synthetic receipt. Local OCR runs on your device. Gemini and account access are simulated. Nothing is uploaded or saved as a transaction.</p>
    <div className="layout">
      <section className="panel controls">
        <div className="row settings-head"><h2>OCR &amp; Camera</h2><a href="#controls">Try a receipt ↓</a></div>
        <OcrCameraSettings />
      </section>
      <div className="workspace">
        <section id="controls" className="panel experiment">
          <h2><FlaskConical size={18}/> Test controls</h2>
          <label>Simulated cloud response
            <select id="scenario" value={scenario} onChange={event => { mock.scenario = event.target.value; setScenario(mock.scenario) }}>
              <option value="success">Success · fixed example</option>
              <option value="ai-timeout">Gateway timeout</option>
              <option value="ai-quota">Allowance exhausted</option>
              <option value="ai-busy">Cooldown · 5 minutes</option>
              <option value="provider">Service failure</option>
              <option value="denied">Access denied</option>
              <option value="late">Late success · 28.5 s</option>
            </select>
          </label>
          <div className="row"><span id="attempts">Mock uploads · {count}</span>
            <button id="reset" type="button" onClick={reset}>Reset example</button></div>
          {times.length > 0 && <div className="timings">{times.map(entry => <span key={entry.name}>{entry.name.split(':').at(-1)} {Math.round(entry.duration)} ms</span>)}</div>}
        </section>
        <section className="panel" data-eden-capture="true" data-state="open">
          {step === 'scan' && <>
            <h2>Receipt capture <small>{routes[route]}</small></h2>
            <div className="samples">
              <Button id="sample" type="button" variant="secondary" onClick={() => sample(false)}>Sample receipt</Button>
              <Button id="partial" type="button" variant="secondary" onClick={() => sample(true)}>Missing total</Button>
            </div>
            <ReceiptCaptureForm key={revision} onDirtyChange={idle} onCancel={reset}
              onManual={() => { setCandidate(undefined); setRecognition(undefined); setStep('edit') }}
              onContinue={(value, _source, info) => { setCandidate(value); setRecognition(info); setStep('edit') }} />
          </>}
          {step === 'edit' && <>
            <h2>{candidate ? 'Edit receipt expense' : 'Quick Expense'}</h2>
            {recognition && <ReceiptRecognitionInfo recognition={recognition} />}
            <ExpenseForm initialData={data} receiptCandidate={candidate} submitLabel="Review" onCancel={reset}
              onSubmit={value => { setData(value); setStep('review') }} />
          </>}
          {step === 'review' && <>
            <h2>Review · simulation only</h2>
            <ReviewExpense draft={{ data }} onEdit={() => setStep('edit')} onConfirm={async () => setStep('done')} isConfirming={false} error={null} />
          </>}
          {step === 'done' && <><h2>Simulation complete</h2><p>No transaction was saved.</p><Button onClick={reset}>Try another</Button></>}
        </section>
      </div>
    </div>
  </main>
}
if ('serviceWorker' in navigator) void navigator.serviceWorker.register('/preview-worker.js')
createRoot(document.getElementById('root')).render(<FirebaseAuthContext.Provider value={account}><Lab /></FirebaseAuthContext.Provider>)

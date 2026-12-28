import { useState } from 'react'
import { useCapturePrivacy } from '../../privacy/useCapturePrivacy'
import { usePrivacyLock } from '../../privacy/usePrivacyLock'
import { useLocalReceiptAccess } from '../../state/useLocalReceiptSession'
import { AppStatusScreen } from '../layout/AppStatusScreen'
import { Button } from '../ui/button'
import { ReceiptCaptureForm } from './ReceiptCaptureForm'
import { useReceiptRoute } from '../../ocr/useOcrMode'

const ignoreDirty = () => undefined

export function OfflineReceiptWorkspace({ uid, retry, onRetry }: { uid: string; retry: number; onRetry: () => void }) {
  const { verified, rechecking, generation } = useLocalReceiptAccess(uid, retry)
  const privacy = usePrivacyLock()

  if ((!verified && !rechecking) || !privacy.storageVerified) {
    return <AppStatusScreen status="offline" title="Receipt access is locked"
      message="Eden OS could not verify your saved session or device privacy settings. Reconnect and sign in again if prompted."
      onRetry={onRetry} />
  }

  // 仅已验证且尚未过期的同一会话能保留内存。重验结束前不能用 PIN 代替身份校验。
  return <LocalReceiptCheck key={generation} rechecking={rechecking} onRetry={onRetry} />
}

function ReceiptUnavailable({ onRetry, action, label }: { onRetry: () => void; action: () => void; label: string }) {
  return <AppStatusScreen status="offline" title="Cloud records are unavailable"
    message="You can check a receipt with the readers available on this device. Reconnect to open your cloud records. Nothing entered here is saved or queued."
    onRetry={onRetry}>
    <Button className="mt-3 sm:ml-3" onClick={action}>{label}</Button>
  </AppStatusScreen>
}

function LocalReceiptCheck({ rechecking, onRetry }: { rechecking: boolean; onRetry: () => void }) {
  const [route] = useReceiptRoute()
  const { concealed, locked, requestUnlock } = useCapturePrivacy()
  const [step, setStep] = useState<'closed' | 'receipt' | 'manual'>('closed')
  const [details, setDetails] = useState({ merchant: '', amount: '', currency: '', date: '' })

  if (step !== 'receipt' && (concealed || rechecking)) {
    if (!rechecking && locked) return <ReceiptUnavailable onRetry={onRetry} action={requestUnlock} label="Unlock financial values" />
    return <AppStatusScreen status="loading" title="Receipt details hidden"
      message={rechecking ? 'Checking your saved session.' : 'Return to this window to continue.'} />
  }

  if (step === 'closed') {
    return <ReceiptUnavailable onRetry={onRetry} action={() => setStep('receipt')} label="Read a receipt offline" />
  }

  return <main className="mx-auto min-h-dvh w-full max-w-lg px-4 py-8">
    <h1 className="text-xl font-semibold">Receipt Capture</h1>
    <p className="mb-5 mt-2 text-sm text-[var(--text-secondary)]">On-device check only. Reconnect to use the expense form. Closing this screen clears the image and any details entered here.</p>
    {step === 'manual' ? <div className="space-y-3">
      <h2 className="font-semibold">Check details manually</h2>
      <label className="form-label">Merchant<input className="form-control" autoComplete="off" value={details.merchant} onChange={event => setDetails({ ...details, merchant: event.target.value })} /></label>
      <label className="form-label">Amount<input className="form-control" inputMode="decimal" autoComplete="off" value={details.amount} onChange={event => setDetails({ ...details, amount: event.target.value })} /></label>
      <label className="form-label">Currency<input className="form-control" maxLength={3} autoComplete="off" value={details.currency} onChange={event => setDetails({ ...details, currency: event.target.value })} /></label>
      <label className="form-label">Receipt date<input className="form-control" type="date" autoComplete="off" value={details.date} onChange={event => setDetails({ ...details, date: event.target.value })} /></label>
      <Button variant="secondary" onClick={() => {
        setDetails({ merchant: '', amount: '', currency: '', date: '' })
        setStep(route === 'manual' ? 'closed' : 'receipt')
      }}>Back</Button>
    </div> : <>
      {rechecking && <p role="status">Checking your saved session.</p>}
      <div data-eden-capture data-state="open" hidden={rechecking}>
        <ReceiptCaptureForm localOnly rechecking={rechecking} onDirtyChange={ignoreDirty} onCancel={() => setStep('closed')} onManual={() => setStep('manual')} />
      </div>
    </>}
  </main>
}

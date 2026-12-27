import { useEffect, useState } from 'react'
import { usePrivacyLock } from '../../privacy/usePrivacyLock'
import { useLocalReceiptSession } from '../../state/useLocalReceiptSession'
import { AppStatusScreen } from '../layout/AppStatusScreen'
import { Button } from '../ui/button'
import { ReceiptCaptureForm } from './ReceiptCaptureForm'
import { useReceiptRoute } from '../../ocr/useOcrMode'

const ignoreDirty = () => undefined

export function OfflineReceiptWorkspace({ uid, retry, onRetry }: { uid: string; retry: number; onRetry: () => void }) {
  const authorized = useLocalReceiptSession(uid, retry)
  const privacy = usePrivacyLock()

  if (!authorized || !privacy.storageVerified) {
    return <AppStatusScreen status="offline" title="Receipt access is locked"
      message="Eden OS could not verify your saved session or device privacy settings. Reconnect and sign in again if prompted."
      onRetry={onRetry} />
  }

  if (privacy.locked) {
    return <ReceiptUnavailable onRetry={onRetry} action={privacy.requestUnlock} label="Unlock financial values" />
  }

  return <LocalReceiptCheck onRetry={onRetry} />
}

function ReceiptUnavailable({ onRetry, action, label }: { onRetry: () => void; action: () => void; label: string }) {
  return <AppStatusScreen status="offline" title="Cloud records are unavailable"
    message="You can check a receipt with the readers available on this device. Reconnect to open your cloud records. Nothing entered here is saved or queued."
    onRetry={onRetry}>
    <Button className="mt-3 sm:ml-3" onClick={action}>{label}</Button>
  </AppStatusScreen>
}

function LocalReceiptCheck({ onRetry }: { onRetry: () => void }) {
  const [route] = useReceiptRoute()
  const [step, setStep] = useState<'closed' | 'receipt' | 'manual'>('closed')

  useEffect(() => {
    const close = () => setStep('closed')
    const onVisibility = () => { if (document.visibilityState === 'hidden') close() }
    window.addEventListener('pagehide', close)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('pagehide', close)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  if (step === 'closed') {
    return <ReceiptUnavailable onRetry={onRetry} action={() => setStep('receipt')} label="Read a receipt offline" />
  }

  return <main className="mx-auto min-h-dvh w-full max-w-lg px-4 py-8">
    <h1 className="text-xl font-semibold">Receipt Capture</h1>
    <p className="mb-5 mt-2 text-sm text-[var(--text-secondary)]">On-device check only. Reconnect to use the expense form. Closing this screen clears the image and any details entered here.</p>
    {step === 'manual' ? <div className="space-y-3">
      <h2 className="font-semibold">Check details manually</h2>
      <label className="form-label">Merchant<input className="form-control" autoComplete="off" /></label>
      <label className="form-label">Amount<input className="form-control" inputMode="decimal" autoComplete="off" /></label>
      <label className="form-label">Currency<input className="form-control" maxLength={3} autoComplete="off" /></label>
      <label className="form-label">Receipt date<input className="form-control" type="date" autoComplete="off" /></label>
      <Button variant="secondary" onClick={() => setStep(route === 'manual' ? 'closed' : 'receipt')}>Back</Button>
    </div> : <div data-eden-capture data-state="open">
      <ReceiptCaptureForm localOnly onDirtyChange={ignoreDirty} onCancel={() => setStep('closed')} onManual={() => setStep('manual')} />
    </div>}
  </main>
}

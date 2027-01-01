import { useState } from 'react'
import { useCaptureExit, useCapturePrivacy } from '../../privacy/useCapturePrivacy'
import { usePrivacyLock } from '../../privacy/usePrivacyLock'
import { useLocalReceiptAccess } from '../../state/useLocalReceiptSession'
import { AppStatusScreen } from '../layout/AppStatusScreen'
import { Button } from '../ui/button'
export function OfflineReceiptWorkspace({ uid, retry, onRetry }: { uid: string; retry: number; onRetry: () => void }) {
  const { verified, rechecking, generation } = useLocalReceiptAccess(uid, retry)
  const privacy = usePrivacyLock()

  if ((!verified && !rechecking) || !privacy.storageVerified) {
    return <AppStatusScreen status="offline" title="Receipt access is locked"
      message="Eden OS could not verify your saved session or device privacy settings. Reconnect and sign in again if prompted."
      onRetry={onRetry} />
  }

  // 仅已验证且尚未过期的同一会话能保留内存。重验结束前不能用 PIN 代替身份校验。
  return <ManualCheck key={generation} rechecking={rechecking} onRetry={onRetry} />
}

function ReceiptUnavailable({ onRetry, action, label }: { onRetry: () => void; action: () => void; label: string }) {
  return <AppStatusScreen status="offline" title="Cloud records are unavailable"
    message="Cloud recognition needs a connection. You can enter details manually. Reconnect to open your cloud records. Nothing entered here is saved or queued."
    onRetry={onRetry}>
    <Button className="mt-3 sm:ml-3" onClick={action}>{label}</Button>
  </AppStatusScreen>
}

function ManualCheck({ rechecking, onRetry }: { rechecking: boolean; onRetry: () => void }) {
  const { concealed, locked, requestUnlock } = useCapturePrivacy()
  const [step, setStep] = useState<'closed' | 'manual'>('closed')
  const [details, setDetails] = useState({ merchant: '', amount: '', currency: '', date: '' })

  useCaptureExit(() => {
    setDetails({ merchant: '', amount: '', currency: '', date: '' })
    setStep('closed')
  })
  if (concealed || rechecking) {
    if (!rechecking && locked) return <ReceiptUnavailable onRetry={onRetry} action={requestUnlock} label="Unlock financial values" />
    return <AppStatusScreen status="loading" title="Receipt details hidden"
      message={rechecking ? 'Checking your saved session.' : 'Return to this window to continue.'} />
  }

  if (step === 'closed') {
    return <ReceiptUnavailable onRetry={onRetry} action={() => setStep('manual')} label="Enter manually offline" />
  }

  return <main className="mx-auto min-h-dvh w-full max-w-lg px-4 py-8">
    <h1 className="text-xl font-semibold">Receipt Capture</h1>
    <p className="mb-5 mt-2 text-sm text-[var(--text-secondary)]">Manual entry only. Nothing is saved or queued. Reconnect to use the expense form.</p>
    <div className="space-y-3">
      <h2 className="font-semibold">Check details manually</h2>
      <label className="form-label">Merchant<input className="form-control" autoComplete="off" value={details.merchant} onChange={event => setDetails({ ...details, merchant: event.target.value })} /></label>
      <label className="form-label">Amount<input className="form-control" inputMode="decimal" autoComplete="off" value={details.amount} onChange={event => setDetails({ ...details, amount: event.target.value })} /></label>
      <label className="form-label">Currency<input className="form-control" maxLength={3} autoComplete="off" value={details.currency} onChange={event => setDetails({ ...details, currency: event.target.value })} /></label>
      <label className="form-label">Receipt date<input className="form-control" type="date" autoComplete="off" value={details.date} onChange={event => setDetails({ ...details, date: event.target.value })} /></label>
      <Button variant="secondary" onClick={() => {
        setDetails({ merchant: '', amount: '', currency: '', date: '' })
        setStep('closed')
      }}>Back</Button>
    </div>
  </main>
}

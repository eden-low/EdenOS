import { useEffect, useRef, useState } from 'react'
import { useOcrMode, ocrModes } from '../../ocr/useOcrMode'
import { ocrResourceStatus, paddleBytes, prepareOcrResources } from '../../ocr/ocrResources'
import { Button } from '../ui/button'
import { InlineError } from '../ui/InlineError'

const options = {
  lightweight: ['Lightweight', 'Read on this device with the smaller reader. Its files may be needed on first use.'],
  smart: ['Smart', 'Start with the smaller reader. Use Enhanced only if the complete package is already saved and the result needs it.'],
  enhanced: ['Enhanced', 'Use both readers. Prepare the larger package below before scanning.'],
  manual: ['Manual', 'Enter receipt details yourself. No recognition files are downloaded.'],
} as const
const size = (bytes: number) => (bytes / 1_000_000).toFixed(1) + ' MB'

export function OcrCameraSettings({ embedded = false, allowPreparation = true }: { embedded?: boolean; allowPreparation?: boolean }) {
  const [mode, setMode] = useOcrMode()
  const [status, setStatus] = useState<Awaited<ReturnType<typeof ocrResourceStatus>> | null>(null)
  const [error, setError] = useState(false)
  const [online, setOnline] = useState(navigator.onLine)
  const [progress, setProgress] = useState<number | null>(null)
  const operation = useRef<AbortController | null>(null)
  const total = paddleBytes()

  useEffect(() => {
    const check = new AbortController()
    const refresh = () => {
      setOnline(navigator.onLine)
      if (!operation.current) void ocrResourceStatus(check.signal).then(next => { if (!check.signal.aborted) setStatus(next) })
    }
    refresh()
    window.addEventListener('online', refresh)
    window.addEventListener('offline', refresh)
    navigator.serviceWorker?.addEventListener('controllerchange', refresh)
    return () => {
      check.abort()
      operation.current?.abort()
      operation.current = null
      window.removeEventListener('online', refresh)
      window.removeEventListener('offline', refresh)
      navigator.serviceWorker?.removeEventListener('controllerchange', refresh)
    }
  }, [])

  async function prepare() {
    if (!allowPreparation || operation.current) return
    const job = new AbortController()
    operation.current = job
    setProgress(status?.bytes ?? 0)
    setError(false)
    try { await prepareOcrResources(job.signal, setProgress) }
    catch { if (!job.signal.aborted) setError(true) }
    finally {
      if (operation.current === job) {
        setProgress(null)
        const next = await ocrResourceStatus(new AbortController().signal)
        if (operation.current === job) {
          operation.current = null
          setStatus(next)
        }
      }
    }
  }

  return <div className="my-4 grid gap-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-primary)] p-4">
    {embedded && <h3 className="font-semibold">OCR &amp; Camera</h3>}
    <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
      <strong className="font-semibold">OCR Beta.</strong> Receipt reading runs on this device.
      Check the merchant, amount and date before confirming. Electronic payment screenshots may need manual entry.
    </p>
    <fieldset className="grid gap-2">
      <legend className="mb-2 text-sm font-semibold">Receipt reading mode</legend>
      {ocrModes.map(option => <label key={option} className="flex min-h-11 items-start gap-3 rounded-xl border border-[var(--border-subtle)] p-2.5">
        <input type="radio" name="receipt-reading-mode" className="mt-1 accent-[var(--accent)]" checked={mode === option}
          onChange={() => setMode(option)} />
        <span className="min-w-0"><span className="block text-sm font-semibold">{options[option][0]}</span>
          <span className="block text-xs leading-relaxed text-[var(--text-secondary)]">{options[option][1]}</span></span>
      </label>)}
    </fieldset>
    <section aria-label="Enhanced OCR resources" className="grid gap-2 text-sm">
      <h4 className="font-semibold">Enhanced resources {total > 0 && '· ' + size(total)}</h4>
      <p role="status">
        {!status ? 'Checking this device…' : status.state === 'ready' ? 'Ready on this device. The Enhanced files are available offline.'
          : status.state === 'unavailable' ? 'Enhanced is unavailable here. Reopen Eden OS after the app update finishes, or use Lightweight or Manual.'
            : size(status.bytes) + ' saved. ' + (online && allowPreparation ? 'Prepare the remaining files before using Enhanced.' : 'Reconnect to your workspace to prepare the remaining files.')}
      </p>
      {error && <InlineError message="The download could not be verified. Try again, or use Lightweight or Manual." />}
      {progress !== null && <>
        <progress className="w-full" max={total || 1} value={progress} aria-label="Enhanced download progress" />
        <p>{size(progress)} of {size(total)}</p>
        <Button type="button" variant="secondary" onClick={() => operation.current?.abort()}>Cancel download</Button>
      </>}
      {progress === null && status?.state === 'missing' && online && allowPreparation &&
        <Button type="button" variant="secondary" onClick={() => void prepare()}>{error ? 'Retry download' : 'Prepare Enhanced'}</Button>}
    </section>
    <p className="text-xs leading-relaxed text-[var(--text-secondary)]">Camera permission is requested when you take a photo. You can also choose a photo or enter the details manually.</p>
  </div>
}

import { engines, takeoverLabel, type ReceiptRecognition } from '../../ocr/receiptRecognition'
import { stagingBuildInfo } from '../../pwa/stagingBuildInfo'

const routes = { 'cloud-first': 'Cloud First', smart: 'Smart', 'local-only': 'Local Only', manual: 'Manual' }
function observed(value?: boolean | null) {
  return value === true ? 'Yes' : value === false ? 'No' : 'Unknown'
}

function TechnicalDetails({ data }: { data: ReceiptRecognition }) {
  const flags = data.diagnostics
  const rows = [
    ['Engine', data.engine && engines[data.engine]],
    ['Selected mode', routes[data.route]],
    ['Total elapsed', data.elapsedMs == null ? undefined : data.elapsedMs + ' ms'],
    ['Eligibility completed', observed(data.eligibility)],
    ['Cloud request sent', observed(data.sent)],
    ['Server admission', data.admission],
    ['HTTP status', data.http],
    ['Local takeover', data.takeover ? 'Yes' : 'No'],
    ['Takeover reason', data.takeover ? takeoverLabel(data.takeover) : 'None'],
    ['Correlation ID', data.correlation],
    ...(flags ? [
      ['Model amount present', observed(flags.modelAmountPresent)],
      ['Currency in evidence', observed(flags.modelCurrencyPresent)],
      ['Final amount evidence', observed(flags.finalAmountEvidencePresent)],
      ['Payment status detected', flags.paymentStatusDetected],
      ['Amount gate', flags.amountRejectedReason],
      ['Server review amount', observed(flags.serverReviewAmountPresent)],
      ['Client amount cleared', observed(flags.clientAmountCleared)],
      ['Direction conflict', observed(flags.directionConflict)],
      ['Currency conflict', observed(flags.currencyConflict)],
      ['Payment confirmation needed', observed(flags.manualConfirmationRequired)],
    ] : []),
  ] as const
  return <details className="mt-2 min-w-0 text-sm text-[var(--text-secondary)]">
    <summary className="cursor-pointer py-2 font-semibold">Technical Details</summary>
    <dl className="grid gap-2 text-xs">{rows.map(([label, value]) =>
      <div className="flex flex-wrap justify-between gap-x-2" key={label}>
        <dt>{label}</dt><dd className="max-w-full text-right font-medium break-words text-[var(--text-primary)]">{value ?? 'Unknown'}</dd>
      </div>)}</dl>
    <p className="mt-2 text-xs">Cloud request refers to the receipt upload. Only a server response can confirm admission.</p>
  </details>
}

export function ReceiptRecognitionInfo({ recognition }: { recognition: ReceiptRecognition }) {
  const { engine, takeover } = recognition
  return <div className="my-2 min-w-0 text-sm">
    {engine && <strong className="block text-[var(--accent-soft)]">{engines[engine]}</strong>}
    {takeover && <p>{takeover === 'user' ? 'Switched to device' : 'Cloud unavailable · Read on device'}</p>}
    {recognition.paymentConfirmedByUser && <p>Payment confirmed by you · 付款由你确认</p>}
    {stagingBuildInfo && <>
      {(engine === 'gemini' || takeover) && <p role="status" className="font-medium">
        {engine === 'gemini' ? 'Gemini completed' : 'Local fallback'}
      </p>}
      <TechnicalDetails data={recognition} />
    </>}
  </div>
}

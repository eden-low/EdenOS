export function ImageAiRetryNotice({ seconds, needsNewRequest }: { seconds: number; needsNewRequest: boolean }) {
  const minutes = String(Math.floor(seconds / 60)).padStart(2, '0')
  const remainder = String(seconds % 60).padStart(2, '0')
  return (
    <>
      {seconds > 0 && <p className="mt-2 text-sm text-[var(--text-secondary)]" role="timer" aria-live="off">
        Try again in {minutes}:{remainder}.
      </p>}
      {needsNewRequest && <p className="mt-2 text-sm text-[var(--text-muted)]">
        Starting a new request may use another image AI attempt from your allowance.
      </p>}
    </>
  )
}

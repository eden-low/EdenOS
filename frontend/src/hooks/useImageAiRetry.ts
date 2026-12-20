import { useEffect, useState } from 'react'
import type { ImageAiRequestState } from '../services/imageAiTransport'

interface RetryFailure {
  code: string
  requestState?: ImageAiRequestState
  retryAfter?: number
}

export function useImageAiRetry() {
  const [retryAt, setRetryAt] = useState(0)
  const [now, setNow] = useState(Date.now)
  const [needsNewRequest, setNeedsNewRequest] = useState(false)
  const seconds = Math.max(0, Math.ceil((retryAt - now) / 1000))

  useEffect(() => {
    if (!seconds) return
    const timer = window.setTimeout(() => setNow(Date.now()), Math.min(1000, Math.max(1, retryAt - Date.now())))
    return () => window.clearTimeout(timer)
  }, [now, retryAt, seconds])

  function recordFailure({ code, requestState, retryAfter }: RetryFailure) {
    const current = Date.now()
    setNow(current)
    setRetryAt(current + (retryAfter ?? 0) * 1000)
    setNeedsNewRequest(code === 'request-processed' || code === 'provider-unknown' ||
      requestState === 'not-sent' || requestState === 'ended' || requestState === 'retired')
  }

  return { seconds, needsNewRequest, recordFailure, isWaiting: () => Date.now() < retryAt,
    replaceAfterFailure: () => setNeedsNewRequest(true) }
}

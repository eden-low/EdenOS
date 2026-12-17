import { ImageAiError } from './imageAiBudget'

// Keep time for accounting and the platform response within the browser's existing request window.
const platformMarginMs = 5000, settlementMs = 4000, maximumResponseMs = 45000
export function remainingUntil(deadline: number): () => number {
  const monotonicEnd = performance.now() + (deadline - Date.now())
  return () => Math.min(deadline - Date.now(), monotonicEnd - performance.now())
}

export interface ImageRequestTime {
  deadline(phase: 'model' | 'response', requireLive?: boolean): number
}

/** 仅接受服务端原生 context；单调时钟使回拨或增长的样本不能延长入场预算。 */
export function createImageRequestTime(readRemaining?: () => number): ImageRequestTime | null {
  const entered = performance.now()
  function read(): number | null {
    try {
      const value = readRemaining?.()
      return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 900000 ? value : null
    } catch { return null }
  }
  const initial = read()
  if (initial === null || initial <= platformMarginMs + settlementMs) return null
  let platformEnd = entered + initial
  const responseCap = entered + maximumResponseMs
  return { deadline(phase, requireLive = false) {
    const live = read(), now = performance.now()
    if (live === null && requireLive) throw new ImageAiError('ai-timeout', 504)
    if (live !== null) platformEnd = Math.min(platformEnd, now + live)
    const left = Math.min(responseCap, platformEnd - platformMarginMs) -
      (phase === 'model' ? settlementMs : 0) - now
    if (left <= 0) throw new ImageAiError('ai-timeout', 504)
    return Date.now() + left
  } }
}

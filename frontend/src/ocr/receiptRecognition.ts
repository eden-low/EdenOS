import type { ReceiptRoute } from './useOcrMode'
import type { LocalReceipt } from './localReceipt'
import type { ReceiptOcrErrorCode } from '../services/receiptOcrService'

export type TrialState = 'ready' | 'expired' | 'used'
export type CloudObservation = {
  eligibility?: boolean | null
  sent?: boolean | null
  admission?: 'Accepted' | 'Rejected'
  http?: number
  correlation?: string
  trial?: TrialState
}
export type ObserveCloud = (observation: CloudObservation) => void
export type TakeoverReason = ReceiptOcrErrorCode | 'user' | 'offline' | 'cooldown'
export const engines = {
  gemini: 'Gemini · Cloud',
  tess: 'Tesseract · On Device',
  paddle: 'PaddleOCR · Enhanced',
  both: 'Tesseract · On Device + PaddleOCR · Enhanced',
} as const
export type ReceiptEngine = keyof typeof engines
export function localEngine(read: Pick<LocalReceipt, 'engine' | 'crossChecked'>): ReceiptEngine {
  return read.crossChecked ? 'both' : read.engine
}
export interface ReceiptRecognition extends CloudObservation {
  diagnostics?: import('../types/receipt').ReceiptCandidate['diagnostics']
  paymentConfirmedByUser?: boolean
  engine?: ReceiptEngine
  route: ReceiptRoute
  elapsedMs?: number
  takeover?: TakeoverReason
}

export function takeoverLabel(reason: TakeoverReason) {
  switch (reason) {
    case 'user': return 'User switched to device'
    case 'offline': return 'Offline'
    case 'cooldown': return 'Cloud cooldown'
    case 'ai-timeout': return 'Cloud timeout'
    case 'provider-unknown': return 'Cloud outcome unknown'
    case 'ai-quota': return 'Cloud allowance unavailable'
    case 'ai-busy': case 'request-in-progress': return 'Cloud busy'
    case 'budget-unavailable': return 'Allowance check unavailable'
    case 'auth': case 'ai-forbidden': return 'Cloud access not verified'
    case 'network': return 'Network unavailable'
    case 'request-processed': return 'Request already processed'
    case 'ai-disabled': case 'not-configured': return 'Cloud unavailable'
    default: return 'Cloud reading failed'
  }
}

// Only retain bounded, presentation-safe observations from our own response headers.
export function receiptResponseEvidence(response: Response, complete = false): CloudObservation {
  const admission = response.headers.get('X-EdenOS-Admission')
  const id = response.headers.get('X-EdenOS-Correlation')
  return {
    sent: true,
    ...(response.status >= 100 && response.status <= 599 ? { http: response.status } : {}),
    ...(admission === 'accepted' ? { admission: 'Accepted' } : admission === 'rejected' ? { admission: 'Rejected' } : {}),
    ...(id && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)
      ? { correlation: complete ? id : id.slice(0, 8) } : {}),
  }
}

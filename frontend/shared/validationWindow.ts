export const validationMs = 72 * 60 * 60 * 1000
export const validationCount = 8
export const validationStates = ['unopened', 'ready', 'waiting', 'held', 'halted', 'complete', 'expired'] as const
export const reviewDetails = ['review-merchant', 'review-category', 'review-date'] as const
export const holdReasons = ['missing', 'withheld', 'evidence', 'no-review', 'amount-risk', 'direction-risk',
  'payment-risk', 'unverified', 'settlement', 'original-required'] as const
export type HoldReason = typeof holdReasons[number]
// UI-only, never a draft field, score, durable document or timing trace.
export const evidenceDetails = ['schema-invalid', 'model-ambiguous', 'context-money', 'wallet-conflict',
  'competing-total', 'direction-conflict', 'currency-conflict', 'multiple-numbers', 'no-number',
  'no-currency', 'number-mismatch', 'excluded-line', 'missing-anchor', 'blocked-context'] as const
export type EvidenceDetail = typeof evidenceDetails[number]
export interface ValidationAmount {
  detail?: EvidenceDetail
  candidateSen: number | null
  currency: string | null
  phase: 'missing' | 'invalid' | 'extracted'
  serverReviewSen: number | null
  serverExpenseSen: number | null
}

export interface ValidationStatus {
  todayRemaining?: number
  sendableNow?: 0 | 1
  state: typeof validationStates[number]
  used: number
  approved: number
  reviewed?: number
  failed?: number
  failureRef?: string
  withheldRef?: string
  holdReason?: HoldReason
  expiresAt: number
}
export type ValidationAction = 'status' | 'open' | 'approve' | 'review-failed' | 'review-withheld' | 'stop' | typeof reviewDetails[number]

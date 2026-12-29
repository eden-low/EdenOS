export const validationMs = 72 * 60 * 60 * 1000
export const validationCount = 8
export const validationStates = ['unopened', 'ready', 'waiting', 'held', 'halted', 'complete', 'expired'] as const
export const reviewDetails = ['review-merchant', 'review-category', 'review-date'] as const
export const holdReasons = ['missing', 'withheld', 'evidence', 'no-review', 'amount-risk', 'direction-risk',
  'payment-risk', 'unverified', 'settlement', 'original-required'] as const
export type HoldReason = typeof holdReasons[number]
export interface ValidationStatus {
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

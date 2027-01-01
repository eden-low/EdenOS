// Staging validation metadata only. Never passed to an extraction provider.
export const samples = ['GrabFood', 'GrabCar', 'GrabMart', 'TNG Payment', 'DuitNow Transfer',
  'Apple Services', 'ShopeePay', 'Refund', 'Cashback', 'Other'] as const
export const outcomes = ['Passed', 'Partial', 'Missing Amount', 'Wrong Amount', 'Wrong Direction',
  'Wrong Merchant', 'Wrong Category', 'Wrong Date', 'Sample Mismatch', 'Technical Failure', 'Skipped', 'Unknown'] as const
export const stopReasons = ['owner', 'privacy', 'amount', 'direction', 'duplicate', 'billing', 'identity'] as const
export const diagnosticStates = ['unopened', 'ready', 'waiting', 'held', 'halted', 'complete', 'expired'] as const
export const diagnosticReasons = [...stopReasons, 'settlement', 'budget', 'unknown', 'original-required',
  'mismatch', 'review', 'blank', 'technical', 'busy'] as const
export type Sample = typeof samples[number]
export type Outcome = typeof outcomes[number]
export type StopReason = typeof stopReasons[number]
export type DiagnosticAction = { action: 'open'; confirm: true } |
  { action: 'stop'; reason: StopReason; confirm: true } |
  { action: 'review'; outcome: Outcome; proof: string; confirm: true }
export interface DiagnosticStatus {
  state: typeof diagnosticStates[number]
  used: number
  remaining: number
  passed: number
  partial: number
  failed: number
  skipped: number
  mismatched: number
  pending: 0 | 1
  todayRemaining: number
  sendableNow: 0 | 1
  expiresAt: number | null
  sample?: Sample
  recoveryProof?: string
  reason?: typeof diagnosticReasons[number]
}

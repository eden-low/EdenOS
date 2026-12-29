export const validationMs = 72 * 60 * 60 * 1000
export const validationCount = 8
export const validationStates = ['unopened', 'ready', 'waiting', 'held', 'halted', 'complete', 'expired'] as const
export interface ValidationStatus {
  state: typeof validationStates[number]
  used: number
  approved: number
  expiresAt: number
}
export type ValidationAction = 'status' | 'open' | 'approve' | 'stop'

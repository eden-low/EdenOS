import { expect, it, vi } from 'vitest'
import { readDiagnosticStatus } from './diagnosticAccess'

vi.mock('../lib/firebase', () => ({ firebaseInitialization: { status: 'disabled' } }))

const ready = { state: 'ready', used: 4, remaining: 1, passed: 1, partial: 1, failed: 0,
  skipped: 1, mismatched: 1, pending: 0, todayRemaining: 1, sendableNow: 1, expiresAt: Date.now() + 60000 }
const held = { ...ready, state: 'held', sample: 'Refund', sendableNow: 0, used: 5, remaining: 0, pending: 1 }

it('keeps counters distinct and drops any extra fields returned with status', () => {
  expect(readDiagnosticStatus({ ...ready, validationAmount: {}, model: 'unexpected' })).toEqual(ready)
  expect(readDiagnosticStatus({ ...held, reason: 'blank', recoveryProof: 'f'.repeat(64) })?.pending).toBe(1)
  expect(readDiagnosticStatus({ ...held, reason: 'technical', recoveryProof: 'd'.repeat(64) })?.reason).toBe('technical')
  expect(readDiagnosticStatus({ ...held, reason: 'mismatch' })?.sample).toBe('Refund')
  expect(readDiagnosticStatus({ ...held, state: 'halted', reason: 'settlement' })?.state).toBe('halted')
})

it.each([
  null, { used: 3, remaining: 5, approved: 0, failed: 2, state: 'halted', reviewed: 2 },
  { ...ready, pending: 1 }, { ...ready, todayRemaining: 0 }, { ...ready, state: 'expired' },
  { ...ready, state: 'halted' }, { ...ready, used: 5 }, { ...ready, remaining: 2 },
  { ...ready, failed: -1, passed: 2 }, { ...ready, recoveryProof: 'a'.repeat(64) },
  { ...held, reason: 'technical' }, { ...held, reason: 'technical', recoveryProof: 'bad' },
  { ...held, reason: 'blank', recoveryProof: 'bad' }, { ...held, reason: 'blank', sample: 'invalid' },
  { ...held, reason: 'settlement', recoveryProof: 'f'.repeat(64) },
  { ...held, reason: 'original-required', recoveryProof: 'c'.repeat(64) },
  { ...held, reason: 'mismatch', recoveryProof: 'd'.repeat(64) },
])('rejects legacy, inconsistent or unsafe status %j', status => {
  expect(readDiagnosticStatus(status)).toBeUndefined()
})

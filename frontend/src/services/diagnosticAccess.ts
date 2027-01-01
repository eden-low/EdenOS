import { diagnosticReasons, diagnosticStates, samples, type DiagnosticAction, type DiagnosticStatus } from '../../shared/diagnosticValidation'
import { firebaseInitialization } from '../lib/firebase'
import { stagingBuildInfo } from '../pwa/stagingBuildInfo'

declare const __EDEN_DIAGNOSTIC_4415__: boolean
export const diagnosticBuild = typeof __EDEN_DIAGNOSTIC_4415__ !== 'undefined' && __EDEN_DIAGNOSTIC_4415__ && stagingBuildInfo !== null

export function readDiagnosticStatus(value: unknown): DiagnosticStatus | undefined {
  if (!value || typeof value !== 'object') return
  const { state, used, remaining, passed, partial, failed, skipped, mismatched, pending, todayRemaining, sendableNow,
    expiresAt, sample, recoveryProof, reason } = value as DiagnosticStatus
  if (!diagnosticStates.includes(state) ||
    ![used, remaining, passed, partial, failed, skipped, mismatched, pending, todayRemaining].every(n => Number.isSafeInteger(n) && n >= 0) ||
    used + remaining !== 5 || passed + partial + failed + skipped + mismatched + pending !== used || pending > 1 ||
    (sendableNow !== 0 && sendableNow !== 1) || (state === 'ready') !== (sendableNow === 1) ||
    (sendableNow && (!todayRemaining || !remaining || pending)) ||
    (state === 'held' && (!pending || !sample || !reason)) || (state === 'complete' && (remaining || pending)) ||
    (state === 'waiting' && (!!pending || !remaining)) || (state === 'ready' && reason !== undefined) ||
    (state === 'unopened' && (pending !== 0 || sample !== undefined || reason !== undefined)) ||
    (state === 'held' && reason === 'technical' && !recoveryProof) ||
    (state === 'unopened' || state === 'halted' && expiresAt === null
      ? expiresAt !== null || used !== 0 : !Number.isSafeInteger(expiresAt) || !expiresAt) ||
    (sample !== undefined && !samples.includes(sample)) ||
    (reason !== undefined && !diagnosticReasons.includes(reason)) ||
    (recoveryProof !== undefined && (state !== 'held' || !['blank', 'technical'].includes(reason ?? '') || !pending || typeof recoveryProof !== 'string' ||
      !/^[0-9a-f]{64}$/.test(recoveryProof)))) return
  return { state, used, remaining, passed, partial, failed, skipped, mismatched, pending, todayRemaining, sendableNow,
    expiresAt, sample, recoveryProof, reason }
}

// 仅限新诊断活动。读取不发图片，不预留预算，不复用上次资格或旧验收凭证。
export async function diagnosticAccess(uid: string, signal: AbortSignal, action?: DiagnosticAction) {
  const denied = () => new Error('Diagnostic status unavailable')
  if (!diagnosticBuild || !uid || signal.aborted || !navigator.onLine || firebaseInitialization.status !== 'ready') throw denied()
  const auth = firebaseInitialization.services.auth
  const user = auth.currentUser
  if (!user || user.isAnonymous || user.uid !== uid) throw denied()
  const scope = AbortSignal.any([signal, AbortSignal.timeout(10000)])
  const check = () => {
    if (scope.aborted || auth.currentUser !== user || user.isAnonymous || user.uid !== uid) throw denied()
  }
  const abort = new Promise<never>((_, reject) => scope.addEventListener('abort', () => reject(denied()), { once: true }))
  const token = await Promise.race([user.getIdToken(), abort])
  check()
  const response = await fetch('/.netlify/functions/receipt-eligibility', {
    method: action ? 'POST' : 'GET', cache: 'no-store', redirect: 'error', signal: scope,
    headers: { Authorization: 'Bearer ' + token, 'X-EdenOS-Diagnostic': '4415',
      ...(action ? { 'Content-Type': 'application/json' } : {}) },
    ...(action ? { body: JSON.stringify(action) } : {}),
  })
  if (!response.ok) throw denied()
  const data = await response.json()
  check()
  const result = data?.eligible === true && readDiagnosticStatus(data.diagnostic)
  if (!result) throw denied()
  return result
}

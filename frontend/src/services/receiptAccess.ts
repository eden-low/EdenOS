import { holdReasons, reviewDetails, validationStates, type ValidationAction, type ValidationStatus } from '../../shared/validationWindow'
import { firebaseInitialization } from '../lib/firebase'
import type { ObserveCloud, TrialState } from '../ocr/receiptRecognition'
import { stagingBuildInfo } from '../pwa/stagingBuildInfo'
import { matchesTrialReceipt, receiptTrialName } from '../../shared/receiptTrial'
import { receiptSelectionKey } from '../ocr/receiptSelectionKey'
import { diagnosticAccess, diagnosticBuild } from './diagnosticAccess'

interface ReceiptAccess {
  eligible: boolean
  trial?: TrialState
  expiresAt?: number
  sample?: Blob
  validation?: ValidationStatus
}

// No image in the request, no reservation, no reused authorization.
async function inspectAccess(uid: string, signal: AbortSignal, sample: boolean, observe?: ObserveCloud,
  action: ValidationAction = 'status', proof?: string): Promise<ReceiptAccess> {
  const denied = { eligible: false }
  if (!uid || !navigator.onLine || signal.aborted || firebaseInitialization.status !== 'ready') return denied
  const auth = firebaseInitialization.services.auth
  const user = auth.currentUser
  if (!user || user.isAnonymous || user.uid !== uid || (sample && !stagingBuildInfo)) return denied
  const scope = AbortSignal.any([signal, AbortSignal.timeout(sample ? 12000 : 5000)])
  const interrupted = new Promise<ReceiptAccess>(resolve => scope.addEventListener('abort', () => resolve(denied), { once: true }))
  const valid = () => !scope.aborted && auth.currentUser === user && !user.isAnonymous
  try {
    return await Promise.race([interrupted, (async (): Promise<ReceiptAccess> => {
      const token = await user.getIdToken()
      if (!valid()) return denied
      const intent = !stagingBuildInfo ? undefined : action === 'review-failed' ? 'quality-miss-confirmed:' :
        action === 'review-withheld' ? 'withheld-checked:' : action === 'approve' ? 'confirm-passed:' :
          reviewDetails.some(detail => detail === action) ? action + ':' : undefined
      const response = await fetch('/.netlify/functions/receipt-eligibility', {
        ...(stagingBuildInfo && action !== 'status' ? { method: 'POST', body: action === 'stop'
          ? 'stop-entire-window' : intent && proof ? intent + proof : undefined } : {}),
        headers: { ...(stagingBuildInfo && action !== 'status' ? { 'X-EdenOS-Validation': action } : {}), Authorization: 'Bearer ' + token, ...(stagingBuildInfo && sample ? { 'X-EdenOS-Sample': receiptTrialName } : {}) },
        signal: scope, redirect: 'error', cache: 'no-store',
      })
      const data = await response.json()
      if (!valid() || typeof data?.eligible !== 'boolean') return denied
      const trial: TrialState | undefined = stagingBuildInfo && response.status === 403 &&
        (data.trial === 'expired' || data.trial === 'used') ? data.trial : undefined
      observe?.({ eligibility: true, ...(trial ? { trial } : {}) })
      if (!response.ok || !data.eligible) return { eligible: false, trial }
      if (!sample && stagingBuildInfo && data.validation) {
        const { used, approved, state, expiresAt, reviewed = approved, failed = 0, failureRef, withheldRef, holdReason } = data.validation
        const { todayRemaining, sendableNow } = data.validation
        if ((todayRemaining !== undefined && (!Number.isSafeInteger(todayRemaining) || todayRemaining < 0)) ||
          (sendableNow !== undefined && sendableNow !== 0 && sendableNow !== 1) ||
          (sendableNow === 1 && (state !== 'ready' || !todayRemaining || used >= 8))) return denied
        const reference = withheldRef ?? failureRef
        if (!Number.isInteger(used) || used < 0 || used > 8 || !Number.isInteger(approved) || approved < 0 ||
          !Number.isInteger(reviewed) || !Number.isInteger(failed) || failed < 0 || approved + failed !== reviewed ||
          reviewed > used || used - reviewed > 1 || (state === 'ready' && reviewed !== used) ||
          (holdReason !== undefined && (state !== 'held' || !holdReasons.includes(holdReason) ||
            (holdReason === 'missing') !== !!failureRef ||
            ['withheld', 'evidence', 'no-review'].includes(holdReason) !== !!withheldRef)) ||
          (withheldRef !== undefined && (failureRef !== undefined || withheldRef === null)) ||
          (reference !== undefined && (state !== 'held' || reviewed + 1 !== used ||
            typeof reference !== 'string' || !/^[a-f0-9]{64}$/.test(reference))) ||
          approved > used || !validationStates.includes(state) || !Number.isSafeInteger(expiresAt)) return denied
        return { eligible: true, validation: { used, approved, reviewed, failed, failureRef, withheldRef, holdReason, state, expiresAt, todayRemaining, sendableNow } }
      }
      if (!sample) return { eligible: true }
      if (!stagingBuildInfo || data.trial !== 'ready' || !Number.isSafeInteger(data.expiresAt) ||
        data.expiresAt <= Date.now() || typeof data.sampleBase64 !== 'string' || data.sampleBase64.length !== 51032) return denied
      const blob = new Blob([Uint8Array.from(atob(data.sampleBase64), ch => ch.charCodeAt(0))], { type: 'image/png' })
      const key = await receiptSelectionKey(blob)
      if (!valid() || !matchesTrialReceipt(blob.type, blob.size, key)) return denied
      return { eligible: true, trial: 'ready', expiresAt: data.expiresAt, sample: blob }
    })()])
  } catch { return denied }
}

export async function checkReceiptAccess(uid: string, signal: AbortSignal, observe?: ObserveCloud, index?: number) {
  if (diagnosticBuild) {
    try {
      const v = await diagnosticAccess(uid, signal)
      observe?.({ eligibility: true })
      return index === undefined || (v.state === 'ready' && v.used === index &&
        v.sendableNow === 1 && v.expiresAt !== null && v.expiresAt > Date.now())
    } catch { return false }
  }
  const access = await inspectAccess(uid, signal, false, observe)
  if (index === undefined) return access.eligible
  if (!stagingBuildInfo) return false
  const v = access.validation
  return !!(v && v.state === 'ready' && v.sendableNow !== 0 && v.todayRemaining !== 0 && v.reviewed === index && v.used === index && Date.now() < v.expiresAt)
}

export async function receiptValidation(uid: string, signal: AbortSignal, action: ValidationAction, proof?: string) {
  if (!stagingBuildInfo) throw Error('Unavailable')
  const { validation } = await inspectAccess(uid, signal, false, undefined, action, proof)
  if (!validation) throw Error('Check unavailable')
  return validation
}

export function loadTrialReceipt(uid: string, signal: AbortSignal) {
  return inspectAccess(uid, signal, true)
}

import { reviewHeader, reviewIntent } from '../../shared/receiptIntent'
import { receiptResponseEvidence, type ObserveCloud } from '../ocr/receiptRecognition'
import { matchesTrialReceipt, receiptTrialHeader, receiptTrialName } from '../../shared/receiptTrial'
import { stagingBuildInfo } from '../pwa/stagingBuildInfo'
import { diagnosticBuild } from './diagnosticAccess'
import { samples, type Sample } from '../../shared/diagnosticValidation'

export const imageAiMessages = {
  'ai-forbidden': 'Image AI is available to approved Google accounts. You can enter this manually.',
  'ai-disabled': 'Image AI is currently unavailable. You can enter this manually.',
  'ai-quota': 'Your image AI allowance is currently unavailable. You can enter this manually.',
  'ai-busy': 'Previous request is still processing. You can enter this manually while you wait.',
  'budget-unavailable': 'Image AI could not safely check its allowance. Please enter manually for now.',
  'ai-timeout': 'Image reading timed out. Keep this image to try again, or enter it manually.',
  'provider-unknown': 'The image request has an uncertain outcome. Wait before starting a new request, or enter it manually.',
  'request-key': 'Update EdenOS or choose the image again before using image AI. Manual entry is still available.',
  'request-conflict': 'This image request no longer matches. Please enter manually or choose the intended image again.',
  'request-in-progress': 'This upload is still being processed. You can enter this manually while you wait.',
  'request-processed': 'This image request has already been handled. You can start a new request with this image or enter it manually.',
} as const
export type ImageAiCode = keyof typeof imageAiMessages
export const imageAiCodes = Object.keys(imageAiMessages) as ImageAiCode[]
const requestKeys = new WeakMap<Blob, Map<string, string>>()
const requestStates = ['not-sent', 'ended', 'running', 'unknown', 'retired'] as const
export type ImageAiRequestState = typeof requestStates[number]
export type ImageAiRequestMode = 'confirmed-receipt' | 'retry' | 'new' | {
  validationIndex: number
  sample?: Sample
  onDiagnostic?: (value: import('../../shared/validationWindow').ValidationAmount, model?: string) => void
}
export interface ImageAiResponse {
  ok: boolean; status: number; value: unknown
  retryAfter?: number; requestState?: ImageAiRequestState
}
export class ImageAiTransportTimeout extends Error {}

// Only send bounded, integer Performance measures on the synthetic Staging trial.
function trialHeaders() {
  const headers: Record<string, string> = { [receiptTrialHeader]: receiptTrialName }
  for (const stage of ['preprocessing', 'eligibility']) {
    const last = performance.getEntriesByName?.('eden:receipt:' + stage, 'measure').at(-1)
    if (last && Number.isFinite(last.duration) && last.duration >= 0 && last.duration <= 60000) {
      headers['x-edenos-' + stage + '-ms'] = String(Math.round(last.duration))
    }
  }
  return headers
}

export function imageAiFailureMessage(failure: { code: string; requestState?: ImageAiRequestState; status?: number }) {
  if (failure.code === 'provider-unknown' && failure.status === 504) {
    return 'Image reading timed out after it started. The result is uncertain. Wait before starting a new request.'
  }
  if (failure.requestState === 'unknown' && ['ai-busy', 'request-in-progress', 'request-processed'].includes(failure.code)) {
    return 'The previous request has an uncertain outcome. You can enter this manually while you wait.'
  }
}
export function parseImageAiRetryAfter(header: string | null, now = Date.now()): number | undefined {
  const value = header?.trim()
  if (!value) return
  let seconds: number
  if (/^\d+$/.test(value)) seconds = Number(value)
  else if (/^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(value)) {
    const date = new Date(value)
    if (date.toUTCString() !== value) return
    seconds = Math.ceil((date.getTime() - now) / 1000)
  } else return
  if (Number.isSafeInteger(seconds) && seconds >= 0 && seconds <= 86400) return seconds
}

// 仅当前图片/账户/操作的内存身份；不持久化图片、结果、Token 或策略。
export async function requestImageAi(operation: string, image: Blob,
  user: { uid: string; getIdToken(): Promise<string>; beforeDispatch?(): void }, parentSignal?: AbortSignal,
  mode: ImageAiRequestMode = 'retry', observe?: ObserveCloud): Promise<ImageAiResponse> {
  if (!user.uid) throw new Error('Missing image request identity')
  const daily = mode === 'confirmed-receipt'
  if (daily && operation !== 'receipt-ocr') throw Error('Unavailable')
  const validation = typeof mode === 'object'
  if (validation && (!stagingBuildInfo || operation !== 'receipt-ocr' || !Number.isInteger(mode.validationIndex) ||
    mode.validationIndex < 0 || mode.validationIndex >= 8)) throw Error('Unavailable')
  if (!daily && diagnosticBuild && (!validation || !mode.sample || !samples.includes(mode.sample) ||
    mode.validationIndex >= 5 || !mode.onDiagnostic)) throw Error('Unavailable')
  if (stagingBuildInfo && !validation && !daily) {
    const denied = { ok: false, status: 403, value: { code: 'ai-forbidden' } }
    if (operation !== 'receipt-ocr' || !globalThis.crypto?.subtle) return denied
    const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', await image.arrayBuffer()))
    if (!matchesTrialReceipt(image.type, image.size, Array.from(bytes, b => b.toString(16).padStart(2, '0')).join(''))) return denied
  }
  let partition = requestKeys.get(image)
  if (!partition) { partition = new Map(); requestKeys.set(image, partition) }
  const identity = `${daily ? 'review/' : ''}${diagnosticBuild && validation ? '4415.' : ''}${user.uid}\0${operation}`
  let key = partition.get(identity)
  if (!key || mode === 'new') { key = `${diagnosticBuild && validation ? '4415.' : ''}${Date.now()}.${crypto.randomUUID()}`; partition.set(identity, key) }
  const controller = new AbortController()
  const abort = () => controller.abort()
  parentSignal?.addEventListener('abort', abort, { once: true })
  if (parentSignal?.aborted) abort()
  // 留出服务器 45 秒窗口及网络余量；网络超时不生成新的幂等请求。
  let timedOut = false
  const timer = setTimeout(() => { timedOut = true; abort() }, 50000)
  let rejectAbort: (() => void) | undefined
  const interrupted = new Promise<never>((_, reject) => {
    rejectAbort = () => reject(timedOut ? new ImageAiTransportTimeout() : new DOMException('Image request interrupted', 'AbortError'))
    controller.signal.addEventListener('abort', rejectAbort, { once: true })
    if (controller.signal.aborted) rejectAbort()
  })
  try {
    return await Promise.race([(async () => {
      const token = await user.getIdToken()
      if (controller.signal.aborted) throw new DOMException('Image request interrupted', 'AbortError')
      user.beforeDispatch?.()
      const body = new FormData(); body.append('image', image, operation)
      // Calling fetch alone does not prove that any bytes reached the server.
      if (operation === 'receipt-ocr') observe?.({ sent: null })
      const response = await fetch(`/.netlify/functions/${operation}`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Idempotency-Key': key,
          ...(daily ? { [reviewHeader]: reviewIntent } : stagingBuildInfo ? trialHeaders() : {}),
          ...(stagingBuildInfo && validation ? {
            [receiptTrialHeader]: (diagnosticBuild ? 'phase4415-' : 'phase446-') + mode.validationIndex,
            ...(diagnosticBuild && mode.sample ? { 'X-EdenOS-Sample-Type': mode.sample } : {}),
            'X-EdenOS-Consent': 'redacted-single-upload',
            ...(mode.onDiagnostic ? { 'X-EdenOS-Amount-View': 'session-only' } : {}) } : {}) },
        body, cache: 'no-store', redirect: 'error', signal: controller.signal,
      })
      if (stagingBuildInfo && operation === 'receipt-ocr' && !controller.signal.aborted) observe?.(receiptResponseEvidence(response, diagnosticBuild))
      const requestState = requestStates.find(state => state === response.headers.get('X-Image-AI-Request-State'))
      const retryAfter = parseImageAiRetryAfter(response.headers.get('Retry-After'))
      return { ok: response.ok, status: response.status, value: await response.json().catch(() => null),
        retryAfter, requestState }
    })(), interrupted])
  } finally {
    clearTimeout(timer); parentSignal?.removeEventListener('abort', abort)
    if (rejectAbort) controller.signal.removeEventListener('abort', rejectAbort)
  }
}

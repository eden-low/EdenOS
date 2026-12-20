import { imageAiCodes, ImageAiTransportTimeout, requestImageAi, type ImageAiRequestMode, type ImageAiResponse } from './imageAiTransport'
import { fitnessExtractionToCandidate } from '../domain/fitnessScreenshot'
import { firebaseInitialization } from '../lib/firebase'
import type { FitnessScreenshotCandidate } from '../types/fitnessScreenshot'
import { ReceiptOcrError, type ReceiptOcrErrorCode } from './receiptOcrService'

const serverCodes = new Set<ReceiptOcrErrorCode>([...imageAiCodes, 'auth', 'unsupported', 'too-large', 'invalid', 'not-configured', 'provider'])

export async function readFitnessScreenshot(image: Blob, signal?: AbortSignal, mode?: ImageAiRequestMode): Promise<FitnessScreenshotCandidate> {
  if (firebaseInitialization.status !== 'ready') throw new ReceiptOcrError('auth')
  const user = firebaseInitialization.services.auth.currentUser
  if (!user) throw new ReceiptOcrError('auth')
  let response: ImageAiResponse
  try {
    response = await requestImageAi('fitness-screenshot', image, user, signal, mode)
  } catch (error) {
    if (signal?.aborted) throw error
    throw new ReceiptOcrError(error instanceof ImageAiTransportTimeout ? 'ai-timeout' : 'network')
  }
  const result: unknown = response.value
  if (!response.ok) {
    const code = result && typeof result === 'object' && 'code' in result ? result.code : null
    throw new ReceiptOcrError(typeof code === 'string' && serverCodes.has(code as ReceiptOcrErrorCode)
      ? code as ReceiptOcrErrorCode : 'provider', response)
  }
  const candidate = fitnessExtractionToCandidate(result)
  if (!candidate) throw new ReceiptOcrError('provider')
  return candidate
}

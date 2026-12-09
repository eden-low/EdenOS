import { mayFallback, type ImageExecution } from './imageAiExecution'
import { normalizeFitnessExtractionResponse, type FitnessExtractionResponse } from '../src/domain/fitnessScreenshot'
import { createGeminiFitnessProvider } from './geminiFitnessProvider'
import { createReceiptOcrRuntime } from './receiptOcrRuntime'
import { receiptModelConfig, type ReceiptExtractionInput } from './receiptExtraction'
import type { ReceiptOcrDependencies } from './receiptOcrHandler'

export function createFitnessOcrRuntime(): ReceiptOcrDependencies<FitnessExtractionResponse> {
  const receiptRuntime = createReceiptOcrRuntime()
  const key = process.env.GEMINI_API_KEY?.trim()
  const provider = key ? createGeminiFitnessProvider(key) : null
  const models = receiptModelConfig(process.env)
  // Fitness's primary uses a stable image + structured-output model that
  // recovered staging requests when Receipt's primary returned 503.
  // https://ai.google.dev/gemini-api/docs/models/gemini-3.1-flash-lite
  const fitnessPrimaryModel = 'gemini-3.1-flash-lite'
  return {
    verifyToken: receiptRuntime.verifyToken,
    getBudget: receiptRuntime.getBudget,
    isConfigured: () => receiptRuntime.isConfigured() && provider !== null,
    async extract(input: ReceiptExtractionInput, execution: ImageExecution) {
      if (!provider) throw new Error('Fitness extraction is not configured')
      let providerFailed = false
      // Receipt's working primary remains a bounded fallback for Fitness.
      for (const [role, model] of [['primary', fitnessPrimaryModel], ['fallback', models.primary]] as const) {
        try {
          const result = normalizeFitnessExtractionResponse(await execution.attempt(model, (options) => provider(input, model, options), 12000))
          if (result) {
            if (result.discardedFields.length) {
              console.warn('Fitness extraction discarded ambiguous fields',
                { role, fields: result.discardedFields })
            }
            return result.response
          }
          console.warn('Fitness extraction response unusable', { role })
        } catch (error) {
          if (!mayFallback(error)) throw error
          providerFailed = true
          const status = error && typeof error === 'object' && 'status' in error &&
            typeof error.status === 'number' ? error.status : undefined
          const code = error && typeof error === 'object' && 'code' in error &&
            typeof error.code === 'string' && /^[A-Z_]{1,40}$/.test(error.code) ? error.code : undefined
          console.warn('Fitness extraction provider failed', { role, status, code })
        }
      }
      throw new Error(providerFailed ? 'Fitness extraction unavailable after bounded attempts' :
        'Malformed fitness extraction')
    },
  }
}

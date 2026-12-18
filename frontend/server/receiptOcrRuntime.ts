import { createGeminiReceiptProvider } from './geminiReceiptProvider'
import { extractReceipt, receiptModelConfig, type ReceiptExtractionResult } from './receiptExtraction'
import { createImageAiRuntime } from './imageAiRuntime'
import type { ReceiptOcrDependencies } from './receiptOcrHandler'

export type ImageOcrRuntime<T = ReceiptExtractionResult> = ReceiptOcrDependencies<T> & Pick<ReturnType<typeof createImageAiRuntime>, 'inspectAdmin'>
export function createReceiptOcrRuntime(): ImageOcrRuntime {
  const guard = createImageAiRuntime()
  const key = process.env.GEMINI_API_KEY?.trim()
  const provider = key && (process.env.RECEIPT_AI_PROVIDER?.trim() || 'gemini') === 'gemini' ? createGeminiReceiptProvider(key) : null
  const models = receiptModelConfig(process.env)
  return {
    verifyToken: guard.verifyToken, getBudget: guard.getBudget, inspectAdmin: guard.inspectAdmin,
    isConfigured: () => guard.configured() && provider !== null,
    async extract(input, execution, options) {
      if (!provider) throw new Error('Receipt provider is not configured')
      return extractReceipt(provider, input, models, execution, options)
    },
  }
}

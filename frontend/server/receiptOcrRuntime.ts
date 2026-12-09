import { createGeminiReceiptProvider } from './geminiReceiptProvider'
import { extractReceipt, receiptModelConfig } from './receiptExtraction'
import { createImageAiRuntime } from './imageAiRuntime'
import type { ReceiptOcrDependencies } from './receiptOcrHandler'

export function createReceiptOcrRuntime(): ReceiptOcrDependencies {
  const guard = createImageAiRuntime()
  const key = process.env.GEMINI_API_KEY?.trim()
  const provider = key && (process.env.RECEIPT_AI_PROVIDER?.trim() || 'gemini') === 'gemini' ? createGeminiReceiptProvider(key) : null
  const models = receiptModelConfig(process.env)
  return {
    verifyToken: guard.verifyToken, getBudget: guard.getBudget,
    isConfigured: () => guard.configured() && provider !== null,
    async extract(input, execution) {
      if (!provider) throw new Error('Receipt provider is not configured')
      return extractReceipt(provider, input, models, execution)
    },
  }
}

import { createGeminiReceiptProvider, type ReceiptProfile } from './geminiReceiptProvider'
import { singleReceiptModel } from './imageAiBudget'
import { extractReceipt, extractSingleReceipt, receiptModelConfig, type ReceiptExtractionResult } from './receiptExtraction'
import { createImageAiRuntime } from './imageAiRuntime'
import type { ReceiptOcrDependencies } from './receiptOcrHandler'

export type ImageOcrRuntime<T = ReceiptExtractionResult> = ReceiptOcrDependencies<T> & Pick<ReturnType<typeof createImageAiRuntime>, 'inspectAdmin'>
export function createReceiptOcrRuntime(): ImageOcrRuntime {
  return buildRuntime()
}

// 由服务端入口静态指定；请求、URL 和用户偏好均不能选择计费模型或解除单次限制。
export function createHybridReceiptOcrRuntime(profile: ReceiptProfile) {
  return { ...buildRuntime(profile), hybridReceipt: true as const, ...(profile === 'C' ? { singleReceipt: true as const } : {}) }
}

function buildRuntime(profile?: ReceiptProfile): ImageOcrRuntime {
  const guard = createImageAiRuntime()
  const key = process.env.GEMINI_API_KEY?.trim()
  const provider = key && (process.env.RECEIPT_AI_PROVIDER?.trim() || 'gemini') === 'gemini' ? createGeminiReceiptProvider(key, profile) : null
  const models = receiptModelConfig(process.env)
  const primary = profile === 'C' || profile === 'D' ? singleReceiptModel : models.primary
  return {
    verifyToken: guard.verifyToken, getBudget: guard.getBudget, inspectAdmin: guard.inspectAdmin,
    isConfigured: () => guard.configured() && provider !== null,
    async extract(input, execution) {
      if (!provider) throw new Error('Receipt provider is not configured')
      if (profile) return extractSingleReceipt(provider, input, primary, execution)
      return extractReceipt(provider, input, models, execution)
    },
  }
}

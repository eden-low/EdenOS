import { createImageAiRuntime } from '../../server/imageAiRuntime'
import { createNetlifyLegacyHandler } from '../../server/netlifyLegacyAdapter'
import { createReceiptEligibility } from '../../server/imageAiBuildFeatures'

const guard = createImageAiRuntime()
export const handler = createNetlifyLegacyHandler(createReceiptEligibility({
  ...guard,
  configured: () => guard.configured() && Boolean(process.env.GEMINI_API_KEY?.trim()) &&
    (process.env.RECEIPT_AI_PROVIDER?.trim() || 'gemini') === 'gemini',
}))

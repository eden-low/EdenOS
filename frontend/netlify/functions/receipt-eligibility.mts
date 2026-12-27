import { createImageAiRuntime } from '../../server/imageAiRuntime'
import { createNetlifyLegacyHandler } from '../../server/netlifyLegacyAdapter'
import { createReceiptEligibility } from '../../server/receiptEligibility'
import { imageAiBuildScope, imageAiReceiptTrialStart } from '../../server/imageAiBuildContext'
import { receiptTrialEnd } from '../../shared/receiptTrial'

const guard = createImageAiRuntime()
export const handler = createNetlifyLegacyHandler(createReceiptEligibility({
  ...guard,
  configured: () => guard.configured() && Boolean(process.env.GEMINI_API_KEY?.trim()) &&
    (imageAiBuildScope !== 'staging' || receiptTrialEnd(imageAiReceiptTrialStart) !== null) &&
    (process.env.RECEIPT_AI_PROVIDER?.trim() || 'gemini') === 'gemini',
}))

import { createReceiptOcrHandler } from '../../server/receiptOcrHandler'
import { createHybridReceiptOcrRuntime } from '../../server/receiptOcrRuntime'
import { createImageAiFunction } from '../../server/imageAiBuildFeatures'

// Use the evaluated single-dispatch profile on both trusted sites.
const runtime = createHybridReceiptOcrRuntime('C')
export const handler = createImageAiFunction(createReceiptOcrHandler(runtime), 'receipt-ocr', runtime)

import { createReceiptOcrHandler } from '../../server/receiptOcrHandler'
import { createCloudReceiptRuntime } from '../../server/cloudReceipt'
import { createImageAiFunction, staging } from '../../server/imageAiBuildFeatures'

const runtime = createCloudReceiptRuntime(staging?.reviewPreviousReceipt)
export const handler = createImageAiFunction(createReceiptOcrHandler(runtime), 'receipt-ocr', runtime)

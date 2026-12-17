import { createReceiptOcrHandler } from '../../server/receiptOcrHandler'
import { createReceiptOcrRuntime } from '../../server/receiptOcrRuntime'
import { createImageAiFunction } from '../../server/imageAiFunction'

const runtime = createReceiptOcrRuntime()
export const handler = createImageAiFunction(createReceiptOcrHandler(runtime), 'receipt-ocr', runtime)

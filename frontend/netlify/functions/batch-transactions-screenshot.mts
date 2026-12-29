import { createBatchTransactionOcrRuntime } from '../../server/batchTransactionOcrRuntime'
import { createReceiptOcrHandler } from '../../server/receiptOcrHandler'
import { createImageAiFunction } from '../../server/imageAiBuildFeatures'

const runtime = createBatchTransactionOcrRuntime()
export const handler = createImageAiFunction(createReceiptOcrHandler(runtime, 'batch-transactions-screenshot'), 'batch-transactions-screenshot', runtime)

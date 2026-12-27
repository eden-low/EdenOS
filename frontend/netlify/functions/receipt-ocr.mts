import { createReceiptOcrHandler } from '../../server/receiptOcrHandler'
import { createHybridReceiptOcrRuntime } from '../../server/receiptOcrRuntime'
import { createImageAiFunction } from '../../server/imageAiFunction'
import { imageAiBuildScope } from '../../server/imageAiBuildContext'

// 仅受信的 staging 构建使用 C；请求头、查询参数和运行时模型覆盖不能改变验收型号。
const runtime = createHybridReceiptOcrRuntime(imageAiBuildScope === 'staging' ? 'C' : 'A')
export const handler = createImageAiFunction(createReceiptOcrHandler(runtime), 'receipt-ocr', runtime)

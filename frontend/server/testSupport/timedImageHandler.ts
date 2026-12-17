import { createReceiptOcrHandler, type ReceiptOcrDependencies } from '../receiptOcrHandler'
import type { ImageOperation } from '../imageAiBudget'
import { createImageRequestTime } from '../imageAiTiming'

// 直接 handler 单元测试显式提供隔离平台时钟，生产入口没有默认时间回退。
export function createTimedImageHandler<T>(dependencies: ReceiptOcrDependencies<T>, operation?: ImageOperation) {
  const handler = createReceiptOcrHandler(dependencies, operation)
  return (request: Request) => handler(request, createImageRequestTime(() => 60000))
}

import { createReceiptOcrHandler } from '../../server/receiptOcrHandler'
import { createFitnessOcrRuntime } from '../../server/fitnessOcrRuntime'
import { createImageAiFunction } from '../../server/imageAiBuildFeatures'

const runtime = createFitnessOcrRuntime()
export const handler = createImageAiFunction(createReceiptOcrHandler(runtime, 'fitness-screenshot'), 'fitness-screenshot', runtime)

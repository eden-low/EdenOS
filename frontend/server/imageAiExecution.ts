import { ImageAiError, type ImageAiBudget, type Reservation } from './imageAiBudget'

export interface ModelCallOptions { signal: AbortSignal; timeoutMs: number }
export interface ImageExecution {
  attempt<T>(model: string, call: (options: ModelCallOptions) => Promise<T>, maximumMs?: number): Promise<T>
}
export function until<T>(promise: Promise<T>, deadline: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new ImageAiError('ai-timeout', 504)), Math.max(0, deadline - Date.now()))
    promise.then((result) => { clearTimeout(timer); resolve(result) }, (error: unknown) => { clearTimeout(timer); reject(error) })
  })
}
export function knownProviderResponse(error: unknown): boolean {
  if (!error || typeof error !== 'object' || !('status' in error)) return false
  const status = error.status
  return typeof status === 'number' && status >= 400 && status <= 599 && status !== 408 && status !== 504
}
export function mayFallback(error: unknown): boolean {
  return knownProviderResponse(error) && [404, 500, 502, 503].includes((error as { status: number }).status)
}
export function createImageExecution(budget: ImageAiBudget, handle: Reservation, deadline: number): ImageExecution {
  return {
    async attempt(model, call, maximumMs = 15000) {
      if (Date.now() >= deadline) throw new ImageAiError('ai-timeout', 504)
      await until(budget.start(handle, model), deadline)
      // start 的提交可能晚于本地 deadline；即使已扣额度也绝不在 deadline 后新发请求。
      const timeoutMs = Math.min(maximumMs, deadline - Date.now())
      if (timeoutMs <= 0) throw new ImageAiError('ai-timeout', 504)
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      try {
        let result
        try { result = await until(call({ signal: controller.signal, timeoutMs }), Date.now() + timeoutMs) }
        catch (error) {
          if (controller.signal.aborted) throw new ImageAiError('ai-timeout', 504)
          if (!knownProviderResponse(error)) throw new ImageAiError('provider-unknown')
          await until(budget.completed(handle), deadline)
          throw error
        }
        await until(budget.completed(handle), deadline)
        return result
      } finally { clearTimeout(timer); controller.abort() }
    },
  }
}

import { ImageAiError, type ImageAiBudget, type Reservation } from './imageAiBudget'
import type { ImageRequestTime } from './imageAiTiming'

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
  // SDK 会把网关 HTML 也包装为 ApiError。只有标准 Google 4xx 错误体才作为明确拒绝，
  // 裸 status、网关文本、408 和所有 5xx 一律保持未知，不盲目进入 fallback。
  const terminal: Record<number, readonly string[]> = {
    400: ['INVALID_ARGUMENT', 'FAILED_PRECONDITION'], 401: ['UNAUTHENTICATED'],
    403: ['PERMISSION_DENIED'], 404: ['NOT_FOUND'], 429: ['RESOURCE_EXHAUSTED'],
  }
  if (typeof status !== 'number' || !terminal[status] || !('message' in error) ||
    typeof error.message !== 'string' || error.message.length > 16384) return false
  try {
    const body: unknown = JSON.parse(error.message)
    if (!body || typeof body !== 'object' || !('error' in body) || !body.error || typeof body.error !== 'object') return false
    return 'code' in body.error && body.error.code === status && 'status' in body.error &&
      typeof body.error.status === 'string' && terminal[status].includes(body.error.status)
  } catch { return false }
}
export function mayFallback(error: unknown): boolean {
  return knownProviderResponse(error) && (error as { status: number }).status === 404
}
export function createImageExecution(budget: ImageAiBudget, handle: Reservation, time: number | ImageRequestTime): ImageExecution {
  return {
    async attempt(model, call, maximumMs = 15000) {
      const deadline = typeof time === 'number' ? time : time.deadline('model', true)
      if (Date.now() >= deadline) throw new ImageAiError('ai-timeout', 504)
      const startDeadline = typeof time === 'number' ? deadline : time.beforeAttempt(maximumMs)
      await until(budget.start(handle, model), startDeadline)
      // start 的提交可能晚于本地 deadline；即使已扣额度也绝不在 deadline 后新发请求。
      const timeoutMs = typeof time === 'number' ? Math.min(maximumMs, deadline - Date.now()) : time.beforeProvider(maximumMs)
      if (timeoutMs <= 0) throw new ImageAiError('ai-timeout', 504)
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      try {
        let result
        try { result = await until(call({ signal: controller.signal, timeoutMs }), Date.now() + timeoutMs) }
        catch (error) {
          if (controller.signal.aborted) throw new ImageAiError('ai-timeout', 504)
          if (!knownProviderResponse(error)) throw new ImageAiError('provider-unknown')
          const completionDeadline = typeof time === 'number' ? deadline : time.deadline('model')
          await until(budget.completed(handle), completionDeadline)
          throw error
        }
        const completionDeadline = typeof time === 'number' ? deadline : time.deadline('model')
        await until(budget.completed(handle), completionDeadline)
        return result
      } finally { clearTimeout(timer); controller.abort() }
    },
  }
}

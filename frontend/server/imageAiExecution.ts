import { ImageAiError, type ImageAiBudget, type Reservation } from './imageAiBudget'
import { remainingUntil, type ImageRequestTime } from './imageAiTiming'

export interface ModelCallOptions { signal: AbortSignal; timeoutMs: number; fetch: typeof fetch }
export interface ImageExecution {
  attempt<T>(model: string, call: (options: ModelCallOptions) => Promise<T>, maximumMs?: number): Promise<T>
}
export function until<T>(promise: Promise<T>, deadline: number): Promise<T> {
  const left = remainingUntil(deadline)
  return new Promise((resolve, reject) => {
    const expire = () => reject(new ImageAiError('ai-timeout', 504))
    const timer = setTimeout(expire, Math.max(0, Math.ceil(left())))
    // 实例暂停后，Promise 回调可能先于已到期的定时器执行。
    promise.then((result) => {
      clearTimeout(timer)
      if (left() <= 0) expire()
      else resolve(result)
    }, (error: unknown) => {
      clearTimeout(timer)
      if (left() <= 0) expire()
      else reject(error)
    })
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
      const wallStart = Date.now(), monotonicStart = performance.now()
      const permit = await until(budget.start(handle, model), startDeadline)
      // 自事务发起计时，把提交、重试和确认延迟一并计入 Firestore 发放的发送期限。
      const permitTimeLeft = () => permit.validForMs -
        Math.max(Date.now() - wallStart, performance.now() - monotonicStart)
      if (permit.requestId !== handle.requestId || permit.owner !== handle.owner ||
        !Number.isFinite(permit.validForMs)) throw new ImageAiError('budget-unavailable')
      const controller = new AbortController()
      let timer: ReturnType<typeof setTimeout> | undefined
      let sendOpen = true, enteredTransport = false
      let result
      try {
        const timeoutMs = typeof time === 'number' ? Math.min(maximumMs, deadline - Date.now()) : time.beforeProvider(maximumMs)
        if (timeoutMs <= 0 || permitTimeLeft() <= 0) throw new ImageAiError('ai-timeout', 504)
        const attemptDeadline = Date.now() + timeoutMs
        const attemptTimeLeft = remainingUntil(attemptDeadline)
        timer = setTimeout(() => controller.abort(), timeoutMs)
        const fetchOnce: typeof fetch = async (input, init) => {
          if (!sendOpen) throw new ImageAiError('provider-unknown')
          sendOpen = false
          if (typeof time !== 'number') time.beforeProvider(maximumMs)
          if (controller.signal.aborted || init?.signal?.aborted || attemptTimeLeft() <= 0 || permitTimeLeft() <= 0) {
            throw new ImageAiError('ai-timeout', 504)
          }
          // 通过所有检查后才进入原生传输，中间没有异步间隔。
          enteredTransport = true
          return fetch(input, { ...init, redirect: 'error' })
        }
        result = await until(call({ signal: controller.signal, timeoutMs, fetch: fetchOnce }), attemptDeadline)
      } catch (error) {
        // 先永久关闭回调，再用匹配许可结算已证明未调用原生 fetch 的尝试。
        sendOpen = false
        const timedOut = controller.signal.aborted || (error instanceof ImageAiError && error.code === 'ai-timeout')
        if (enteredTransport && (timedOut || !knownProviderResponse(error))) {
          throw new ImageAiError('provider-unknown', timedOut ? 504 : 503)
        }
        const completionDeadline = typeof time === 'number' ? deadline
          : enteredTransport ? time.deadline('model', true) : time.deadline('response')
        await until(budget.completed(handle, permit), completionDeadline)
        if (timedOut) throw new ImageAiError('ai-timeout', 504)
        if ((error instanceof ImageAiError && error.code !== 'provider-unknown') || knownProviderResponse(error)) throw error
        throw new ImageAiError('provider')
      } finally {
        sendOpen = false
        clearTimeout(timer)
        controller.abort()
      }
      const completionDeadline = typeof time === 'number' ? deadline : time.deadline('model', true)
      await until(budget.completed(handle, permit), completionDeadline)
      return result
    },
  }
}

export const imageAiMessages = {
  'ai-forbidden': 'Image AI is available to approved Google accounts. You can enter this manually.',
  'ai-disabled': 'Image AI is currently unavailable. You can enter this manually.',
  'ai-quota': 'Your image AI allowance is currently unavailable. Please try later or enter manually.',
  'ai-busy': 'Image AI has an active request or cooling execution lease. Wait for the lease and five-minute cooldown, then start a new image request, or enter manually.',
  'budget-unavailable': 'Image AI could not safely check its allowance. Please enter manually for now.',
  'ai-timeout': 'Image AI took too long. A retry will not automatically start another paid request. You can enter manually.',
  'provider-unknown': 'The image request has an uncertain outcome. It will not be automatically repeated. You can start a new image request after its execution lease and five-minute cooldown, or enter manually.',
  'request-key': 'Update EdenOS or choose the image again before using image AI. Manual entry is still available.',
  'request-conflict': 'This image request no longer matches. Please enter manually or choose the intended image again.',
  'request-in-progress': 'This image request is already being processed. Please wait or enter manually.',
  'request-processed': 'This image request was already processed. Its result cannot be recovered here. Enter manually, or choose the image again to explicitly start a new request that may use another allowance.',
} as const
export type ImageAiCode = keyof typeof imageAiMessages
export const imageAiCodes = Object.keys(imageAiMessages) as ImageAiCode[]
const requestKeys = new WeakMap<Blob, Map<string, string>>()
export interface ImageAiResponse { ok: boolean; status: number; value: unknown }

// 仅当前图片/账户/操作的内存身份；不持久化图片、结果、Token 或策略。
export async function requestImageAi(operation: string, image: Blob,
  user: { uid: string; getIdToken(): Promise<string> }, parentSignal?: AbortSignal): Promise<ImageAiResponse> {
  if (!user.uid) throw new Error('Missing image request identity')
  let partition = requestKeys.get(image)
  if (!partition) { partition = new Map(); requestKeys.set(image, partition) }
  const identity = `${user.uid}\0${operation}`
  let key = partition.get(identity)
  if (!key) { key = `${Date.now()}.${crypto.randomUUID()}`; partition.set(identity, key) }
  const controller = new AbortController()
  const abort = () => controller.abort()
  parentSignal?.addEventListener('abort', abort, { once: true })
  if (parentSignal?.aborted) abort()
  // 留出服务器 45 秒窗口及网络余量；网络超时不生成新的幂等请求。
  const timer = setTimeout(abort, 50000)
  let rejectAbort: (() => void) | undefined
  const interrupted = new Promise<never>((_, reject) => {
    rejectAbort = () => reject(new DOMException('Image request interrupted', 'AbortError'))
    controller.signal.addEventListener('abort', rejectAbort, { once: true })
    if (controller.signal.aborted) rejectAbort()
  })
  try {
    return await Promise.race([(async () => {
      const token = await user.getIdToken()
      if (controller.signal.aborted) throw new DOMException('Image request interrupted', 'AbortError')
      const body = new FormData(); body.append('image', image, operation)
      const response = await fetch(`/.netlify/functions/${operation}`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Idempotency-Key': key },
        body, cache: 'no-store', signal: controller.signal,
      })
      return { ok: response.ok, status: response.status, value: await response.json().catch(() => null) }
    })(), interrupted])
  } finally {
    clearTimeout(timer); parentSignal?.removeEventListener('abort', abort)
    if (rejectAbort) controller.signal.removeEventListener('abort', rejectAbort)
  }
}

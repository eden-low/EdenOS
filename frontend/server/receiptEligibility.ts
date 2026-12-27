import type { createImageAiRuntime } from './imageAiRuntime'
import { until } from './imageAiExecution'

type Access = Pick<ReturnType<typeof createImageAiRuntime>, 'configured' | 'verifyToken' | 'checkAccess'>

export function createReceiptEligibility(runtime: Access) {
  return async (request: Request) => {
    const reply = (eligible: boolean, status = 200) => Response.json({ eligible }, {
      status, headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' },
    })
    if (request.method !== 'GET') return reply(false, 405)
    const token = request.headers.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1]
    if (!token || !runtime.configured()) return reply(false, 403)
    try {
      const end = Date.now() + 4000
      const identity = await until(runtime.verifyToken(token), end)
      if (!identity?.google) return reply(false, 403)
      await until(runtime.checkAccess(identity.uid), end)
      return reply(true)
    } catch {
      // 不把策略、身份或内部错误发送给客户端。
      return reply(false, 403)
    }
  }
}

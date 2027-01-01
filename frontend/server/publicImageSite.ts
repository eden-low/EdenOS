import { dailyReceiptIntent, reviewHeader } from '../shared/receiptIntent'
import { createNetlifyLegacyHandler } from './netlifyLegacyAdapter'
import { createImageRequestTime } from './imageAiTiming'
import { until } from './imageAiExecution'
import { imageAiBuildScope } from './imageAiBuildContext'

// No runtime switch, fixture, trial scorer or administrative probe in this import graph.
// A Preview uses the same graph but has no trusted write scope.
export const staging: typeof import('./stagingImageTools') | undefined = undefined

const reserved = (keys: string[]) => keys.some(k => k.toLowerCase().startsWith('x-edenos-'))

export const createImageAiFunction: typeof import('./imageAiFunction').createImageAiFunction =
  (handler, operation, runtime) => async (event, context) => {
    const keys = Object.keys(event.headers)
    const intent = keys.find(name => name.toLowerCase() === reviewHeader)
    const daily = operation === 'receipt-ocr' && event.httpMethod === 'POST' && intent &&
      dailyReceiptIntent(keys, event.headers[intent])
    if (imageAiBuildScope !== 'production' || (reserved(keys) && !daily)) {
      return { statusCode: 404, headers: { 'cache-control': 'no-store', 'content-type': 'application/json; charset=utf-8',
        'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' }, body: '{"code":"not-found"}' }
    }
    const time = createImageRequestTime(() => context?.getRemainingTimeInMillis?.() ?? NaN, undefined,
      operation === 'receipt-ocr' && runtime.hybridReceipt === true)
    return createNetlifyLegacyHandler(request => handler(request, time))(event)
  }

export const createReceiptEligibility: typeof import('./receiptEligibility').createReceiptEligibility =
  runtime => async request => {
    const reply = (status: number) => Response.json({ eligible: status === 200 }, { status, headers: {
      'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', Vary: 'Authorization',
    } })
    if (request.method !== 'GET') return reply(405)
    if (imageAiBuildScope !== 'production' || reserved(Array.from(request.headers.keys()))) return reply(403)
    const token = request.headers.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1]
    if (!token || !runtime.configured()) return reply(403)
    try {
      const end = Date.now() + 4000
      const identity = await until(runtime.verifyToken(token), end)
      if (!identity?.google) return reply(403)
      await until(runtime.checkAccess(identity.uid), end)
      return reply(200)
    } catch { return reply(403) }
  }

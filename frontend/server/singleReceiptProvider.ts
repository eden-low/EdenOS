import { GoogleGenAI } from '@google/genai'
import { singleReceiptModel } from './imageAiBudget'
import { safeImageModelVersion } from './imageAiTimingTrace'
import type { ReceiptExtractionProvider } from './receiptExtraction'

const origin = 'https://generativelanguage.googleapis.com'

// 所有实际收据调用共享同一传输限制。授权后只能针对指定模型发一次 POST。
export function createSingleReceiptProvider(apiKey: string, instruction: string, schema: object): ReceiptExtractionProvider {
  const client = new GoogleGenAI({ apiKey, enterprise: false, httpOptions: { baseUrl: origin } })
  return {
    async extract(input, model, options) {
      if (model !== singleReceiptModel || !options?.fetch) throw Error('Receipt requires a guarded Flash-Lite request')
      const response = await client.models.generateContent({
        model,
        contents: [
          { inlineData: { mimeType: input.mimeType, data: Buffer.from(input.image).toString('base64') } },
          { text: instruction },
        ],
        config: {
          responseMimeType: 'application/json', responseJsonSchema: schema,
          abortSignal: options.signal, httpOptions: { retryOptions: { attempts: 1 },
            fetch(request: RequestInfo | URL, init?: RequestInit) {
              const url = request instanceof Request ? request.url : String(request)
              if (url !== origin + '/v1beta/models/' + singleReceiptModel + ':generateContent' || init?.method !== 'POST') {
                throw Error('Unexpected receipt endpoint')
              }
              return options.fetch(request, init)
            } },
        },
      })
      options.markSdkDecoded?.(response.usageMetadata, response.modelVersion)
      const version = response.modelVersion
      if (version != null && (!safeImageModelVersion(version) ||
        !(version === model || version.startsWith(model + '-') && /^(?:\d{3}|\d{4}-\d{2}-\d{2})$/.test(version.slice(model.length + 1))))) return null
      const first = response.candidates?.[0]
      if (first?.finishReason !== 'STOP') return null
      // 不使用会打印非文本元数据的 SDK text getter。拒绝截断、工具回复和超长内容。
      const text = first.content?.parts?.filter(p => !p.thought && typeof p.text === 'string').map(p => p.text).join('')
      if (!text || text.length > 4096) return null
      options.markJsonParseStart?.()
      let ok = false
      try {
        const value: unknown = JSON.parse(text)
        ok = true
        return value
      } catch {
        return null
      } finally {
        options.markJsonParseEnd?.(ok)
      }
    },
  }
}

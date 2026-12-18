// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest'
import { createGeminiReceiptProvider } from './geminiReceiptProvider'

afterEach(() => vi.unstubAllGlobals())

it('changes only serialized thinking on the 3.6 Flash primary', async () => {
  const blocked = vi.fn(async () => { throw new Error('External requests are disabled') })
  vi.stubGlobal('fetch', blocked)
  const calls: Array<{ url: string; body: Record<string, unknown> }> = []
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init)
    calls.push({ url: request.url, body: await request.json() as Record<string, unknown> })
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{}' }] } }] }),
      { headers: { 'content-type': 'application/json' } })
  }
  const provider = createGeminiReceiptProvider('synthetic-test-key')
  const image = { image: new Uint8Array([1, 2, 3]), mimeType: 'image/png' as const }
  const options = { signal: new AbortController().signal, fetch }
  await provider.extract(image, 'gemini-3.6-flash', options)
  await provider.extractPrimary?.(image, 'gemini-3.6-flash', options)
  await provider.extractPrimary?.(image, 'gemini-2.5-flash', options)
  expect(calls).toHaveLength(3)
  expect(calls[1].url).toBe(calls[0].url)
  expect(calls[1].body).toEqual({
    ...calls[0].body,
    generationConfig: { ...calls[0].body.generationConfig as object, thinkingConfig: { thinkingLevel: 'MINIMAL' } },
  })
  expect(calls[2].body).toEqual(calls[0].body)
  expect(blocked).not.toHaveBeenCalled()
})

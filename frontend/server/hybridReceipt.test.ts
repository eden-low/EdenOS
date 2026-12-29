// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createImageAiBudget, guardPath, type ImageAiBudget } from './imageAiBudget'
import { MemoryGuardStore, testImagePolicy } from './testSupport/imageAi'
import { createHybridReceiptOcrRuntime, createReceiptOcrRuntime } from './receiptOcrRuntime'
import { createReceiptOcrHandler } from './receiptOcrHandler'
import { createImageRequestTime } from './imageAiTiming'
import { createImageAiTimingTrace, imageAiStageTimings, imageTokenCounts, safeImageModelVersion } from './imageAiTimingTrace'
import { createImageAiFunction } from './imageAiFunction'
import { createGeminiReceiptProvider, type ReceiptProfile } from './geminiReceiptProvider'

const mocks = vi.hoisted(() => ({ budget: null as ImageAiBudget | null }))
vi.mock('./imageAiRuntime', () => ({ createImageAiRuntime: () => ({
  configured: () => true, verifyToken: async () => ({ uid: 'alice', google: true }),
  getBudget: () => ({ scope: 'production', budget: mocks.budget }),
}) }))

const profiles = ['A', 'B', 'C', 'D'] as const
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const receipt = { merchant: 'Synthetic Cafe', category: 'food', amountSen: 1270, receiptDate: '2026-12-01',
  purchaseContext: 'meal', amountEvidence: 'TOTAL RM12.70', dateEvidence: '2026-12-01', ambiguousAmount: false }
const tokens = { promptTokenCount: 202, candidatesTokenCount: 110, thoughtsTokenCount: 3, totalTokenCount: 315 }
function answer(text = JSON.stringify(receipt), finishReason = 'STOP', modelVersion?: unknown) {
  return Response.json({ modelVersion, candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason }],
    usageMetadata: { ...tokens, privateText: 'never-log-this' } })
}
function setup() {
  const store = new MemoryGuardStore()
  store.docs.set(guardPath('policy'), { ...testImagePolicy() })
  mocks.budget = createImageAiBudget(store)
  return store
}
function request() {
  const body = new FormData()
  body.set('image', new Blob([new Uint8Array(Buffer.from(png, 'base64'))], { type: 'image/png' }), 'synthetic.png')
  return new Request('http://localhost/', { method: 'POST', headers: {
    Authorization: 'Bearer synthetic-test', 'Idempotency-Key': Date.now() + '.' + randomUUID(),
  }, body })
}
beforeEach(() => {
  vi.stubEnv('GEMINI_API_KEY', 'synthetic-test')
  vi.stubEnv('RECEIPT_AI_PROVIDER', 'gemini')
  vi.stubEnv('RECEIPT_GEMINI_PRIMARY_MODEL', '')
  vi.stubGlobal('fetch', vi.fn(() => { throw Error('Network disabled') }))
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

async function measure(profile?: ReceiptProfile, modelVersion?: string) {
  const store = setup()
  const runtime = profile ? createHybridReceiptOcrRuntime(profile) : createReceiptOcrRuntime()
  const handler = createReceiptOcrHandler(runtime)
  const transport = vi.fn<typeof fetch>(async () => answer(undefined, undefined, modelVersion))
  vi.stubGlobal('fetch', transport)
  const input = request(), trace = createImageAiTimingTrace('synthetic')
  const start = performance.now()
  const read = () => 60000 - (performance.now() - start)
  const response = await handler(input, createImageRequestTime(read, trace, !!profile), trace)
  const elapsed = performance.now() - start
  trace.completionRemainingMs = Math.floor(read())
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({ amountSen: 1270, merchant: 'Synthetic Cafe', fallbackUsed: false })
  expect(transport).toHaveBeenCalledOnce()
  const wire = new Request(...transport.mock.calls[0])
  const data = await wire.text()
  const payload = JSON.parse(data) as { generationConfig: Record<string, unknown>; contents: unknown }
  const stages = imageAiStageTimings(trace)
  expect(Object.values(stages.attempts[0])).not.toContain(null)
  expect(trace.attempts[0].tokens).toEqual(tokens)
  expect(trace.settlementState).toBe('ended')
  expect(trace.attempts[0].jsonParseOk).toBe(true)
  expect(JSON.stringify(trace)).not.toMatch(/Synthetic Cafe|never-log-this|alice|synthetic-test|iVBOR/)
  expect(store.docs.get(guardPath('leases'))?.slots).toEqual([])
  return { url: wire.url, payload, bytes: Buffer.byteLength(data), elapsed, stages, trace }
}

describe('offline hybrid receipt profiles with real SDK serialization', () => {
  it('pins C to the Developer API, ignoring model, fallback, backend and base URL overrides', async () => {
    const baseline = await measure('C')
    vi.stubEnv('RECEIPT_GEMINI_PRIMARY_MODEL', 'unrelated')
    vi.stubEnv('RECEIPT_GEMINI_FALLBACK_MODEL', 'unrelated-fallback')
    vi.stubEnv('GOOGLE_GENAI_USE_VERTEXAI', 'true')
    vi.stubEnv('GOOGLE_GEMINI_BASE_URL', 'https://other.invalid/')
    const result = await measure('C', 'gemini-3.5-flash-lite-001')
    expect(result.url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent')
    expect(result.payload).toEqual(baseline.payload)
    expect(result.payload.contents).toEqual([{ role: 'user', parts: [
      { inlineData: { mimeType: 'image/png', data: png } }, { text: expect.stringContaining('Read one receipt or wallet transaction.') },
    ] }])
    expect(result.trace.attempts[0]).toMatchObject({ requestedModel: 'gemini-3.5-flash-lite',
      modelVersion: 'gemini-3.5-flash-lite-001', jsonParseOk: true, upstreamStatus: 200,
      nativeRemainingAtFetchMs: expect.any(Number), modelTimeAtFetchMs: expect.any(Number) })
    const at = result.trace.attempts[0].atMs
    const stamps = [at.admissionStart, at.admissionCommitAck, at.fetchStart, at.upstreamHeaders, at.sdkDecoded,
      at.jsonParseStart, at.jsonParseEnd, at.providerEnd, result.trace.requestMs.extractionEnd,
      result.trace.requestMs.settlementStart, result.trace.requestMs.settlementEnd]
    expect(stamps.every((stamp, i) => typeof stamp === 'number' && (i === 0 || stamp >= stamps[i - 1]!))).toBe(true)
    expect((await measure('C')).trace.attempts[0].modelVersion).toBeUndefined()
  })
  it('refuses an unguarded SDK call or different model in profile C', async () => {
    const source = createGeminiReceiptProvider('synthetic-test', 'C')
    const input = { image: new Uint8Array([1]), mimeType: 'image/png' as const }
    await expect(source.extract(input, 'gemini-3.5-flash-lite')).rejects.toThrow('guarded Flash-Lite')
    await expect(source.extract(input, 'gemini-3.6-flash', { signal: new AbortController().signal, fetch })).rejects.toThrow('guarded Flash-Lite')
    expect(fetch).not.toHaveBeenCalled()
  })
  it('reads only final text and keeps unknown SDK field names, thoughts and image content out of diagnostics', async () => {
    setup()
    const trace = createImageAiTimingTrace('synthetic')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const json = JSON.stringify(receipt)
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ modelVersion: 'gemini-3.5-flash-lite',
      candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [
        { text: 'private-thought', thought: true }, { text: json.slice(0, 25), privateFieldName: 'private' },
        { text: json.slice(25), thoughtSignature: 'private' },
      ] } }],
      usageMetadata: { ...tokens, privateFieldName: 'private' },
    })))
    const response = await createReceiptOcrHandler(createHybridReceiptOcrRuntime('C'))(request(),
      createImageRequestTime(() => 30000, trace, true), trace)
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ merchant: 'Synthetic Cafe', amountSen: 1270 })
    expect(warn).not.toHaveBeenCalled()
    expect(JSON.stringify(trace)).not.toMatch(/private|Synthetic Cafe|iVBOR|synthetic-test/)
    expect(trace.attempts[0].tokens).toEqual(tokens)
    expect(trace.attempts[0].modelVersion).toBe('gemini-3.5-flash-lite')
  })
  it.each(['gemini-3.6-flash', 'gemini-3.5-flash-lite-private', 'gemini-3.5-flash-lite\nprivate',
    { unexpected: 'private' }])('rejects a conflicting or malformed version without exposing arbitrary upstream text', async version => {
    setup()
    const trace = createImageAiTimingTrace('synthetic')
    const transport = vi.fn(async () => answer(undefined, 'STOP', version))
    vi.stubGlobal('fetch', transport)
    const response = await createReceiptOcrHandler(createHybridReceiptOcrRuntime('C'))(request(),
      createImageRequestTime(() => 30000, trace, true), trace)
    expect(response.status).toBe(503)
    expect(transport).toHaveBeenCalledOnce()
    expect(trace.settlementState).toBe('ended')
    expect(trace.attempts[0].modelVersion).toBe(version === 'gemini-3.6-flash' ? version : undefined)
    expect(trace.attempts[0].jsonParseOk).toBeUndefined()
    expect(JSON.stringify(trace)).not.toMatch(/private|Synthetic Cafe|never-log-this/)
  })
  it('does not infer settlement success from successful JSON parsing', async () => {
    setup()
    const trace = createImageAiTimingTrace('synthetic')
    vi.spyOn(mocks.budget!, 'finish').mockRejectedValueOnce(new Error('simulated lost confirmation'))
    vi.stubGlobal('fetch', vi.fn(async () => answer()))
    const result = await createReceiptOcrHandler(createHybridReceiptOcrRuntime('C'))(request(),
      createImageRequestTime(() => 30000, trace, true), trace)
    expect(result.status).toBe(503)
    expect(trace.settlementState).toBe('unconfirmed')
    expect(trace.attempts[0].jsonParseOk).toBe(true)
    expect(fetch).toHaveBeenCalledOnce()
  })
  it('separates JSON syntax failure from response decoding and never retries the C request', async () => {
    setup()
    const trace = createImageAiTimingTrace('synthetic')
    vi.stubGlobal('fetch', vi.fn(async () => answer('{bad', 'STOP', 'gemini-3.5-flash-lite')))
    const response = await createReceiptOcrHandler(createHybridReceiptOcrRuntime('C'))(request(),
      createImageRequestTime(() => 30000, trace, true), trace)
    expect(response.status).toBe(503)
    expect(trace.settlementState).toBe('ended')
    expect(trace.attempts[0].jsonParseOk).toBe(false)
    expect(trace.attempts[0].tokens).toEqual(tokens)
    expect(imageAiStageTimings(trace).attempts[0].geminiJsonParseMs).toBeTypeOf('number')
    expect(fetch).toHaveBeenCalledOnce()
  })
  it.each([429, 503, 504])('does not retry transient HTTP %i from the SDK or business router', async status => {
    setup()
    const trace = createImageAiTimingTrace('synthetic')
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: { code: status,
      status: status === 429 ? 'RESOURCE_EXHAUSTED' : 'UNAVAILABLE', message: 'synthetic' } }, { status })))
    const response = await createReceiptOcrHandler(createHybridReceiptOcrRuntime('C'))(request(),
      createImageRequestTime(() => 30000, trace, true), trace)
    expect(response.ok).toBe(false)
    expect(trace.settlementState).toBe(status === 429 ? 'ended' : 'unknown')
    expect(trace.attempts).toHaveLength(1)
    expect(trace.attempts[0].upstreamStatus).toBe(status)
    expect(trace.attempts[0].atMs.jsonParseStart).toBeUndefined()
    expect(fetch).toHaveBeenCalledOnce()
  })
  it('preserves A, isolates MINIMAL to B, adds only optional evidence to C and keeps D bounded', async () => {
    const legacy = await measure(), a = await measure('A'), b = await measure('B'), c = await measure('C'), d = await measure('D')
    expect(a.payload).toEqual(legacy.payload)
    expect(a.url).toEqual(legacy.url)
    expect(a.url).toContain('gemini-3.6-flash:')
    expect(b.url).toEqual(a.url)
    expect(b.payload).toEqual({ ...a.payload,
      generationConfig: { ...a.payload.generationConfig, thinkingConfig: { thinkingLevel: 'MINIMAL' } } })
    expect(c.url).toContain('gemini-3.5-flash-lite:')
    const original = a.payload.generationConfig.responseJsonSchema as {
      properties: Record<string, unknown>; propertyOrdering: string[]
    }
    expect(c.payload.generationConfig).toEqual({ ...a.payload.generationConfig,
      responseJsonSchema: { ...original, properties: { ...original.properties,
        transactionEvidence: original.properties.amountEvidence, statusEvidence: original.properties.amountEvidence },
      propertyOrdering: [...original.propertyOrdering, 'transactionEvidence', 'statusEvidence'] } })
    const parts = (c.payload.contents as { parts: [{ inlineData: unknown }, { text: string }] }[])[0].parts
    expect(parts[0]).toEqual({ inlineData: { mimeType: 'image/png', data: png } })
    for (const rule of ['transaction principal', 'balance, fee', 'ambiguousAmount=true, amountSen=null',
      'sign, currency and number', 'direction labels only', 'including negation', 'omit personal names']) {
      expect(parts[1].text).toContain(rule)
    }
    expect(parts[1].text).not.toMatch(/DuitNow|GrabFood|ShopeePay|TNG|validationIndex|sampleIndex/i)
    expect(d.url).toEqual(c.url)
    expect(d.payload.generationConfig).toMatchObject({ maxOutputTokens: 512, responseMimeType: 'application/json',
      responseJsonSchema: { additionalProperties: false, required: expect.arrayContaining(Object.keys(receipt)) } })
    expect(d.bytes).toBeLessThan(c.bytes)
    vi.stubEnv('RECEIPT_GEMINI_PRIMARY_MODEL', 'synthetic-unsupported')
    expect((await measure('B')).payload).toEqual(a.payload)
  })
  it('keeps original transaction and status quotes out of the API, trace and persisted guard records', async () => {
    const store = setup()
    const trace = createImageAiTimingTrace('synthetic')
    const details = { ...receipt, amountEvidence: 'Transfer amount -RM12.70', category: null, purchaseContext: null,
      transactionEvidence: 'Transaction type: Transfer', statusEvidence: 'Status: Pending' }
    const transport = vi.fn(async () => answer(JSON.stringify(details)))
    vi.stubGlobal('fetch', transport)
    const response = await createReceiptOcrHandler(createHybridReceiptOcrRuntime('C'))(request(),
      createImageRequestTime(() => 30000, trace, true), trace)
    expect(response.status).toBe(200)
    const result = await response.json()
    expect(result).toMatchObject({ amountSen: null, decision: { direction: 'transfer', status: 'pending' } })
    const visible = JSON.stringify([result, trace, [...store.docs]])
    for (const quote of [details.transactionEvidence, details.statusEvidence, details.amountEvidence]) {
      expect(visible).not.toContain(quote)
    }
    expect(transport).toHaveBeenCalledOnce()
  })
  it.each(profiles)('never sends twice even on a confirmed Google 404 (%s)', async profile => {
    const store = setup()
    const transport = vi.fn(async () => Response.json(
      { error: { code: 404, message: 'synthetic rejection', status: 'NOT_FOUND' } }, { status: 404 }))
    vi.stubGlobal('fetch', transport)
    const response = await createReceiptOcrHandler(createHybridReceiptOcrRuntime(profile))(request(),
      createImageRequestTime(() => 30000, undefined, true))
    expect(response.status).toBe(503)
    expect(response.headers.get('X-Image-AI-Request-State')).toBe('ended')
    expect(transport).toHaveBeenCalledOnce()
    expect([...store.docs].find(([k]) => k.startsWith(guardPath('day_')))?.[1]).toMatchObject({ spent: 1, reserved: 0 })
    expect(store.docs.get(guardPath('leases'))?.slots).toEqual([])
  })
  it('rejects truncated C evidence even when the returned JSON parses, without retry', async () => {
    setup()
    const synthetic = { ...receipt, transactionEvidence: 'Retail', statusEvidence: 'Paid' }
    const transport = vi.fn(async () => answer(JSON.stringify(synthetic), 'MAX_TOKENS'))
    vi.stubGlobal('fetch', transport)
    const response = await createReceiptOcrHandler(createHybridReceiptOcrRuntime('C'))(request(),
      createImageRequestTime(() => 30000, undefined, true))
    expect(response.status).toBe(503)
    expect(response.headers.get('X-Image-AI-Request-State')).toBe('ended')
    expect(transport).toHaveBeenCalledOnce()
  })
  it.each([['{bad', 'STOP'], [JSON.stringify(receipt), 'MAX_TOKENS'], ['{}', 'STOP']])(
    'rejects unusable model output without another call', async (text, reason) => {
      setup()
      const transport = vi.fn(async () => answer(text, reason))
      vi.stubGlobal('fetch', transport)
      const response = await createReceiptOcrHandler(createHybridReceiptOcrRuntime('D'))(request(),
        createImageRequestTime(() => 30000, undefined, true))
      expect(response.status).toBe(503)
      expect(response.headers.get('X-Image-AI-Request-State')).toBe('ended')
      expect(transport).toHaveBeenCalledOnce()
    })
  it('ignores incomplete and invalid measurements instead of inventing zeros', () => {
    expect(safeImageModelVersion('gemini-3.5-flash-lite-2026-12-25')).toBe('gemini-3.5-flash-lite-2026-12-25')
    expect(safeImageModelVersion('gemini-3.5-flash-lite-000123456')).toBeUndefined()
    expect(imageTokenCounts({ thoughtsTokenCount: -1, totalTokenCount: NaN, candidatesTokenCount: 0 }))
      .toEqual({ candidatesTokenCount: 0 })
    const trace = createImageAiTimingTrace('synthetic')
    trace.attempts.push({ atMs: { admissionStart: 3, admissionCommitAck: 18, fetchStart: 21, failure: 400 } })
    expect(imageAiStageTimings(trace)).toEqual({ authenticationMs: null, imageBodyMs: null, settlementMs: null,
      attempts: [{ firestoreAdmissionMs: 15, dispatchPreparationMs: 3, dispatchedAtMs: 21,
        firstResponseMs: null, receiveAndSdkDecodeMs: null, geminiJsonParseMs: null }] })
  })
  it('settles as unknown at 21s despite a 60s sample and ignores late headers, usage and parse timings', async () => {
    vi.useFakeTimers()
    const store = setup(), runtime = createHybridReceiptOcrRuntime('C')
    const trace = createImageAiTimingTrace('synthetic')
    const handler = createReceiptOcrHandler(runtime)
    let finish!: (value: Response) => void, dispatched!: () => void
    const waiting = new Promise<Response>(resolve => { finish = resolve })
    const started = new Promise<void>(resolve => { dispatched = resolve })
    const transport = vi.fn(async () => { dispatched(); return waiting })
    vi.stubGlobal('fetch', transport)
    const clock = createImageRequestTime(() => 60000 - performance.now(), trace, true)
    const pending = handler(request(), clock, trace)
    await started
    await vi.advanceTimersByTimeAsync(21001)
    const response = await pending
    expect(response.status).toBe(504)
    expect(response.headers.get('X-Image-AI-Request-State')).toBe('unknown')
    expect(trace.attempts[0].atMs.failure).toBe(21000)
    finish(answer())
    await vi.advanceTimersByTimeAsync(1000)
    expect(trace.attempts[0].atMs.upstreamHeaders).toBeUndefined()
    expect(trace.attempts[0].atMs.sdkDecoded).toBeUndefined()
    expect(trace.attempts[0].tokens).toBeUndefined()
    expect(trace.attempts[0].atMs.jsonParseEnd).toBeUndefined()
    expect(trace.attempts[0].modelVersion).toBeUndefined()
    expect(trace.settlementState).toBe('unknown')
    const blocked = await handler(request(), createImageRequestTime(() => 30000, undefined, true))
    expect(blocked.status).toBe(429)
    expect(transport).toHaveBeenCalledOnce()
    expect([...store.docs].find(([k]) => k.startsWith(guardPath('req_')))?.[1])
      .toMatchObject({ state: 'unknown', started: 1, inFlight: true })
    expect([...store.docs].find(([k]) => k.startsWith(guardPath('day_')))?.[1]).toMatchObject({ spent: 1, reserved: 0 })
  })
  it.each([[60000, 25000, 21000], [30000, 25000, 21000], [20000, 15000, 11000]])(
    'respects both the soft cap and native remaining time at %d ms', async (window, response, model) => {
      vi.useFakeTimers()
      const runtime = createHybridReceiptOcrRuntime('A')
      const handler = createImageAiFunction(async (_req, clock) => {
        expect(clock?.deadline('response')).toBe(Date.now() + response)
        expect(clock?.deadline('model')).toBe(Date.now() + model)
        return new Response('ok')
      }, 'receipt-ocr', runtime)
      await handler({ httpMethod: 'POST', headers: {}, body: null }, { getRemainingTimeInMillis: () => window })
    })
  it('compares local handler costs, zero external calls', async () => {
    const measurements: Record<string, number[]> = { A: [], B: [], C: [], D: [] }
    const bytes: Record<string, number> = {}
    for (let round = 0; round < 33; round++) {
      for (let i = 0; i < profiles.length; i++) {
        const profile = profiles[(round + i) % profiles.length]
        const run = await measure(profile)
        if (round > 0) measurements[profile].push(run.elapsed)
        bytes[profile] = run.bytes
      }
    }
    for (const profile of profiles) {
      const values = measurements[profile].sort((a, b) => a - b)
      console.info('OFFLINE ' + JSON.stringify({ profile, n: values.length, sdkRequestBytes: bytes[profile],
        medianMs: +((values[15] + values[16]) / 2).toFixed(3), p95Ms: +values[30].toFixed(3) }))
    }
  })
})

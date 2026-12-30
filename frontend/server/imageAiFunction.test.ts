// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { createImageAiFunction, type ImageLambdaContext } from './imageAiFunction'
import { createReceiptOcrHandler } from './receiptOcrHandler'
import { receiptTimingGrantForBuild } from '../scripts/prepareCosmosDiagnostics'
import type { NetlifyLegacyEvent } from './netlifyLegacyAdapter'
const build = vi.hoisted(() => ({ scope: 'staging' as string | null, grant: null as string | null, sample: null as string | null }))
vi.mock('./imageAiBuildContext', () => ({
  get imageAiBuildScope() { return build.scope },
  get imageAiReceiptTimingGrant() { return build.grant },
  get imageAiRuntimeSampleGrant() { return build.sample },
  imageAiReceiptTrialStart: null,
}))
const token = '7a'.repeat(32), hash = createHash('sha256').update(token).digest('hex')
const now = 1800000000000
function environment(extra: NodeJS.ProcessEnv = {}) {
  return { IMAGE_AI_DIAGNOSTICS_ENABLED: 'true', IMAGE_AI_DIAGNOSTICS_TOKEN_SHA256: hash,
    IMAGE_AI_DIAGNOSTICS_WINDOW: `${now - 1000}.${now + 600000}`, VITE_FIREBASE_PROJECT_ID: 'demo-only',
    COMMIT_REF: 'a'.repeat(40), ...extra }
}
function event(extra: Partial<NetlifyLegacyEvent> = {}): NetlifyLegacyEvent {
  return { httpMethod: 'POST', body: null, path: '/.netlify/functions/receipt-ocr',
    headers: { 'x-edenos-runtime-diagnostic': 'v1', authorization: `Bearer ${token}` }, ...extra }
}
function setup(env: NodeJS.ProcessEnv = environment(), inspect = vi.fn().mockResolvedValue({ status: 'synthetic-only' })) {
  const ocr = vi.fn(async () => new Response('ordinary', { status: 401, headers: { 'Cache-Control': 'no-store' } }))
  return { inspect, ocr, handler: createImageAiFunction(ocr, 'receipt-ocr', { inspectAdmin: inspect }, env) }
}
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); build.scope = 'staging'; build.grant = null; build.sample = null })
describe('same-function runtime diagnostic capability gate', () => {
  it.each([{}, { IMAGE_AI_DIAGNOSTICS_ENABLED: 'false' }, { IMAGE_AI_DIAGNOSTICS_ENABLED: '1' },
    environment({ IMAGE_AI_ENABLED: 'true' }), environment({ IMAGE_AI_DIAGNOSTICS_TOKEN_SHA256: token + '0' }),
    environment({ IMAGE_AI_DIAGNOSTICS_TOKEN_SHA256: 'X'.repeat(64) }), environment({ IMAGE_AI_DIAGNOSTICS_WINDOW: '' }),
    environment({ IMAGE_AI_DIAGNOSTICS_WINDOW: `${now}.${now + 900001}` }),
    environment({ IMAGE_AI_DIAGNOSTICS_WINDOW: `${now}.${now}` }),
    environment({ IMAGE_AI_DIAGNOSTICS_WINDOW: `${now + 1}.${now + 900000}` }),
    environment({ IMAGE_AI_DIAGNOSTICS_WINDOW: `${now - 900000}.${now}` }),
  ])('defaults/invalid settings/fee enable fail closed before Admin: %j', async env => {
    vi.spyOn(Date, 'now').mockReturnValue(now)
    const s = setup(env)
    expect((await s.handler(event())).statusCode).toBe(404)
    expect(s.inspect).not.toHaveBeenCalled(); expect(s.ocr).not.toHaveBeenCalled()
  })
  it.each(['production', null, 'preview'])('never allows diagnostic in %s build', async scope => {
    build.scope = scope; vi.spyOn(Date, 'now').mockReturnValue(now)
    const s = setup(); expect((await s.handler(event())).statusCode).toBe(404)
    expect(s.inspect).not.toHaveBeenCalled()
  })
  it.each([undefined, '', 'Bearer invalid', `Bearer ${'8b'.repeat(32)}`, `Bearer ${hash}`, 'Bearer ' + 'x'.repeat(10000)])('rejects missing/wrong capability without cloud calls', async authorization => {
    vi.spyOn(Date, 'now').mockReturnValue(now)
    const s = setup()
    expect((await s.handler(event({ headers: { 'x-edenos-runtime-diagnostic': 'v1', authorization } }))).statusCode).toBe(401)
    expect(s.inspect).not.toHaveBeenCalled(); expect(s.ocr).not.toHaveBeenCalled()
  })
  it('rejects ambiguous duplicate Authorization headers', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(now); const s = setup()
    const result = await s.handler(event({ headers: { 'x-edenos-runtime-diagnostic': 'v1', authorization: `Bearer ${token}`, Authorization: `Bearer ${token}` } }))
    expect(result.statusCode).toBe(401); expect(s.inspect).not.toHaveBeenCalled()
  })
  it.each([{ httpMethod: 'GET' }, { body: 'do-not-read-image-or-private-record' },
    { headers: { 'x-edenos-runtime-diagnostic': 'v2', authorization: `Bearer ${token}` } },
    { headers: { 'x-edenos-runtime-diagnostic': 'v1', 'X-EdenOS-Runtime-Diagnostic': 'v1', authorization: `Bearer ${token}` } },
  ])('rejects malformed marked requests and never falls through to OCR', async extra => {
    vi.spyOn(Date, 'now').mockReturnValue(now); const s = setup()
    expect((await s.handler(event(extra))).statusCode).toBe(400)
    expect(s.inspect).not.toHaveBeenCalled(); expect(s.ocr).not.toHaveBeenCalled()
  })
  it('samples the actual invocation context and never calls this a configured maximum', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(now); const s = setup()
    const remaining = vi.fn().mockReturnValueOnce(59800).mockReturnValueOnce(59800)
    const result = await s.handler(event(), { getRemainingTimeInMillis: remaining, invokedFunctionArn: 'private-arn-not-returned' })
    const data = JSON.parse(result.body)
    expect(result.statusCode).toBe(200)
    expect(data).toMatchObject({ operation: 'receipt-ocr', deploymentCommit: 'a'.repeat(40),
      execution: { status: 'observed', source: 'same-function-lambda-context', entry: { remainingMs: 59800 }, configuredMaximumMs: null, maximumVerified: false } })
    expect(result.headers['cache-control']).toBe('no-store'); expect(result.headers['access-control-allow-origin']).toBeUndefined()
    expect(s.inspect).toHaveBeenCalledWith('demo-only', expect.any(AbortSignal)); expect(s.ocr).not.toHaveBeenCalled()
    for (const secret of [token, hash, 'private-arn-not-returned', 'demo-only']) expect(result.body).not.toContain(secret)
  })
  it.each([undefined, { getRemainingTimeInMillis: () => Number.NaN }, { getRemainingTimeInMillis: () => 900001 },
    { getRemainingTimeInMillis: () => { throw Error('private context') } }])('missing/invalid platform data stays unverified', async (context?: ImageLambdaContext) => {
    vi.spyOn(Date, 'now').mockReturnValue(now); const s = setup()
    const data = JSON.parse((await s.handler(event(), context)).body)
    expect(data.execution).toMatchObject({ status: 'unavailable', entry: null, configuredMaximumMs: null, maximumVerified: false })
  })
  it('does not accept increasing/inconsistent remaining time', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(now); const s = setup()
    const result = await s.handler(event(), { getRemainingTimeInMillis: vi.fn().mockReturnValueOnce(30000).mockReturnValueOnce(60000) })
    expect(JSON.parse(result.body).execution.status).toBe('unavailable')
  })
  it('refuses a probe too close to the platform deadline', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(now); const s = setup()
    expect((await s.handler(event(), { getRemainingTimeInMillis: () => 5999 })).statusCode).toBe(503)
    expect(s.inspect).not.toHaveBeenCalled()
  })
  it('bounds the diagnostic and aborts late work without leaking errors', async () => {
    vi.useFakeTimers(); vi.setSystemTime(now)
    const inspect = vi.fn((_expectedProject: string, _signal: AbortSignal) => new Promise<never>(() => {})), s = setup(environment(), inspect)
    const pending = s.handler(event()); await vi.advanceTimersByTimeAsync(5000)
    expect(await pending).toMatchObject({ statusCode: 503, body: '{"code":"diagnostic-unavailable"}' })
    expect(inspect.mock.calls[0][1].aborted).toBe(true); expect(s.ocr).not.toHaveBeenCalled()
  })
  it('suppresses upstream exceptions and logs', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(now)
    const warn = vi.spyOn(console, 'warn'), error = vi.spyOn(console, 'error')
    const s = setup(environment(), vi.fn().mockRejectedValue(Error('private-key or upstream token')))
    expect((await s.handler(event())).body).toBe('{"code":"diagnostic-unavailable"}')
    expect(warn).not.toHaveBeenCalled(); expect(error).not.toHaveBeenCalled()
  })
  it('passes an unavailable clock safely to ordinary OCR without entering diagnostics', async () => {
    const s = setup(), remaining = vi.fn(() => { throw Error('unavailable') })
    expect((await s.handler(event({ headers: {}, rawUrl: 'https://example.invalid/?diagnostics=1' }), { getRemainingTimeInMillis: remaining })).body).toBe('ordinary')
    expect(s.ocr).toHaveBeenCalledOnce(); expect(s.inspect).not.toHaveBeenCalled(); expect(remaining).toHaveBeenCalledOnce()
    expect(s.ocr).toHaveBeenCalledWith(expect.any(Request), null)
  })
  it('captures native timing before passing normal OCR through the adapter', async () => {
    const s = setup(), remaining = vi.fn(() => 30000)
    await s.handler(event({ headers: {} }), { getRemainingTimeInMillis: remaining })
    expect(s.ocr).toHaveBeenCalledWith(expect.any(Request), expect.objectContaining({ deadline: expect.any(Function) }))
    expect(s.inspect).not.toHaveBeenCalled()
  })
  it('accepts a single grant only from the exact checked-out Staging merge', () => {
    const sha = 'a'.repeat(40), parent = 'b'.repeat(40), grant = `${now - 1}.${now + 1000}.${hash}`
    const line = `EdenOS-Receipt-Timing-Grant: ${grant}`
    const env = { NETLIFY: 'true', CONTEXT: 'branch-deploy', BRANCH: 'staging', COMMIT_REF: sha }
    const read = vi.fn(() => `${sha} commit 256\ntree ${'d'.repeat(40)}\nparent ${parent}\nparent ${'c'.repeat(40)}\n\nMerge timing\r\n${line}\r\n`)
    expect(receiptTimingGrantForBuild(env, read)).toBe(grant)
    expect(receiptTimingGrantForBuild({ ...env, BRANCH: 'main' }, read)).toBeNull()
    expect(receiptTimingGrantForBuild({ ...env, CONTEXT: 'deploy-preview' }, read)).toBeNull()
    expect(receiptTimingGrantForBuild({ ...env, COMMIT_REF: parent }, read)).toBeNull()
    expect(receiptTimingGrantForBuild(env, () => `${sha} commit 128\nparent ${parent}\n\n${line}`)).toBeNull()
    expect(receiptTimingGrantForBuild(env, () => read() + line)).toBeNull()
  })
  it.each([
    { scope: 'staging', operation: 'receipt-ocr', grant: `${now - 1}.${now + 1000}.${hash}`, supplied: token, records: true },
    { scope: 'staging', operation: 'receipt-ocr', grant: undefined, supplied: token, records: false },
    { scope: 'staging', operation: 'receipt-ocr', grant: `${now - 2000}.${now - 1}.${hash}`, supplied: token, records: false },
    { scope: 'staging', operation: 'receipt-ocr', grant: `${now - 1}.${now + 900001}.${hash}`, supplied: token, records: false },
    { scope: 'staging', operation: 'receipt-ocr', grant: `${now - 1}.${now + 1000}.${hash}`, supplied: 'ab'.repeat(32), records: false },
    { scope: 'production', operation: 'receipt-ocr', grant: `${now - 1}.${now + 1000}.${hash}`, supplied: token, records: false },
    { scope: 'staging', operation: 'fitness-screenshot', grant: `${now - 1}.${now + 1000}.${hash}`, supplied: token, records: false },
  ] as const)('uses a short grant and leaves the normal unauthenticated response unchanged', async ({ scope, operation, grant, supplied, records }) => {
    build.scope = scope
    build.grant = grant ?? null
    vi.spyOn(Date, 'now').mockReturnValue(now)
    const log = vi.spyOn(console, 'info').mockImplementation(() => {})
    const deps = { verifyToken: vi.fn(), isConfigured: vi.fn(), getBudget: vi.fn(), extract: vi.fn() }
    const ocr = createReceiptOcrHandler(deps, operation)
    const handler = createImageAiFunction(ocr, operation, { inspectAdmin: vi.fn() }, {})
    const safe = await handler(event({ headers: { 'x-edenos-receipt-timing': supplied }, body: 'synthetic-private-image' }),
      { getRemainingTimeInMillis: () => 30000 })
    expect(safe.statusCode).toBe(401)
    expect(JSON.parse(safe.body)).toEqual({ code: 'auth' })
    expect(deps.verifyToken).not.toHaveBeenCalled()
    expect(deps.getBudget).not.toHaveBeenCalled()
    expect(deps.extract).not.toHaveBeenCalled()
    if (records) {
      expect(log).toHaveBeenCalledOnce()
      expect(log.mock.calls[0][0]).toBe('Receipt OCR timing')
      expect(JSON.parse(log.mock.calls[0][1])).toMatchObject({
        correlation: expect.stringMatching(/^[a-f0-9-]{36}$/), entryRemainingMs: 30000,
        entryResponseBudgetMs: 25000, entryModelBudgetMs: 21000, platformMarginMs: 5000,
        settlementReserveMs: 4000, responseCapMs: 45000, completionRemainingMs: 30000, httpStatus: 401,
        attempts: [], requestMs: {},
      })
      expect(JSON.stringify(log.mock.calls)).not.toMatch(new RegExp(`synthetic-private-|${token}|${hash}`))
    } else expect(log).not.toHaveBeenCalled()
  })
})

describe('isolated no-model clock sample', () => {
  const line = `${now - 100}.${now + 600000}.${hash}`
  const headers = { 'x-edenos-runtime-diagnostic': 'timing-v2', authorization: 'Bearer ' + token }
  it('separates the two capabilities and the receipt trial on the checked-out staging merge', () => {
    const sha = 'a'.repeat(40)
    const env = { NETLIFY: 'true', CONTEXT: 'branch-deploy', BRANCH: 'staging', COMMIT_REF: sha }
    const read = () => `${sha} commit 256\ntree ${'d'.repeat(40)}\nparent ${'b'.repeat(40)}\nparent ${'c'.repeat(40)}\n\nMerge\nEdenOS-Runtime-Sample-Grant: ${line}\nEdenOS-Receipt-A-Trial: ${now}\n`
    const runtimeOnly = () => read().split('EdenOS-Receipt-A-Trial:')[0]
    expect(receiptTimingGrantForBuild(env, runtimeOnly, 'runtime')).toBe(line)
    expect(receiptTimingGrantForBuild(env, read, 'runtime')).toBeNull()
    expect(receiptTimingGrantForBuild(env, read)).toBeNull()
    expect(receiptTimingGrantForBuild(env, () => runtimeOnly() + 'EdenOS-Runtime-Sample-Grant: ' + line, 'runtime')).toBeNull()
    expect(receiptTimingGrantForBuild({ ...env, CONTEXT: 'deploy-preview' }, runtimeOnly, 'runtime')).toBeNull()
  })
  it.each(['receipt-ocr', 'fitness-screenshot', 'batch-transactions-screenshot'] as const)('samples %s without Admin, extraction or logs', async operation => {
    vi.useFakeTimers(); vi.setSystemTime(now); build.sample = line
    const inspectAdmin = vi.fn(), ocr = vi.fn(), info = vi.spyOn(console, 'info')
    const handler = createImageAiFunction(ocr, operation, { inspectAdmin, hybridReceipt: true }, { IMAGE_AI_ENABLED: 'true' })
    const pending = handler(event({ headers }), { getRemainingTimeInMillis: () => 59999 - (Date.now() - now) })
    await vi.advanceTimersByTimeAsync(120)
    const result = await pending
    expect(result.statusCode).toBe(200)
    expect(result.headers['cache-control']).toBe('no-store')
    const cap = operation === 'receipt-ocr' ? 25000 : 45000
    expect(JSON.parse(result.body)).toEqual({ operation, schema: 2, source: 'same-function-lambda-context',
      entryRemainingMs: 59999, completionRemainingMs: 59879, elapsedMs: 120, responseCapMs: cap, entryResponseBudgetMs: cap,
      entryModelBudgetMs: cap - 4000, settlementReserveMs: 4000, platformMarginMs: 5000, maximumVerified: false })
    expect(inspectAdmin).not.toHaveBeenCalled(); expect(ocr).not.toHaveBeenCalled(); expect(info).not.toHaveBeenCalled()
  })
  it('denies missing, wrong, expired, overlong, replayed receipt grants or nonempty probes', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(now)
    const s = setup()
    build.grant = line
    for (const sample of [null, `${now - 500}.${now}.${hash}`, `${now}.${now + 900001}.${hash}`, `${now}.${now + 1000}.${token}`]) {
      build.sample = sample
      expect((await s.handler(event({ headers }))).statusCode).toBe(404)
    }
    build.sample = line
    expect((await s.handler(event({ headers, body: 'x' }))).statusCode).toBe(404)
    expect((await s.handler(event({ headers: { ...headers, authorization: undefined } }))).statusCode).toBe(404)
    expect((await s.handler(event({ headers, httpMethod: 'GET' }))).statusCode).toBe(404)
    expect((await s.handler(event({ headers }))).statusCode).toBe(503)
    build.scope = 'production'
    expect((await s.handler(event({ headers }))).statusCode).toBe(404)
    expect(s.inspect).not.toHaveBeenCalled(); expect(s.ocr).not.toHaveBeenCalled()
  })
})

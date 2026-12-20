// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest'
import { handler } from '../netlify/functions/eden-art.mjs'
import { stagingOrigin } from './artworkHandler'

const { verify, connect, get } = vi.hoisted(() => ({
  verify: vi.fn(), connect: vi.fn(), get: vi.fn(),
}))
vi.mock('firebase-admin/app', () => ({ getApps: () => [], initializeApp: () => ({}) }))
vi.mock('firebase-admin/auth', () => ({ getAuth: () => ({ verifyIdToken: verify }) }))
vi.mock('@netlify/blobs', () => ({ connectLambda: connect, getStore: () => ({ get }) }))
vi.mock('../shared/stagingArtwork', async () => {
  const { createHash } = await import('node:crypto')
  const sha256 = createHash('sha256').update(new Uint8Array([255, 0, 128])).digest('hex')
  return { artworkStore: 'test-store', findArtwork: () => ({ file: 'test.webp', bytes: 3, sha256 }) }
})

const event = {
  rawUrl: stagingOrigin + '/.netlify/functions/eden-art?file=test.webp',
  httpMethod: 'GET', headers: { authorization: 'Bearer fixture' }, blobs: 'test-context',
}
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks() })

it('rejects an invalid session without connecting to storage', async () => {
  vi.stubEnv('VITE_FIREBASE_PROJECT_ID', 'demo-eden-art')
  vi.stubEnv('FIREBASE_AUTH_EMULATOR_HOST', '')
  verify.mockRejectedValueOnce(new Error('expired'))
  expect(await handler(event)).toMatchObject({ statusCode: 401, body: '', isBase64Encoded: false })
  expect(connect).not.toHaveBeenCalled()
  expect(get).not.toHaveBeenCalled()
})

it('connects the verified Lambda invocation and returns the original binary bytes', async () => {
  vi.stubEnv('VITE_FIREBASE_PROJECT_ID', 'demo-eden-art')
  vi.stubEnv('FIREBASE_AUTH_EMULATOR_HOST', '')
  verify.mockResolvedValueOnce({ uid: 'demo-user' })
  get.mockResolvedValueOnce(new Uint8Array([255, 0, 128]).buffer)
  const result = await handler(event)
  expect(verify).toHaveBeenCalledWith('fixture')
  expect(connect).toHaveBeenCalledWith(event)
  expect(result).toMatchObject({ statusCode: 200, isBase64Encoded: true })
  expect(result.headers['content-type']).toBe('image/webp')
  expect(result.headers['cache-control']).toContain('no-store')
  expect([...Buffer.from(result.body, 'base64')]).toEqual([255, 0, 128])
})

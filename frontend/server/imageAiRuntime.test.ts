// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
const mock = vi.hoisted(() => ({ scope: null as 'production' | 'staging' | null, verify: vi.fn(), firestore: vi.fn() }))
vi.mock('./imageAiBuildContext', () => ({ get imageAiBuildScope() { return mock.scope } }))
vi.mock('firebase-admin/app', () => ({ cert: vi.fn(), getApps: () => [], initializeApp: () => ({}) }))
vi.mock('firebase-admin/auth', () => ({ getAuth: () => ({ verifyIdToken: mock.verify }) }))
vi.mock('firebase-admin/firestore', () => ({ getFirestore: mock.firestore }))
import { createImageAiRuntime, isGoogleImageIdentity } from './imageAiRuntime'
import { imageAiScopeForBuild } from '../scripts/prepareCosmosDiagnostics'

const account = JSON.stringify({ project_id: 'demo-only', client_email: 'test@example.invalid', private_key: 'synthetic' })
afterEach(() => { mock.scope = null; vi.clearAllMocks() })
describe('server-only image AI authorization and scope', () => {
  it.each(['anonymous', 'password', 'custom', undefined])('rejects a token without verified Google provider: %s', (provider) => {
    expect(isGoogleImageIdentity({ uid: 'alice', firebase: { sign_in_provider: provider, identities: { 'google.com': ['synthetic'] } } })).toBe(false)
  })
  it('requires Google identity evidence as well as provider and UID', () => {
    expect(isGoogleImageIdentity({ uid: 'alice', firebase: { sign_in_provider: 'google.com' } })).toBe(false)
    expect(isGoogleImageIdentity({ uid: 'alice', firebase: { sign_in_provider: 'google.com', identities: { 'google.com': ['synthetic'] } } })).toBe(true)
  })
  it('checks revoked tokens server-side without reading Firestore for Guest rejection', async () => {
    mock.verify.mockResolvedValue({ uid: 'alice', firebase: { sign_in_provider: 'anonymous' } })
    const runtime = createImageAiRuntime({ EDENOS_GOOGLE_SERVICE_ACCOUNT_JSON: account })
    expect(await runtime.verifyToken('synthetic-token')).toEqual({ uid: 'alice', google: false })
    expect(mock.verify).toHaveBeenCalledWith('synthetic-token', true)
    expect(mock.firestore).not.toHaveBeenCalled()
  })
  it('fails closed unless runtime scope and trusted build scope agree and enabled is explicitly true', () => {
    mock.scope = 'staging'
    for (const env of [{}, { IMAGE_AI_ENABLED: 'true', IMAGE_AI_SCOPE: 'production' }, { IMAGE_AI_ENABLED: 'true', IMAGE_AI_SCOPE: 'preview' }]) {
      const runtime = createImageAiRuntime({ EDENOS_GOOGLE_SERVICE_ACCOUNT_JSON: account, ...env })
      expect(runtime.configured()).toBe(false); expect(() => runtime.getBudget()).toThrow('ai-disabled')
    }
    expect(createImageAiRuntime({ EDENOS_GOOGLE_SERVICE_ACCOUNT_JSON: account, IMAGE_AI_ENABLED: 'true', IMAGE_AI_SCOPE: 'staging' }).configured()).toBe(true)
  })
  it('derives scope only from trusted build metadata and excludes previews/local builds', () => {
    expect(imageAiScopeForBuild({ NETLIFY: 'true', CONTEXT: 'production', BRANCH: 'main' })).toBe('production')
    expect(imageAiScopeForBuild({ NETLIFY: 'true', CONTEXT: 'branch-deploy', BRANCH: 'staging' })).toBe('staging')
    for (const env of [{}, { NETLIFY: 'true', CONTEXT: 'deploy-preview', BRANCH: 'staging' }, { NETLIFY: 'true', CONTEXT: 'production', BRANCH: 'feature' }]) expect(imageAiScopeForBuild(env)).toBeNull()
  })
})

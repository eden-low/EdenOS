// @vitest-environment node
import { generateKeyPairSync } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cert, deleteApp, getApps, initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
vi.mock('./imageAiBuildContext', () => ({ imageAiBuildScope: 'staging' }))
import * as stage from './stagingImageTools'
vi.mock('./imageAiBuildFeatures', () => ({ get staging() { return stage } }))
import { createImageAiRuntime } from './imageAiRuntime'

function stagingRuntime(config: NodeJS.ProcessEnv) {
  const runtime = createImageAiRuntime(config)
  if (!runtime.inspectAdmin) throw new Error('Expected the staging-only diagnostic hook')
  return { ...runtime, inspectAdmin: runtime.inspectAdmin }
}

const email = 'synthetic@demo-only.iam.gserviceaccount.com'
// Generated in memory only; never a real service account or persisted credential.
const privateKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
const account = { project_id: 'demo-only', client_email: email, private_key: privateKey }
const env = { EDENOS_GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify(account), IMAGE_AI_ENABLED: 'true', IMAGE_AI_SCOPE: 'staging' }
afterEach(async () => {
  vi.restoreAllMocks(); vi.unstubAllGlobals()
  await Promise.all(getApps().filter(app => app.name === 'edenos-image-ai').map(app => deleteApp(app)))
})
describe('real local Admin SDK initialization shared by OCR and probe', () => {
  it('uses one actual named app, initialized certificate and Firestore project without reading records', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ email, verified_email: true })).mockResolvedValueOnce(Response.json({ permissions: [] }))
    vi.stubGlobal('fetch', fetcher)
    const runtime = stagingRuntime(env)
    expect(runtime.configured()).toBe(true)
    runtime.getBudget() // Constructs the actual SDK client, no transaction/document operation.
    const app = getApps().find(app => app.name === 'edenos-image-ai')!
    expect(getFirestore(app)).toHaveProperty('projectId', 'demo-only')
    const token = vi.spyOn(app.options.credential!, 'getAccessToken').mockResolvedValue({ access_token: 'synthetic-runtime-token', expires_in: 3600 })
    await expect(runtime.verifyToken('not-a-jwt')).rejects.toThrow()
    const result = await runtime.inspectAdmin('demo-only', new AbortController().signal)
    expect(result.initialized).toMatchObject({ matchesDeclared: true, matchesExpectedProject: true })
    expect(result.googlePrincipal).toMatchObject({ status: 'verified', matchesInitialized: true })
    expect(token).toHaveBeenCalledOnce(); expect(fetcher).toHaveBeenCalledTimes(2)
    expect(getApps().filter(a => a.name === 'edenos-image-ai')).toEqual([app])
    expect(JSON.stringify(result)).not.toContain(email); expect(JSON.stringify(result)).not.toContain(privateKey)
  })
  it('detects a differently initialized named app rather than silently claiming the new declaration', async () => {
    const app = initializeApp({ credential: cert({ projectId: 'other-project', clientEmail: 'other@other-project.iam.gserviceaccount.com', privateKey }) }, 'edenos-image-ai')
    const token = vi.spyOn(app.options.credential!, 'getAccessToken')
    const fetcher = vi.fn().mockRejectedValue(Error('network forbidden')); vi.stubGlobal('fetch', fetcher)
    const result = await stagingRuntime(env).inspectAdmin('demo-only', new AbortController().signal)
    expect(result.initialized.matchesDeclared).toBe(false)
    expect(result.initialized.matchesExpectedProject).toBe(false)
    expect(result.googlePrincipal.status).toBe('unverified')
    expect(token).not.toHaveBeenCalled(); expect(fetcher).not.toHaveBeenCalled()
    expect(getApps().filter(a => a.name === 'edenos-image-ai')).toEqual([app])
  })
  it('does not fall back to ambient credentials when the OCR credential is missing', async () => {
    const fetcher = vi.fn().mockRejectedValue(Error('network forbidden')); vi.stubGlobal('fetch', fetcher)
    await expect(stagingRuntime({}).inspectAdmin('demo-only', new AbortController().signal)).rejects.toThrow('diagnostic-unavailable')
    expect(fetcher).not.toHaveBeenCalled(); expect(getApps().filter(a => a.name === 'edenos-image-ai')).toHaveLength(0)
  })
})

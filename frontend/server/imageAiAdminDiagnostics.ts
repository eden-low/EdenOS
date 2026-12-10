import { createHash } from 'node:crypto'
import type { App } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'

export const imageDiagnosticPermissions = [
  'datastore.databases.get', 'datastore.entities.get', 'datastore.entities.create',
  'datastore.entities.update', 'datastore.entities.delete', 'firebaseauth.users.get',
] as const
export const diagnosticFingerprint = (value: string) => createHash('sha256').update(value).digest('hex')
export interface DeclaredImageAccount { project_id: string; client_email: string }
const projectPattern = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/
const serviceAccountPattern = /^[a-zA-Z0-9._-]+@[a-zA-Z0-9.-]+\.gserviceaccount\.com$/
const fingerprint = (value: unknown) => typeof value === 'string' && value ? diagnosticFingerprint(value) : null

/** Same initialized app/credential as OCR; never infer the authenticated principal from JSON alone. */
export async function inspectImageAiAdmin(app: App, declared: DeclaredImageAccount, expectedProject: string,
  signal: AbortSignal, fetcher: typeof fetch = fetch) {
  if (!projectPattern.test(expectedProject)) throw new Error('diagnostic-unavailable')
  const credential = app.options.credential
  const initialized = credential as unknown as { projectId?: unknown; clientEmail?: unknown } | undefined
  let sdkProject: string | undefined
  try {
    const client: unknown = getFirestore(app)
    if (client && typeof client === 'object' && 'projectId' in client && typeof client.projectId === 'string') sdkProject = client.projectId
  } catch { /* Unknown stays unknown; no document read. */ }
  const initializedEmail = initialized?.clientEmail
  const initializedProject = initialized?.projectId
  const evidence = {
    declared: { projectFingerprint: fingerprint(declared.project_id), serviceAccountFingerprint: fingerprint(declared.client_email) },
    initialized: { projectFingerprint: fingerprint(initializedProject), serviceAccountFingerprint: fingerprint(initializedEmail),
      firestoreProjectFingerprint: fingerprint(sdkProject),
      matchesDeclared: initializedProject === declared.project_id && initializedEmail === declared.client_email,
      matchesExpectedProject: initializedProject === expectedProject && sdkProject === expectedProject },
    googlePrincipal: { status: 'unverified' as 'unverified' | 'verified', serviceAccountFingerprint: null as string | null,
      matchesInitialized: false },
    iam: { status: 'not-attempted' as 'not-attempted' | 'checked' | 'unavailable',
      permissions: null as Record<string, boolean> | null, businessOperationsExercised: false },
  }
  // 旧命名 App 可能复用不同凭据；不能用新环境变量的声明替代它的实际身份。
  if (!credential || !evidence.initialized.matchesDeclared || !evidence.initialized.matchesExpectedProject ||
    typeof initializedEmail !== 'string' || !serviceAccountPattern.test(initializedEmail)) return evidence
  async function request(url: string, token: string, body?: object): Promise<Record<string, unknown>> {
    signal.throwIfAborted()
    const response = await fetcher(url, { method: body ? 'POST' : 'GET', redirect: 'error', signal,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}) })
    if (!response.ok) throw new Error('diagnostic-unavailable')
    // 固定 Google 管理接口的最小响应；不把上游错误、身份原文或任意字段转发给客户端。
    const text = await response.text()
    if (text.length > 16384) throw new Error('diagnostic-unavailable')
    const data: unknown = JSON.parse(text)
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('diagnostic-unavailable')
    return data as Record<string, unknown>
  }
  let token: string
  try {
    signal.throwIfAborted()
    const access = await credential.getAccessToken()
    signal.throwIfAborted()
    if (!access.access_token || typeof access.access_token !== 'string') return evidence
    token = access.access_token
    const identity = await request('https://www.googleapis.com/oauth2/v2/userinfo?fields=email,verified_email', token)
    if (identity.verified_email !== true || typeof identity.email !== 'string' || !serviceAccountPattern.test(identity.email)) return evidence
    evidence.googlePrincipal.serviceAccountFingerprint = fingerprint(identity.email)
    evidence.googlePrincipal.matchesInitialized = identity.email === initializedEmail
    if (!evidence.googlePrincipal.matchesInitialized) return evidence
    evidence.googlePrincipal.status = 'verified'
  } catch { return evidence }
  try {
    const result = await request(`https://cloudresourcemanager.googleapis.com/v1/projects/${expectedProject}:testIamPermissions`, token,
      { permissions: imageDiagnosticPermissions })
    const permissions = result.permissions === undefined ? [] : result.permissions
    if (!Array.isArray(permissions) || !permissions.every(p => typeof p === 'string' && (imageDiagnosticPermissions as readonly string[]).includes(p))) {
      throw new Error('diagnostic-unavailable')
    }
    evidence.iam.status = 'checked'
    evidence.iam.permissions = Object.fromEntries(imageDiagnosticPermissions.map(p => [p, permissions.includes(p)]))
  } catch { evidence.iam.status = 'unavailable' }
  return evidence
}

// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { App } from 'firebase-admin/app'
import { diagnosticFingerprint, imageDiagnosticPermissions, inspectImageAiAdmin } from './imageAiAdminDiagnostics'
const sdk = vi.hoisted(() => ({ project: 'demo-only' as string | undefined, fail: false }))
vi.mock('firebase-admin/firestore', () => ({ getFirestore: () => ({ get projectId() {
  if (sdk.fail) throw Error('private SDK configuration')
  return sdk.project
} }) }))
const email = 'synthetic@demo-only.iam.gserviceaccount.com'
const declared = { project_id: 'demo-only', client_email: email }
function fixture(overrides: object = {}) {
  const access = vi.fn().mockResolvedValue({ access_token: 'synthetic-service-token', expires_in: 3600 })
  const app = { name: 'edenos-image-ai', options: { credential: { projectId: 'demo-only', clientEmail: email, getAccessToken: access, ...overrides } } } as unknown as App
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ email, verified_email: true, id: 'private-account-id' }))
    .mockResolvedValueOnce(Response.json({ permissions: [...imageDiagnosticPermissions] }))
  return { access, app, fetcher }
}
const signal = () => new AbortController().signal
beforeEach(() => { vi.stubGlobal('fetch', vi.fn().mockRejectedValue(Error('real network forbidden'))) })
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); sdk.project = 'demo-only'; sdk.fail = false })
describe('Admin diagnostic declaration, actual principal and IAM separation', () => {
  it('uses the initialized credential token and fixed read-only APIs; returns only whitelisted evidence', async () => {
    const s = fixture(), abort = signal()
    const result = await inspectImageAiAdmin(s.app, declared, 'demo-only', abort, s.fetcher)
    expect(result).toMatchObject({ initialized: { matchesDeclared: true, matchesExpectedProject: true },
      googlePrincipal: { status: 'verified', matchesInitialized: true, serviceAccountFingerprint: diagnosticFingerprint(email) },
      iam: { status: 'checked', businessOperationsExercised: false } })
    expect(s.access).toHaveBeenCalledOnce(); expect(s.fetcher).toHaveBeenCalledTimes(2)
    expect(s.fetcher.mock.calls[0]).toEqual(['https://www.googleapis.com/oauth2/v2/userinfo?fields=email,verified_email',
      { method: 'GET', headers: { Authorization: 'Bearer synthetic-service-token' }, redirect: 'error', signal: abort }])
    const [url, options] = s.fetcher.mock.calls[1]
    expect(url).toBe('https://cloudresourcemanager.googleapis.com/v1/projects/demo-only:testIamPermissions')
    expect(options).toMatchObject({ method: 'POST', redirect: 'error', signal: abort })
    expect(JSON.parse(String(options?.body))).toEqual({ permissions: imageDiagnosticPermissions })
    for (const secret of [email, 'demo-only', 'private-account-id', 'synthetic-service-token']) expect(JSON.stringify(result)).not.toContain(secret)
    expect(Object.values(result.iam.permissions!)).toEqual(imageDiagnosticPermissions.map(() => true))
  })
  it.each(['', '../other-project', 'https://evil.invalid', 'demo_only', 'DEMO-only'])('rejects invalid expected project before any call: %s', async project => {
    const s = fixture()
    await expect(inspectImageAiAdmin(s.app, declared, project, signal(), s.fetcher)).rejects.toThrow('diagnostic-unavailable')
    expect(s.access).not.toHaveBeenCalled(); expect(s.fetcher).not.toHaveBeenCalled()
  })
  it.each([{ projectId: 'other-project' }, { clientEmail: 'other@demo-only.iam.gserviceaccount.com' },
    { projectId: undefined }, { clientEmail: undefined }, { clientEmail: 'human@example.invalid' },
  ])('never substitutes the environment declaration for a reused app credential: %j', async overrides => {
    const s = fixture(overrides), result = await inspectImageAiAdmin(s.app, declared, 'demo-only', signal(), s.fetcher)
    expect(result.googlePrincipal.status).toBe('unverified'); expect(result.iam.status).toBe('not-attempted')
    expect(s.access).not.toHaveBeenCalled(); expect(s.fetcher).not.toHaveBeenCalled()
  })
  it.each(['other-project', undefined])('requires actual Firestore client target to agree: %s', async project => {
    sdk.project = project; const s = fixture()
    const result = await inspectImageAiAdmin(s.app, declared, 'demo-only', signal(), s.fetcher)
    expect(result.initialized.matchesExpectedProject).toBe(false); expect(s.access).not.toHaveBeenCalled()
  })
  it('does not infer a missing SDK project from the declaration', async () => {
    sdk.fail = true; const s = fixture()
    const result = await inspectImageAiAdmin(s.app, declared, 'demo-only', signal(), s.fetcher)
    expect(result.initialized.firestoreProjectFingerprint).toBeNull(); expect(s.access).not.toHaveBeenCalled()
  })
  it.each([{ email, verified_email: false }, { email }, { email: 'human@example.invalid', verified_email: true },
    { email: 'other@demo-only.iam.gserviceaccount.com', verified_email: true }, {},
  ])('requires Google-authenticated principal to match initialized certificate: %j', async identity => {
    const s = fixture(); s.fetcher.mockReset().mockResolvedValueOnce(Response.json(identity))
    const result = await inspectImageAiAdmin(s.app, declared, 'demo-only', signal(), s.fetcher)
    expect(result.googlePrincipal.status).toBe('unverified'); expect(result.iam.status).toBe('not-attempted')
    expect(s.fetcher).toHaveBeenCalledOnce(); expect(JSON.stringify(result)).not.toContain('human@example.invalid')
  })
  it('keeps credential validity separate from missing IAM permissions', async () => {
    const s = fixture(); s.fetcher.mockReset().mockResolvedValueOnce(Response.json({ email, verified_email: true })).mockResolvedValueOnce(Response.json({ permissions: ['datastore.entities.get'] }))
    const result = await inspectImageAiAdmin(s.app, declared, 'demo-only', signal(), s.fetcher)
    expect(result.googlePrincipal.status).toBe('verified'); expect(result.iam.status).toBe('checked')
    expect(result.iam.permissions?.['datastore.entities.get']).toBe(true)
    expect(result.iam.permissions?.['datastore.entities.create']).toBe(false)
    expect(result.iam.businessOperationsExercised).toBe(false)
  })
  it.each([{}, { permissions: null }, { permissions: 'private-upstream-value' },
    { permissions: ['unknown.permission', email] },
  ])('never forwards arbitrary IAM payloads: %j', async payload => {
    const s = fixture(); s.fetcher.mockReset().mockResolvedValueOnce(Response.json({ email, verified_email: true })).mockResolvedValueOnce(Response.json(payload))
    const result = await inspectImageAiAdmin(s.app, declared, 'demo-only', signal(), s.fetcher)
    expect(result.googlePrincipal.status).toBe('verified')
    if (Object.keys(payload).length === 0) expect(result.iam.status).toBe('checked')
    else expect(result.iam.status).toBe('unavailable')
    expect(JSON.stringify(result)).not.toContain('private-upstream-value'); expect(JSON.stringify(result)).not.toContain(email)
  })
  it.each([401, 403, 500, 502])('reports UserInfo HTTP %s as unverified without leaking response text', async status => {
    const s = fixture(); s.fetcher.mockReset().mockResolvedValueOnce(new Response('private token or credential', { status }))
    const result = await inspectImageAiAdmin(s.app, declared, 'demo-only', signal(), s.fetcher)
    expect(result.googlePrincipal.status).toBe('unverified'); expect(s.fetcher).toHaveBeenCalledOnce()
    expect(JSON.stringify(result)).not.toContain('private token')
  })
  it('does not treat IAM transport failure as identity failure or permission success', async () => {
    const s = fixture(); s.fetcher.mockReset().mockResolvedValueOnce(Response.json({ email, verified_email: true })).mockRejectedValueOnce(Error('private request headers'))
    const result = await inspectImageAiAdmin(s.app, declared, 'demo-only', signal(), s.fetcher)
    expect(result.googlePrincipal.status).toBe('verified'); expect(result.iam).toMatchObject({ status: 'unavailable', permissions: null })
    expect(JSON.stringify(result)).not.toContain('private request headers')
  })
  it.each(['not-json', JSON.stringify({ email, verified_email: true, excess: 'x'.repeat(16384) }), '[]'])('bounds/validates upstream metadata', async body => {
    const s = fixture(); s.fetcher.mockReset().mockResolvedValueOnce(new Response(body))
    const result = await inspectImageAiAdmin(s.app, declared, 'demo-only', signal(), s.fetcher)
    expect(result.googlePrincipal.status).toBe('unverified'); expect(s.fetcher).toHaveBeenCalledOnce()
  })
  it('never continues HTTP calls after a late SDK token completes following timeout', async () => {
    const s = fixture(), controller = new AbortController()
    let complete!: (value: { access_token: string }) => void
    s.access.mockImplementation(() => new Promise(resolve => { complete = resolve }))
    const pending = inspectImageAiAdmin(s.app, declared, 'demo-only', controller.signal, s.fetcher)
    controller.abort(); complete({ access_token: 'late-private-token' })
    expect((await pending).googlePrincipal.status).toBe('unverified'); expect(s.fetcher).not.toHaveBeenCalled()
  })
  it('never prints thrown OAuth credentials or attempts automatic retry', async () => {
    const s = fixture(), warn = vi.spyOn(console, 'warn'), error = vi.spyOn(console, 'error')
    s.access.mockRejectedValue(Error('private signing material'))
    const result = await inspectImageAiAdmin(s.app, declared, 'demo-only', signal(), s.fetcher)
    expect(s.access).toHaveBeenCalledOnce(); expect(s.fetcher).not.toHaveBeenCalled()
    expect(warn).not.toHaveBeenCalled(); expect(error).not.toHaveBeenCalled()
    expect(JSON.stringify(result)).not.toContain('private signing material')
  })
})

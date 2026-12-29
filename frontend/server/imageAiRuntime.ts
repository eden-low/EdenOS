import type { ValidationAction } from '../shared/validationWindow'
import { cert, getApps, initializeApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { getFirestore } from 'firebase-admin/firestore'
import { imageAiBuildScope } from './imageAiBuildContext'
import { validationAccess, checkImageAccess, createImageAiBudget, ImageAiError } from './imageAiBudget'
import { createFirestoreImageAiStore } from './firestoreImageAiStore'
import { inspectImageAiAdmin } from './imageAiAdminDiagnostics'

export interface ImageIdentity { uid: string; google: boolean }
export function isGoogleImageIdentity(decoded: { uid?: unknown; firebase?: { sign_in_provider?: unknown; identities?: Record<string, unknown> } }): boolean {
  return typeof decoded.uid === 'string' && decoded.uid.length > 0 &&
    decoded.firebase?.sign_in_provider === 'google.com' &&
    Array.isArray(decoded.firebase.identities?.['google.com']) && decoded.firebase.identities['google.com'].length > 0
}
export function createImageAiRuntime(env: NodeJS.ProcessEnv = process.env) {
  let account: { project_id: string; client_email: string; private_key: string } | null = null
  try {
    const data: unknown = JSON.parse(env.EDENOS_GOOGLE_SERVICE_ACCOUNT_JSON ?? '')
    if (data && typeof data === 'object' && ['project_id', 'client_email', 'private_key'].every((key) =>
      key in data && typeof (data as Record<string, unknown>)[key] === 'string' && String((data as Record<string, unknown>)[key]).trim())) {
      account = data as NonNullable<typeof account>
    }
  } catch { /* Missing configuration fails closed without logging credential content. */ }
  const scope = imageAiBuildScope
  const configured = () => account !== null && env.IMAGE_AI_ENABLED === 'true' && scope !== null && env.IMAGE_AI_SCOPE === scope
  function app() {
    if (!account) throw new ImageAiError('budget-unavailable')
    return getApps().find((item) => item.name === 'edenos-image-ai') ?? initializeApp({ credential: cert({
      projectId: account.project_id, clientEmail: account.client_email, privateKey: account.private_key,
    }) }, 'edenos-image-ai')
  }
  return {
    configured,
    async verifyToken(token: string): Promise<ImageIdentity | null> {
      if (!account) return null
      const decoded = await getAuth(app()).verifyIdToken(token, true)
      return { uid: decoded.uid, google: isGoogleImageIdentity(decoded) }
    },
    async checkAccess(uid: string) {
      if (!configured() || !scope) throw new ImageAiError('ai-disabled')
      await checkImageAccess(createFirestoreImageAiStore(getFirestore(app())), scope, uid)
    },
    async validation(uid: string, grant: number, action: ValidationAction, proof?: string) {
      if (!configured() || scope !== 'staging') throw new ImageAiError('ai-disabled')
      return validationAccess(createFirestoreImageAiStore(getFirestore(app())), scope, uid, grant, action, proof)
    },
    getBudget() {
      if (!configured() || !scope) throw new ImageAiError('ai-disabled')
      return { scope, budget: createImageAiBudget(createFirestoreImageAiStore(getFirestore(app()))) }
    },
    async inspectAdmin(expectedProject: string, signal: AbortSignal) {
      if (!account) throw new Error('diagnostic-unavailable')
      return inspectImageAiAdmin(app(), account, expectedProject, signal)
    },
  }
}

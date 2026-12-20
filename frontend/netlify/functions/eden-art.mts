import { getStore } from '@netlify/blobs'
import { getApps, initializeApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { serveArtwork } from '../../server/artworkHandler'
import { artworkStore } from '../../shared/stagingArtwork'

export default async (request: Request) => serveArtwork(request, {
  async verify(token) {
    const projectId = process.env.VITE_FIREBASE_PROJECT_ID?.trim()
    if (!projectId || process.env.FIREBASE_AUTH_EMULATOR_HOST) return ''
    const app = getApps().find((a) => a.name === 'edenos-art') ??
      initializeApp({ projectId }, 'edenos-art')
    return (await getAuth(app).verifyIdToken(token)).uid
  },
  read: (key) => getStore(artworkStore).get(key, { type: 'arrayBuffer' }),
})

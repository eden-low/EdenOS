import type { Firestore } from 'firebase-admin/firestore'
import { ImageAiError, type GuardStore } from './imageAiBudget'

export function createFirestoreImageAiStore(db: Firestore): GuardStore {
  return {
    transact: (work, options) => db.runTransaction((transaction) => work({
      async get(path) {
        const snapshot = await transaction.get(db.doc(path))
        return { data: snapshot.data(), time: snapshot.readTime.toMillis() }
      },
      async getAll(paths) {
        const snapshots = await transaction.getAll(...paths.map(path => db.doc(path)))
        return snapshots.map(snapshot => ({ data: snapshot.data(), time: snapshot.readTime.toMillis() }))
      },
      set: (path, data) => { transaction.set(db.doc(path), data) },
    }), options?.readOnly ? { readOnly: true } : { maxAttempts: 3 }).catch((error: unknown) => {
      if (error instanceof ImageAiError) throw error
      throw new ImageAiError('budget-unavailable')
    }),
  }
}

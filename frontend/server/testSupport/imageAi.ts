import { applicationLeaseMs, leaseCooldownMs, type GuardData, type GuardStore, type GuardTransaction, type ImagePolicy } from '../imageAiBudget'
import type { ImageExecution } from '../imageAiExecution'

export const testImagePolicy = (): ImagePolicy => ({ version: 3, enabled: true,
  applicationLease: { durationMs: applicationLeaseMs, cooldownMs: leaseCooldownMs },
  scopes: { production: { enabled: true, allowedUids: ['alice', 'bob', 'charlie'] },
    staging: { enabled: true, allowedUids: ['alice', 'bob', 'charlie'] } },
  limits: { uidDaily: 20, globalDaily: 100, globalMonthly: 1000, stagingDaily: 10,
    stagingUidDaily: 4, uidConcurrent: 1, globalConcurrent: 2, stagingConcurrent: 1 },
})
export class MemoryGuardStore implements GuardStore {
  docs = new Map<string, GuardData>()
  now = Date.now()
  reads = 0; writes = 0
  private queue = Promise.resolve()
  transact<T>(work: (tx: GuardTransaction) => Promise<T>): Promise<T> {
    const result = this.queue.then(async () => {
      const pending = new Map<string, GuardData>()
      const get = async (path: string) => {
        this.reads++
        return { data: structuredClone(this.docs.get(path)), time: this.now }
      }
      const value = await work({
        get,
        getAll: (paths) => Promise.all(paths.map(get)),
        set: (path, data) => { pending.set(path, structuredClone(data)) },
      })
      pending.forEach((data, path) => { this.docs.set(path, data); this.writes++ })
      return value
    })
    this.queue = result.then(() => undefined, () => undefined)
    return result
  }
}
export const unitImageExecution: ImageExecution = {
  attempt: (_model, call, timeoutMs = 15000) => call({ signal: new AbortController().signal, timeoutMs,
    fetch: async () => { throw Error('Isolated extraction tests forbid provider transport') } }),
}

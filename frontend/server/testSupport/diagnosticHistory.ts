import { randomUUID } from 'node:crypto'
import { budgetWindow, digest, guardPath, singleReceiptModel, validationRequest, type GuardData } from '../imageAiBudget'

// Synthetic frozen predecessor. Only used with a memory store or demo emulator.
export function historicalDocs(uid: string, now: number): Map<string, GuardData> {
  const docs = new Map<string, GuardData>()
  const uidHash = digest(uid), base = now - 86400000
  const { day, month } = budgetWindow(base)
  const images = [0, 1, 2].map(i => digest('historical-image-' + i))
  const keys = images.map(image => digest('key-' + image))
  docs.set(guardPath('receipt_validation_446'), {
    openedAt: base - 60000, uidHash, halted: true, images, keys, used: 3, approved: 0, proofHash: digest('pending'),
    failures: [0, 1].map(index => ({ index, reason: 'quality-miss', proofHash: digest('old-' + index),
      ref: digest('ref-' + index), at: base - 15000 + index * 10000 })),
  })
  for (const [i, bodyHash] of images.entries()) {
    const requestId = validationRequest(i), lastAttemptAt = base - (2 - i) * 10000
    docs.set(guardPath('req_' + requestId), {
      requestId, uidHash, day, month, bodyHash, lastAttemptAt, owner: randomUUID(), correlation: randomUUID(),
      scope: 'staging', operation: 'receipt-ocr', started: 1, reserved: 0, inFlight: false,
      lastModel: singleReceiptModel, state: 'done', terminalOutcome: 'ended', finishedAt: lastAttemptAt + 3000,
      leaseUntil: lastAttemptAt + 90000, deadline: lastAttemptAt + 18000,
    })
  }
  for (const key of ['day_' + day, 'month_' + month, 'uid_' + uidHash + '_' + day]) {
    docs.set(guardPath(key), { spent: 3, stagingSpent: 3, reserved: 0, stagingReserved: 0, retainUntilMs: now + 86400000 })
  }
  return docs
}

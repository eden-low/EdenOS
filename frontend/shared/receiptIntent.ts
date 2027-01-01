// Version the daily wire contract so stale clients and diagnostic builds fail closed.
export const reviewHeader = 'x-edenos-receipt-review'
export const reviewIntent = 'confirm-once-v1'

export function dailyReceiptIntent(headers: Iterable<string>, value: string | null | undefined) {
  const keys = Array.from(headers, name => name.toLowerCase()).filter(name => name.startsWith('x-edenos-'))
  return keys.length === 1 && keys[0] === reviewHeader && value === reviewIntent
}

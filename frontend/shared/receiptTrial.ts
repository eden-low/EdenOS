// Only the original synthetic test file, before any crop, conversion or recompression.
export function matchesTrialReceipt(type: string, size: number, sha256: string | null) {
  return type === 'image/png' && size === 38273 &&
    sha256 === '09e263c3180bb7939acdf610cab3c68edd65629232cd34dab0b587e05318ea2c'
}

export const receiptTrialHeader = 'x-edenos-receipt-trial'
export const receiptTrialName = 'phase441-a'
export function receiptTrialEnd(start: number | null) {
  const now = Date.now()
  return start && now >= start && now < start + 86_400_000 ? start + 86_400_000 : null
}

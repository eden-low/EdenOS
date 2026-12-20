import type { OcrLine } from './geometry'

const date = /\b(?:20\d{2}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]20\d{2})\b/u
const total = /^(?:TOTAL(?: (?:PAID|AMOUNT|SALES))?|GRAND TOTAL|AMOUNT PAID|PAID AMOUNT|JUMLAH(?: BAYARAN| DIBAYAR)?)(?=$|[\s:：])/iu

export function paymentBand(lines: OcrLine[]) {
  const firstTotal = lines.findIndex(line => total.test(line.text))
  const dateIndex = lines.findIndex(line => date.test(line.text))
  if (dateIndex < 0 || firstTotal <= dateIndex || firstTotal - dateIndex > 2) return
  const anchor = lines[dateIndex].regions[0]
  const ending = lines[firstTotal].regions[0]
  const between = lines.slice(dateIndex + 1, firstTotal)
  if (!anchor || !ending || ending.y - anchor.y > .39 || Math.abs(anchor.x - ending.x) > .12) return
  const line = between[0]?.regions[0]
  if (between.length && (!line || line.y <= anchor.y || line.y >= ending.y || Math.abs(line.x - ending.x) > .16)) return
  return { anchor, ending, between, hasClock: /\b\d{1,2}:\d{2}\b/u.test(lines[dateIndex].text) }
}

async function faintTextInBand(image: Blob, band: NonNullable<ReturnType<typeof paymentBand>>, signal: AbortSignal) {
  signal.throwIfAborted()
  const bitmap = await createImageBitmap(image)
  const canvas = document.createElement('canvas')
  try {
    signal.throwIfAborted()
    // Inspect only the gap between the printed date and total. Require a light,
    // sparsely marked background and several separated strokes on adjacent rows.
    const left = Math.max(0, band.anchor.x - .04)
    const top = band.anchor.y + band.anchor.h + .009
    const bottom = band.ending.y - .009
    const width = Math.min(.82 - left, 1 - left)
    if (width < .25 || bottom - top < .035) return false
    canvas.width = Math.max(1, Math.min(480, Math.round(bitmap.width * width)))
    canvas.height = Math.max(1, Math.min(160, Math.round(bitmap.height * (bottom - top))))
    const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true })
    if (!ctx) return false
    ctx.drawImage(bitmap, left * bitmap.width, top * bitmap.height, width * bitmap.width, (bottom - top) * bitmap.height,
      0, 0, canvas.width, canvas.height)
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
    let light = 0
    let rows = 0
    let cluster = 0
    for (let y = 0; y < canvas.height; y++) {
      let dark = 0, marks = 0, runs = 0, wasMark = false
      for (let x = 0; x < canvas.width; x++) {
        const pos = (y * canvas.width + x) * 4
        const luma = (data[pos] * 3 + data[pos + 1] * 6 + data[pos + 2]) / 10
        const mark = luma >= 142 && luma <= 222
        if (luma >= 240) light++
        if (luma < 142) dark++
        if (mark) marks++
        if (mark && !wasMark) runs++
        wasMark = mark
      }
      const textRow = dark < canvas.width * .018 && marks >= canvas.width * .024 && marks < canvas.width * .38 && runs >= 4
      rows = textRow ? rows + 1 : 0
      cluster = Math.max(cluster, rows)
    }
    return light / (canvas.width * canvas.height) > .82 && cluster >= 3
  } finally {
    bitmap.close()
    canvas.width = canvas.height = 0
  }
}

export async function ambiguousPaymentInk(image: Blob, lines: OcrLine[], signal: AbortSignal) {
  const band = paymentBand(lines)
  if (!band) return false
  if (band.between.length) {
    const marker = band.between[0].text.trim()
    // The reader may turn a short non-Latin status into an isolated abbreviation.
    // A clock's AM/PM suffix and ordinary multiword descriptions are not such flags.
    return /^(?:[A-Z]{1,2}|[\p{Script=Han}]{1,2})$/u.test(marker) &&
      !(band.hasClock && /^(?:AM|PM)$/u.test(marker))
  }
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return false
  return faintTextInBand(image, band, signal)
}

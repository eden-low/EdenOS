import { prepareReceiptImage, RECEIPT_UPLOAD_MAX_BYTES, RECEIPT_INPUT_MAX_BYTES, ReceiptImageInputError, validateReceiptImage } from '../services/receiptImage'

export interface Crop {
  left: number
  right: number
  top: number
  bottom: number
}
export const uncropped: Crop = { left: 0, right: 0, top: 0, bottom: 0 }

// Produced canvases already know their orientation-correct dimensions. Keep
// only two numbers under the exact immutable Blob, never the bitmap itself.
const encodedSizes = new WeakMap<Blob, { width: number; height: number }>()

export async function photoSize(blob: Blob) {
  const known = encodedSizes.get(blob)
  if (known) return known
  const decoded = await createImageBitmap(blob)
  try { return { width: decoded.width, height: decoded.height } }
  finally { decoded.close() }
}

export function canvasBlob(canvas: HTMLCanvasElement, quality = .89): Promise<Blob> {
  const { width, height } = canvas
  return new Promise((resolve, reject) => canvas.toBlob(blob => {
    if (!blob) return reject(new ReceiptImageInputError('invalid'))
    encodedSizes.set(blob, { width, height })
    resolve(blob)
  }, 'image/jpeg', quality))
}

const stillHeifBrands = new Set(['heic', 'heix', 'mif1'])
export class HeifDecodeError extends Error {}

export const receiptImageErrors = {
  unsupported: 'Choose a JPEG, PNG, or WebP receipt image, or a still HEIC/HEIF photo if your browser supports it.',
  'too-large': 'This image is too large to read. Choose a smaller photo or enter the expense manually.',
  invalid: 'This image could not be read. Try another photo or enter the expense manually.',
} as const

export function receiptImageError(cause: unknown) {
  if (cause instanceof HeifDecodeError) return 'This browser could not open the HEIC/HEIF photo. Choose a JPEG copy or take a new photo.'
  return receiptImageErrors[cause instanceof ReceiptImageInputError ? cause.reason : 'invalid']
}

async function decodeStillHeif(source: Blob, signal?: AbortSignal) {
  const bytes = await source.slice(0, 64).arrayBuffer()
  const header = new DataView(bytes)
  const boxLength = bytes.byteLength >= 16 ? header.getUint32(0) : 0
  const stamp = (offset: number) => String.fromCharCode(...new Uint8Array(bytes, offset, 4))
  if (boxLength < 16 || boxLength > bytes.byteLength || stamp(4) !== 'ftyp' || !stillHeifBrands.has(stamp(8))) {
    throw new ReceiptImageInputError('invalid')
  }
  const image = new Image()
  const url = URL.createObjectURL(source)
  const canvas = document.createElement('canvas')
  const cancel = () => image.removeAttribute('src')
  signal?.addEventListener('abort', cancel, { once: true })
  try {
    signal?.throwIfAborted()
    image.src = url
    await image.decode()
    signal?.throwIfAborted()
    if (!image.naturalWidth || !image.naturalHeight) throw new Error('Image dimensions missing')
    const scale = Math.min(1, 1800 / Math.max(image.naturalWidth, image.naturalHeight))
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
    const context = canvas.getContext('2d', { alpha: false })
    if (!context) throw new Error('Image decoder unavailable')
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    return await canvasBlob(canvas)
  } catch {
    signal?.throwIfAborted()
    throw new HeifDecodeError()
  } finally {
    signal?.removeEventListener('abort', cancel)
    image.removeAttribute('src')
    URL.revokeObjectURL(url)
    canvas.width = canvas.height = 0
  }
}

/** 仅在收据入口依靠设备原生解码静态 HEIF。识别、编辑和导出仍使用 JPEG。 */
export async function prepareCaptureImage(source: Blob, signal?: AbortSignal): Promise<Blob> {
  signal?.throwIfAborted()
  const filename = source instanceof File ? source.name : ''
  const heif = /^image\/hei[cf]$/i.test(source.type) ||
    (!source.type || source.type === 'application/octet-stream') && /\.hei[cf]$/i.test(filename)
  if (!heif) {
    const prepared = await prepareReceiptImage(source)
    signal?.throwIfAborted()
    // WebKit 连续换图时，文件选择器提供的 File 可能无法再次解码。
    // 仅复制通过校验且未压缩的小文件（最多 4 MiB）。相机和压缩结果直接复用。
    if (!(prepared instanceof File) || typeof prepared.arrayBuffer !== 'function') return prepared
    const bytes = await prepared.arrayBuffer()
    signal?.throwIfAborted()
    if (bytes.byteLength !== prepared.size) throw new ReceiptImageInputError('invalid')
    return new Blob([bytes], { type: prepared.type })
  }
  if (!source.size) throw new ReceiptImageInputError('invalid')
  if (source.size > RECEIPT_INPUT_MAX_BYTES) throw new ReceiptImageInputError('too-large')
  return prepareReceiptImage(await decodeStillHeif(source, signal))
}

// Safari versions without createImageBitmap still get one metadata-free canvas export.
async function openPhoto(source: Blob, signal?: AbortSignal) {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(source, { imageOrientation: 'from-image' })
    return { image: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() }
  }
  const image = new Image()
  const url = URL.createObjectURL(source)
  const close = () => {
    image.onload = image.onerror = null
    image.src = ''
    URL.revokeObjectURL(url)
  }
  let fail: (() => void) | undefined
  try {
    await new Promise<void>((resolve, reject) => {
      fail = () => reject(new ReceiptImageInputError('invalid'))
      image.onerror = fail
      image.onload = () => resolve()
      signal?.addEventListener('abort', fail, { once: true })
      signal?.throwIfAborted()
      image.src = url
    })
    return { image, width: image.naturalWidth, height: image.naturalHeight, close }
  } catch (cause) { close(); throw cause }
  finally { if (fail) signal?.removeEventListener('abort', fail) }
}

export async function editPhoto(source: Blob, rotate: number, crop: Crop, maxSide = 1800, quality = .89, signal?: AbortSignal) {
  validateReceiptImage(source)
  if (Object.values(crop).some(value => !Number.isFinite(value) || value < 0 || value > .35) || rotate % 90 !== 0) {
    throw new ReceiptImageInputError('invalid')
  }
  const image = await openPhoto(source, signal)
  const canvas = document.createElement('canvas')
  try {
    signal?.throwIfAborted()
    if (!image.width || !image.height) throw new ReceiptImageInputError('invalid')
    const x = Math.round(image.width * crop.left), y = Math.round(image.height * crop.top)
    const w = Math.max(1, image.width - x - Math.round(image.width * crop.right))
    const h = Math.max(1, image.height - y - Math.round(image.height * crop.bottom))
    const quarter = Math.abs(rotate / 90) % 2 === 1
    const factor = Math.min(1, maxSide / Math.max(w, h))
    canvas.width = Math.max(1, Math.round((quarter ? h : w) * factor))
    canvas.height = Math.max(1, Math.round((quarter ? w : h) * factor))
    const ctx = canvas.getContext('2d', { alpha: false })
    if (!ctx) throw new ReceiptImageInputError('invalid')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.translate(canvas.width / 2, canvas.height / 2)
    ctx.rotate(rotate * Math.PI / 180)
    ctx.drawImage(image.image, x, y, w, h, -w * factor / 2, -h * factor / 2, w * factor, h * factor)
    for (const q of [quality, .75, .6]) {
      const result = await canvasBlob(canvas, q)
      if (result.size <= RECEIPT_UPLOAD_MAX_BYTES) return result
    }
    throw new ReceiptImageInputError('too-large')
  } finally {
    image.close()
    canvas.width = canvas.height = 0
  }
}

export function stopCamera(stream?: MediaStream | null) {
  for (const track of stream?.getTracks() ?? []) track.stop()
}

// 日常只展示和发送同一张重新编码的照片。去掉文件名和 EXIF，上传时不再二次解码。
export async function prepareReviewPhoto(source: Blob, signal: AbortSignal): Promise<Blob> {
  signal.throwIfAborted()
  if (!source.size || source.size > RECEIPT_INPUT_MAX_BYTES) throw new ReceiptImageInputError(source.size ? 'too-large' : 'invalid')
  if (encodedSizes.has(source) && source.type === 'image/jpeg' && source.size <= RECEIPT_UPLOAD_MAX_BYTES) return source
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(source.type)) return prepareCaptureImage(source, signal)
  const image = await editPhoto(source, 0, uncropped, 2200, .89, signal)
  signal.throwIfAborted()
  return image
}

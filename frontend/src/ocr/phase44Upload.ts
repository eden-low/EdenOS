import { RECEIPT_UPLOAD_MAX_BYTES, ReceiptImageInputError, validateReceiptImage } from '../services/receiptImage'
import { canvasBlob } from './photo'

// 实验 D。只接收现有流程已经准备好的图片，不替换本机识别、编辑或预览使用的原 Blob。
const derivatives = new WeakMap<Blob, Promise<Blob>>()

async function shrinkPhoto(source: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(source, { imageOrientation: 'from-image' })
  try {
    const short = Math.min(bitmap.width, bitmap.height)
    const long = Math.max(bitmap.width, bitmap.height)
    // 保留长票和紧凑文字。若短边不足 960 或长边压缩不足 10%，不再编码。
    const scale = Math.max(1600 / long, 960 / short)
    if (long > short * 2.5 || scale > .9) return source
    const canvas = document.createElement('canvas')
    try {
      canvas.width = Math.round(bitmap.width * scale)
      canvas.height = Math.round(bitmap.height * scale)
      const context = canvas.getContext('2d', { alpha: false })
      if (!context) return source
      context.imageSmoothingQuality = 'high'
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      const smaller = await canvasBlob(canvas, .82)
      return smaller.type === 'image/jpeg' && smaller.size > 0 && smaller.size <= source.size * .85 ? smaller : source
    } finally {
      canvas.width = canvas.height = 0
    }
  } finally {
    bitmap.close()
  }
}

/** Offline candidate. Never fetches or stores an image. Caller retains the original selection. */
export async function preparePhase44Upload(prepared: Blob, signal?: AbortSignal): Promise<Blob> {
  signal?.throwIfAborted()
  validateReceiptImage(prepared)
  if (prepared.size > RECEIPT_UPLOAD_MAX_BYTES) throw new ReceiptImageInputError('too-large')
  if (prepared.type !== 'image/jpeg' || prepared.size < 384 * 1024) return prepared

  // requestImageAi 以 Blob 身份隔离幂等键。重复或并行准备同一选择必须复用结果，不能重编码一次就换键。
  let pending = derivatives.get(prepared)
  if (!pending) {
    pending = shrinkPhoto(prepared).catch(() => prepared)
    derivatives.set(prepared, pending)
  }
  const output = await pending
  signal?.throwIfAborted()
  return output
}

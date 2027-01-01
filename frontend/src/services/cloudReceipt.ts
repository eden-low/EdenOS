import { readDailyReceipt } from '../../shared/dailyReceipt'
import { firebaseInitialization } from '../lib/firebase'
import { isBackgrounded } from '../privacy/captureVisibility'
import { imageAiCodes, requestImageAi } from './imageAiTransport'
import { ReceiptOcrError } from './receiptOcrService'

// 令牌刷新之后再次核对正在使用的账号、可见性及本次操作。资格由同一 POST 的服务器事务判定。
export async function recognizeConfirmedReceipt(image: Blob, uid: string, signal: AbortSignal) {
  const firebase = firebaseInitialization
  if (firebase.status !== 'ready') throw new ReceiptOcrError('auth')
  const auth = firebase.services.auth
  const user = auth.currentUser
  if (!user || user.uid !== uid || user.isAnonymous) throw new ReceiptOcrError('auth')
  const started = performance.now()
  const deadline = Date.now() + 26_000
  const request = new AbortController()
  const stop = () => request.abort()
  const check = () => {
    signal.throwIfAborted()
    if (request.signal.aborted || Date.now() >= deadline || performance.now() - started >= 26_000) {
      throw new ReceiptOcrError('ai-timeout')
    }
    if (auth.currentUser !== user || user.uid !== uid || user.isAnonymous) throw new ReceiptOcrError('auth')
  }
  const timer = window.setTimeout(stop, 26_000)
  signal.addEventListener('abort', stop, { once: true })
  try {
    check()
    const response = await requestImageAi('receipt-ocr', image, {
      uid, getIdToken: () => user.getIdToken(),
      beforeDispatch() {
        check()
        if (isBackgrounded()) throw new ReceiptOcrError('auth')
      },
    }, request.signal, 'confirmed-receipt')
    check()
    if (!response.ok) {
      const value = response.value as { code?: unknown } | null
      const code = imageAiCodes.find(code => code === value?.code)
      throw new ReceiptOcrError(code ?? (response.status === 403 ? 'ai-forbidden' : 'provider'), response)
    }
    const result = readDailyReceipt(response.value)
    if (!result) throw new ReceiptOcrError('provider')
    return result
  } catch (error) {
    if (request.signal.aborted && !signal.aborted) throw new ReceiptOcrError('ai-timeout')
    throw error
  } finally {
    window.clearTimeout(timer)
    signal.removeEventListener('abort', stop)
  }
}

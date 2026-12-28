// 只在当前账号的收据表单内比较已准备图片，摘要不写日志、缓存、存储或网络。
export async function receiptSelectionKey(blob: Blob) {
  if (!globalThis.crypto?.subtle || typeof blob.arrayBuffer !== 'function') return null
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

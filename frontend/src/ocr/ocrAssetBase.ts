declare const __EDEN_OCR_ASSET_BASE__: string | null

export function ocrAssetBase() {
  if (typeof __EDEN_OCR_ASSET_BASE__ !== 'string') throw new Error('OCR resources are not installed for this version')
  return __EDEN_OCR_ASSET_BASE__
}

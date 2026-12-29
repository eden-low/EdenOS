import { useRef } from 'react'
import { useCaptureExit } from '../../privacy/useCapturePrivacy'

// Both receipt routes keep this node outside the visual privacy mask. Native
// pickers may blur or hide the page before delivering change to this exact node.
// A PIN lock unmounts it, and a non-cached page exit invalidates late events.
export function ReceiptFileInput({ onFile, disabled, onOpen }: {
  onFile: (file: File) => void
  disabled?: boolean
  onOpen?: () => void
}) {
  const retired = useRef(false)
  useCaptureExit(() => { retired.current = true })
  return <input
    id="receipt-file"
    type="file"
    accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif,image/*"
    className="sr-only"
    disabled={disabled}
    onClick={onOpen}
    onChange={event => {
      const input = event.currentTarget
      const file = input.files?.[0]
      input.value = ''
      if (file && input.isConnected && !retired.current && !disabled) onFile(file)
    }}
  />
}

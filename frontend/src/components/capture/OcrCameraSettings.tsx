import { useState } from 'react'
import { useImagePreference } from '../../ocr/useOcrMode'

export function OcrCameraSettings() {
  const { enabled, setEnabled } = useImagePreference()
  const [error, setError] = useState(false)
  return <div className="mt-4 grid gap-4 text-sm leading-relaxed text-[var(--text-secondary)]">
    <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-[var(--border-subtle)] p-4">
      <input type="checkbox" className="mt-0.5 size-5 shrink-0" checked={enabled}
        onChange={event => setError(!setEnabled(event.target.checked))} />
      <span><strong className="block text-[var(--text-primary)]">Allow cloud image recognition</strong>
        Ask before each upload. Turn off for manual entry and text only on this device.</span>
    </label>
    {error && <p role="alert">This browser could not save your preference. Check site storage.</p>}
    <div><h3 className="font-semibold text-[var(--text-primary)]">Camera &amp; photos</h3>
      Take a photo, paste or choose an image. Preview, rotate or crop it before you send it.
      Camera access is requested only when you take a photo.</div>
    <div><h3 className="font-semibold text-[var(--text-primary)]">Before sharing with Gemini</h3>
      Receipt recognition now requires an internet connection and your confirmation.
      Cover names, addresses, IDs, card and account details first. Google may retain or review submitted content.
      Do not send personal or confidential information. You can always enter details manually.</div>
  </div>
}

import { useCapturePrivacy } from '../../privacy/useCapturePrivacy'
import { Button } from '../ui/button'

// Keep form state in memory while its controls are removed from the DOM.
export function FinancialShield() {
  const privacy = useCapturePrivacy()
  if (!privacy.concealed) return null
  return <div role="status" className="my-5 space-y-3">
    <p>Financial details hidden.</p>
    {privacy.locked && <Button type="button" onClick={privacy.requestUnlock}>Unlock financial values</Button>}
  </div>
}

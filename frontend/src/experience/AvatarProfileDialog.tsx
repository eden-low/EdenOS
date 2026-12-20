import { useState } from 'react'
import { UserRound } from 'lucide-react'
import { AvatarSprite } from '../components/avatar/AvatarSprite'
import { Button } from '../components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '../components/ui/dialog'

const imageType = /^image\/(png|jpeg|webp)$/
const thumbnailType = /^data:image\/webp;base64,|^data:image\/png;base64,/

function loadAvatar(key: string) {
  try {
    const value = localStorage.getItem(key)
    if (value && value.length <= 350_000 && thumbnailType.test(value)) return value
  } catch { /* storage can be unavailable */ }
  return null
}

async function makeThumbnail(file: File): Promise<string> {
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    if (!image.naturalWidth || !image.naturalHeight || image.naturalWidth * image.naturalHeight > 32_000_000) {
      throw new Error('Image dimensions cannot be used.')
    }
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 192
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Image processing unavailable.')
    const side = Math.min(image.naturalWidth, image.naturalHeight)
    context.drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, 0, 0, 192, 192)
    return canvas.toDataURL('image/webp', 0.84)
  } finally {
    URL.revokeObjectURL(url)
  }
}

export function AvatarProfileDialog({ uid }: { uid: string }) {
  const key = `edenos.today.avatar.v1:${encodeURIComponent(uid)}`
  const [avatar, setAvatar] = useState(() => loadAvatar(key))
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState('')

  async function chooseImage(file?: File) {
    if (!file) return
    setMessage('')
    if (!imageType.test(file.type) || file.size > 5 * 1024 * 1024) {
      setMessage('Choose a JPG, PNG, or WebP up to 5 MB.')
      return
    }
    setPending(true)
    try {
      const thumbnail = await makeThumbnail(file)
      localStorage.setItem(key, thumbnail)
      setAvatar(thumbnail)
      setMessage('Photo saved on this device.')
    } catch {
      setMessage('Could not save this photo. Try a smaller image.')
    } finally { setPending(false) }
  }

  function restoreDefault() {
    try {
      localStorage.removeItem(key)
      setAvatar(null)
      setMessage('Default Eden restored.')
    } catch { setMessage('Could not update this device’s avatar.') }
  }

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button type="button" variant="secondary" aria-label="Avatar appearance" className="size-11 shrink-0 overflow-hidden p-0">
          {avatar ? <img src={avatar} alt="" className="size-full rounded-xl object-cover" /> : <UserRound aria-hidden="true" size={18} />}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogTitle className="pr-10 text-xl font-semibold">Your avatar</DialogTitle>
        <DialogDescription className="mt-2 text-sm text-[var(--text-secondary)]">This photo stays in this browser for this EdenOS account.</DialogDescription>
        <div className="my-5 flex items-center gap-4">
          <div className="grid size-24 shrink-0 place-items-center overflow-hidden rounded-2xl bg-[var(--accent-wash)]">
            {avatar ? <img src={avatar} alt="Your avatar" className="size-full object-cover" /> : <div className="h-20 w-12"><AvatarSprite still attentive={false} perched={false} /></div>}
          </div>
          <div>
            <p className="font-semibold">{avatar ? 'Your photo' : 'Default Eden'}</p>
            <p className="mt-1 text-xs text-[var(--text-muted)]">JPG, PNG, or WebP · up to 5 MB</p>
          </div>
        </div>
        <label className="form-label" htmlFor="today-avatar-upload">Upload a photo</label>
        <input id="today-avatar-upload" className="form-control mt-2 w-full text-sm" type="file" accept="image/jpeg,image/png,image/webp" disabled={pending} onChange={(event) => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          void chooseImage(file)
        }} />
        {avatar && <Button type="button" variant="secondary" disabled={pending} className="mt-3" onClick={restoreDefault}>Use default Eden</Button>}
        <p className="mt-2 text-sm text-[var(--text-secondary)]" role="status">{message}</p>
      </DialogContent>
    </Dialog>
  )
}

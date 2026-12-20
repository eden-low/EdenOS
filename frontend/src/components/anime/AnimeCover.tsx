import { Film } from 'lucide-react'
import { useState } from 'react'

type CoverProps = {
  src?: string | null
  alt?: string
  className: string
  eager?: boolean
}

export function AnimeCover({ src, alt = '', className, eager = false }: CoverProps) {
  const [failed, setFailed] = useState<string>()
  if (!src || failed === src) {
    return <span aria-hidden="true" className={className + ' anime-cover-fallback'}><Film size={24} strokeWidth={1.5} /></span>
  }
  return <img key={src} src={src} alt={alt} loading={eager ? 'eager' : 'lazy'} decoding="async"
    referrerPolicy="no-referrer" className={className} onError={() => setFailed(src)} />
}

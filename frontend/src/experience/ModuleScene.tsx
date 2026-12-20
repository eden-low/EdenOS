import { Image, ImageOff, Sparkles, Telescope } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Button } from '../components/ui/button'
import { useTodayMode } from './useTodayMode'
import { stagingVisuals } from './privateArtwork'
import { useArtworkUrl } from './useArtworkUrl'
import './moduleScene.css'

const scenes = {
  expenses: 'study.webp',
  exercise: 'pool.webp',
  records: 'records.webp',
  review: 'review.webp',
  cosmos: null,
  about: 'room.webp',
}

const configuredBase = import.meta.env.VITE_EDEN_MODULE_MEDIA_BASE?.trim() || stagingVisuals
const mediaBase = configuredBase?.startsWith('/') && !configuredBase.startsWith('//') && !configuredBase.includes('\\')
  ? configuredBase.replace(/\/+$/, '')
  : undefined

export function ModuleScene({ scene, children, actions }: {
  scene: keyof typeof scenes
  children: ReactNode
  actions?: ReactNode
}) {
  const { immersive, toggleMode } = useTodayMode('edenos.modules.experience.v1')
  const file = scenes[scene]
  const source = useArtworkUrl(immersive && file && mediaBase ? mediaBase + '/' + file : undefined)
  const [failedSource, setFailedSource] = useState<string>()
  const showImage = immersive && source && source !== failedSource
  const observatory = immersive && scene === 'cosmos'

  return <header className="module-scene" data-scene={scene} data-immersive={showImage || observatory || undefined}>
    <div className="module-scene-toolbar">
      <Button type="button" variant="secondary" className="module-scene-mode" title={immersive ? 'Simple view' : 'Show scene'} aria-pressed={immersive} aria-label="Immersive mode" onClick={toggleMode}>
        {immersive ? <ImageOff aria-hidden size={17} /> : <Image aria-hidden size={17} />}
        <span>{immersive ? 'Simple view' : 'Show scene'}</span>
      </Button>
    </div>
    <div className="module-scene-visual">
      {showImage && <img className="module-scene-image" src={source} alt="" decoding="async" onError={() => setFailedSource(source)} />}
      {observatory && <div className="module-observatory" aria-hidden="true">
        <span className="module-observatory-orbit" /><span className="module-observatory-planet" />
        <Telescope className="module-observatory-telescope" strokeWidth={1.2} />
        <Sparkles className="module-observatory-stars" size={28} strokeWidth={1.4} />
      </div>}
      <div className="module-scene-top">
        <div className="module-scene-copy">
          {children}
        </div>
      </div>
    </div>
    {actions && <div className="module-scene-actions">{actions}</div>}
  </header>
}

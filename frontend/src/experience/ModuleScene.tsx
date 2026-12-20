import { Sparkles, Telescope } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Button } from '../components/ui/button'
import { useTodayMode } from './useTodayMode'
import './moduleScene.css'

const scenes = {
  expenses: { name: 'Sunlit study', file: 'study.webp' },
  exercise: { name: 'Outdoor pool', file: 'pool.webp' },
  records: { name: 'Night library', file: 'records.webp' },
  review: { name: 'Riverside balcony', file: 'review.webp' },
  cosmos: { name: 'Observatory', file: null },
  about: { name: 'Eden’s Room', file: 'room.webp' },
}

const configuredBase = import.meta.env.VITE_EDEN_MODULE_MEDIA_BASE?.trim()
const mediaBase = configuredBase?.startsWith('/') && !configuredBase.startsWith('//') && !configuredBase.includes('\\')
  ? configuredBase.replace(/\/+$/, '')
  : undefined

export function ModuleScene({ scene, children, actions }: {
  scene: keyof typeof scenes
  children: ReactNode
  actions?: ReactNode
}) {
  const { immersive, toggleMode } = useTodayMode('edenos.modules.experience.v1')
  const { file, name } = scenes[scene]
  const source = file && mediaBase ? mediaBase + '/' + file : undefined
  const [failedSource, setFailedSource] = useState<string>()
  const showImage = immersive && source && source !== failedSource
  const observatory = immersive && scene === 'cosmos'

  return <header className="module-scene" data-scene={scene} data-immersive={immersive || undefined}>
    <div className="module-scene-toolbar">
      <Button type="button" variant="secondary" className="module-scene-mode" aria-pressed={immersive} aria-label="Immersive mode" onClick={toggleMode}>
        {immersive ? 'Immersive' : 'Compact'}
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
          {immersive && file && !showImage && <p className="module-scene-placeholder">{name} · {scene === 'about' ? '素材占位' : 'Scene placeholder'}</p>}
          {children}
        </div>
      </div>
    </div>
    {actions && <div className="module-scene-actions">{actions}</div>}
  </header>
}

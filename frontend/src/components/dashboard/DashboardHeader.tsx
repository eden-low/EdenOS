import { TodayAvatarDock } from './TodayAvatarDock'
import './todayCompanion.css'
import { Dumbbell, Image, Minus, Plus } from 'lucide-react'
import { Button } from '../ui/button'
import { CaptureSheet } from '../capture/CaptureSheet'
import { triggerPressFeedback } from '../ui/pressFeedback'

export function DashboardHeader({
  greeting,
  greetingName,
  displayDate,
  onOpenExercise,
  onToggleScene,
  hideIntroduction = false,
}: {
  greeting: string
  greetingName?: string
  displayDate: string
  onToggleScene?: () => void
  onOpenExercise?: () => void
  hideIntroduction?: boolean
}) {
  return (
    <header className="dashboard-hero">
      <div className="today-landing-introduction" hidden={hideIntroduction}>
        <p className="today-greeting-date">{displayDate} · Kuching</p>
        <h1 className="today-greeting-title">
          {greeting}{greetingName && <>, <span className="today-compact-name">{greetingName}</span></>}
        </h1>
        <div hidden><TodayAvatarDock /></div>
      </div>
      <div className="dashboard-actions">
        <CaptureSheet><Button {...triggerPressFeedback} className="dashboard-quick-capture press-feedback"><Plus aria-hidden size={18} />Capture</Button></CaptureSheet>
        {onOpenExercise && <Button type="button" variant="secondary" onClick={onOpenExercise}><Dumbbell aria-hidden size={17} />Exercise</Button>}
        {onToggleScene && <Button type="button" variant="ghost" className="today-view-toggle" aria-label="Immersive mode"
          title={hideIntroduction ? 'Switch to simple view' : 'Show river scene'} aria-pressed={hideIntroduction} onClick={onToggleScene}>
          {hideIntroduction ? <Minus aria-hidden size={16} /> : <Image aria-hidden size={16} />}
          <span>{hideIntroduction ? 'Simple view' : 'Show scene'}</span>
        </Button>}
      </div>
    </header>
  )
}

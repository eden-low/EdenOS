import { TodayAvatarDock } from './TodayAvatarDock'
import './todayCompanion.css'
import { CalendarDays, Dumbbell, Plus, Search } from 'lucide-react'
import { Button } from '../ui/button'
import { CaptureSheet } from '../capture/CaptureSheet'
import { triggerPressFeedback } from '../ui/pressFeedback'

export function DashboardHeader({
  greeting,
  greetingName,
  displayDate,
  onOpenCommand,
  onOpenExercise,
  hideIntroduction = false,
}: {
  greeting: string
  greetingName?: string
  displayDate: string
  onOpenCommand?: () => void
  onOpenExercise?: () => void
  hideIntroduction?: boolean
}) {
  return (
    <header className="dashboard-hero py-2 sm:py-3">
      <div className="today-header-layout flex flex-col justify-between gap-5 lg:flex-row lg:items-end">
        <div className="today-landing-introduction" hidden={hideIntroduction}>
          <div className="today-greeting-copy min-w-0">
            <p className="section-label">Today</p>
            <div className="today-greeting-date mt-2 inline-flex items-center gap-2 text-sm text-[var(--text-muted)]">
              <CalendarDays aria-hidden="true" size={14} strokeWidth={1.8} />
              {displayDate}
            </div>
            <h1 className="today-greeting-title mt-3 max-w-3xl text-[clamp(2rem,5vw,3.35rem)] font-semibold leading-[1.02] tracking-[-0.055em] text-[var(--text-primary)]">
              {greeting}{greetingName && <>, <span className="today-compact-name">{greetingName}</span></>}
            </h1>
            <p className="mt-2 text-sm text-[var(--text-secondary)] sm:text-base">Here is what matters today.</p>
          </div>
          <div hidden><TodayAvatarDock /></div>
        </div>

        <div className="dashboard-actions flex flex-col gap-1 sm:flex-row lg:min-w-[22rem]">
          {onOpenCommand && <Button type="button" variant="secondary" aria-label="Search or run a command" className="dashboard-search-action min-h-12 flex-1 px-4 text-[var(--text-secondary)]" onClick={onOpenCommand}><Search aria-hidden="true" size={17} />Search</Button>}
          <CaptureSheet><Button {...triggerPressFeedback} className="dashboard-quick-capture press-feedback"><Plus aria-hidden="true" size={18} strokeWidth={2.2} />Capture</Button></CaptureSheet>
          {onOpenExercise && <Button type="button" variant="secondary" onClick={onOpenExercise}><Dumbbell aria-hidden="true" size={17} />Exercise</Button>}
        </div>
      </div>
    </header>
  )
}

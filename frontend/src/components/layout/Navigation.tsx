import { CalendarDays, ClipboardCheck, Dumbbell, Layers3, Menu, ReceiptText, Sparkles, Tv, UserRound, Orbit } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { AccountDialog } from '../account/AccountDialog'
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '../ui/dialog'
import { usePrivacyLock } from '../../privacy/usePrivacyLock'
import { financeModuleCopy } from '../../lib/financeModuleCopy'
import './navigation.css'

export type AppPage = 'today' | 'expenses' | 'exercise' | 'records' | 'review' | 'anime' | 'cosmos' | 'about'

const navItems: Array<{ label: string; icon: typeof CalendarDays; page: AppPage }> = [
  { label: 'Today', icon: CalendarDays, page: 'today' },
  { label: 'Finance', icon: ReceiptText, page: 'expenses' },
  { label: 'Exercise', icon: Dumbbell, page: 'exercise' },
  { label: 'Records', icon: Layers3, page: 'records' },
  { label: 'Review', icon: ClipboardCheck, page: 'review' },
  { label: 'Anime', icon: Tv, page: 'anime' },
  { label: 'Cosmos', icon: Sparkles, page: 'cosmos' },
  { label: 'About Eden', icon: Orbit, page: 'about' },
]

function localizedNavItems() {
  const finance = financeModuleCopy()
  return navItems.map(item => item.page === 'expenses' ? { ...item, label: finance.label, lang: finance.lang } : { ...item, lang: undefined })
}

export function DesktopNavigation({ activePage, onNavigate }: { activePage: AppPage; onNavigate: (page: AppPage) => void }) {
  const [hovered, setHovered] = useState<HTMLButtonElement | null>(null)
  const [focused, setFocused] = useState<HTMLButtonElement | null>(null)
  const target = hovered ?? focused
  const tooltip = useRef<HTMLSpanElement>(null)
  const rail = useRef<HTMLElement>(null)

  useLayoutEffect(() => {
    const hint = tooltip.current
    const sidebar = rail.current
    if (!target || !hint || !sidebar) return
    const position = () => {
      const bounds = sidebar.getBoundingClientRect()
      const button = target.getBoundingClientRect()
      const center = (button.top + button.bottom) / 2
      hint.hidden = !target.isConnected || !button.height || center < bounds.top || center > bounds.bottom
      hint.style.left = `${bounds.right + 8}px`
      hint.style.top = `${Math.min(window.innerHeight - 18, Math.max(18, center))}px`
    }
    function dismiss(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      setHovered(null)
      setFocused(null)
    }
    position()
    sidebar.addEventListener('scroll', position, { passive: true })
    window.addEventListener('resize', position)
    window.addEventListener('keydown', dismiss)
    return () => {
      sidebar.removeEventListener('scroll', position)
      window.removeEventListener('resize', position)
      window.removeEventListener('keydown', dismiss)
    }
  }, [target])

  const tooltipHandlers = {
    onPointerEnter: (event: PointerEvent<HTMLButtonElement>) => setHovered(event.currentTarget),
    onPointerLeave: () => setHovered(null),
    onFocus: (event: FocusEvent<HTMLButtonElement>) => setFocused(event.currentTarget),
    onBlur: () => setFocused(null),
  }
  return <aside ref={rail} aria-label="Eden OS controls" className="desktop-nav fixed bottom-5 left-5 top-5 z-40 hidden w-20 flex-col items-center rounded-[1.75rem] border border-[var(--border-subtle)] bg-[var(--surface-primary)] px-3 py-4 shadow-[var(--shadow-soft)] lg:flex">
    <div aria-label="Eden OS" className="grid size-11 place-items-center rounded-2xl bg-[var(--accent-primary)] text-sm font-bold text-[var(--text-on-accent)] shadow-[var(--accent-shadow)]">E</div>
    <nav aria-label="Primary navigation" className="desktop-nav-items absolute top-1/2 flex -translate-y-1/2 flex-col gap-1">
      {localizedNavItems().map(({ label, icon: Icon, page, lang }) => {
        const active = page === activePage
        return <button key={page} type="button" aria-label={label} lang={lang} aria-current={active ? 'page' : undefined} {...tooltipHandlers} onClick={() => onNavigate(page)} className={`grid size-11 place-items-center rounded-2xl outline-none transition-colors focus-visible:ring-3 focus-visible:ring-[var(--focus)] ${active ? 'bg-[var(--accent-wash)] text-[var(--accent-soft)]' : 'text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-secondary)]'}`}><Icon aria-hidden="true" size={19} strokeWidth={active ? 2.1 : 1.7} /></button>
      })}
    </nav>
    <AccountDialog><button type="button" aria-label="Account" {...tooltipHandlers} onClick={() => { setHovered(null); setFocused(null) }} className="mt-auto grid size-11 place-items-center rounded-2xl text-[var(--text-muted)] outline-none hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] focus-visible:ring-3 focus-visible:ring-[var(--focus)]"><UserRound aria-hidden="true" size={20} /></button></AccountDialog>
    {target && createPortal(<span ref={tooltip} lang={target.lang || undefined} aria-hidden="true" data-desktop-nav-tooltip className="pointer-events-none fixed z-45 -translate-y-1/2 whitespace-nowrap rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] shadow-lg">{target.getAttribute('aria-label')}</span>, document.body)}
  </aside>
}

export function MobileNavigation({ activePage, onNavigate }: { activePage: AppPage; onNavigate: (page: AppPage) => void }) {
  const [open, setOpen] = useState(false)
  const [accountOpen, setAccountOpen] = useState(false)
  const handoffToAccount = useRef(false)
  const menuTrigger = useRef<HTMLButtonElement>(null)
  const privacy = usePrivacyLock()
  const touch = useRef<{ x: number; y: number } | null>(null)
  useEffect(() => {
    function start(event: TouchEvent) {
      const point = event.touches[0]
      const dialogOpen = document.querySelector('[role="dialog"]:not([data-state="closed"])')
      touch.current = event.touches.length === 1 && point && point.clientX <= 28 && !dialogOpen
        ? { x: point.clientX, y: point.clientY } : null
    }
    function cancel() { touch.current = null }
    function end(event: TouchEvent) { const origin = touch.current; touch.current = null; const point = event.changedTouches[0]; if (!origin || !point) return; const dx = point.clientX - origin.x; const dy = Math.abs(point.clientY - origin.y); if (dx >= 60 && dx > dy * 1.35) setOpen(true) }
    window.addEventListener('touchstart', start, { passive: true }); window.addEventListener('touchend', end, { passive: true })
    window.addEventListener('touchcancel', cancel, { passive: true })
    return () => { window.removeEventListener('touchstart', start); window.removeEventListener('touchend', end); window.removeEventListener('touchcancel', cancel) }
  }, [])
  function navigate(page: AppPage) { onNavigate(page); setOpen(false) }
  return <>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><button ref={menuTrigger} type="button" aria-label="Open apps" className="fixed left-[calc(0.75rem+env(safe-area-inset-left))] top-[calc(0.75rem+env(safe-area-inset-top))] z-40 grid size-11 place-items-center rounded-2xl border border-[var(--border-subtle)] bg-[var(--mobile-nav)] text-[var(--text-secondary)] shadow-[var(--shadow-soft)] backdrop-blur-xl outline-none focus-visible:ring-3 focus-visible:ring-[var(--focus)] lg:hidden"><Menu aria-hidden="true" size={20} /></button></DialogTrigger>
      <DialogContent variant="drawer" className="flex flex-col" aria-describedby="app-drawer-description"
        onCloseAutoFocus={(event) => {
          if (!handoffToAccount.current) return
          event.preventDefault()
          handoffToAccount.current = false
          setAccountOpen(true)
        }}>
        <DialogTitle className="pr-12 text-lg font-semibold">Apps</DialogTitle><DialogDescription id="app-drawer-description" className="mt-1 text-sm text-[var(--text-muted)]">Move through EdenOS.</DialogDescription>
        <nav aria-label="App drawer" className="mt-6 space-y-1">{localizedNavItems().map(({ label, page, icon: Icon, lang }) => <button key={page} type="button" lang={lang} aria-current={activePage === page ? 'page' : undefined} onClick={() => navigate(page)} className={`flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-[var(--focus)] ${activePage === page ? 'bg-[var(--accent-wash)] text-[var(--accent-soft)]' : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]'}`}><Icon aria-hidden="true" size={19} /><span>{label}</span></button>)}<button type="button" onClick={() => { handoffToAccount.current = true; setOpen(false) }} className="flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-medium text-[var(--text-secondary)] outline-none hover:bg-[var(--surface-hover)] focus-visible:ring-3 focus-visible:ring-[var(--focus)]"><UserRound aria-hidden="true" size={19} /><span>Account</span></button></nav>
        {privacy.enabled && <button type="button" onClick={() => { if (privacy.locked) privacy.requestUnlock(); else privacy.lock(); setOpen(false) }} className="mt-auto min-h-11 rounded-xl border border-[var(--border-subtle)] px-3 text-left text-sm font-semibold text-[var(--text-secondary)] outline-none hover:bg-[var(--surface-hover)] focus-visible:ring-3 focus-visible:ring-[var(--focus)]">{privacy.locked ? 'Unlock financial values' : 'Lock financial values'}</button>}
      </DialogContent>
    </Dialog>
    <AccountDialog open={accountOpen} onOpenChange={setAccountOpen} onCloseAutoFocus={(event) => {
      event.preventDefault()
      menuTrigger.current?.focus()
    }} />
  </>
}

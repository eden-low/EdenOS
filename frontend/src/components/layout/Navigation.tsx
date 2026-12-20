import { CalendarDays, Eye, EyeOff, Search, ClipboardCheck, Dumbbell, Layers3, Menu, ReceiptText, Sparkles, Tv, UserRound, Orbit } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { AccountDialog } from '../account/AccountDialog'
import { PrivacyLockSettings } from '../account/PrivacyLockSettings'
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

export function DesktopNavigation({ activePage, onNavigate, onOpenCommand }: { activePage: AppPage; onNavigate: (page: AppPage) => void; onOpenCommand?: () => void }) {
  const privacy = usePrivacyLock()
  const privacyAction = privacy.locked ? 'Unlock financial values' : 'Lock financial values'
  return <>
    <button className="eden-brand" type="button" onClick={() => onNavigate('today')} aria-label="Eden OS home">
      <img src="/icons/edenos-icon.svg" width="32" height="32" alt="" />
      Eden OS
    </button>
    <nav aria-label="Primary navigation" className="desktop-nav">
      {localizedNavItems().map(({ label, page, lang }) => (
        <button key={page} type="button" lang={lang} aria-current={page === activePage ? 'page' : undefined}
          onClick={() => onNavigate(page)}>{label}</button>
      ))}
    </nav>
    <div className="eden-utilities">
      {onOpenCommand && <button type="button" aria-label="Search or run a command" title="Search" onClick={onOpenCommand}><Search aria-hidden size={19} /></button>}
      {privacy.enabled ? <button type="button" aria-label={privacyAction} title={privacyAction}
        onClick={() => privacy.locked ? privacy.requestUnlock() : privacy.lock()}>
        {privacy.locked ? <EyeOff aria-hidden size={19} /> : <Eye aria-hidden size={19} />}
      </button> : <Dialog>
        <DialogTrigger asChild><button type="button" aria-label="Set up Privacy Lock" title="Set up Privacy Lock"><Eye aria-hidden size={19} /></button></DialogTrigger>
        <DialogContent>
          <DialogTitle>Device privacy</DialogTitle>
          <DialogDescription className="mt-2 text-sm text-[var(--text-secondary)]">Manage the PIN on this device.</DialogDescription>
          <PrivacyLockSettings />
        </DialogContent>
      </Dialog>}
      <AccountDialog><button type="button" aria-label="Account" title="Account"><UserRound aria-hidden size={19} /></button></AccountDialog>
    </div>
  </>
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
      <DialogTrigger asChild><button ref={menuTrigger} type="button" aria-label="Open apps" className="eden-menu-toggle"><Menu aria-hidden="true" size={20} /></button></DialogTrigger>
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

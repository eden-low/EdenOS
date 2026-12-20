import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { DesktopNavigation, MobileNavigation, type AppPage } from './Navigation'

vi.mock('../capture/CaptureSheet', () => ({ CaptureSheet: ({ children }: { children: ReactNode }) => <>{children}</> }))
vi.mock('../account/AccountDialog', () => ({ AccountDialog: ({ children }: { children: ReactNode }) => <>{children}</> }))

describe('Mobile Navigation V2', () => {
  it.each<AppPage>(['today', 'expenses', 'exercise', 'records', 'review', 'anime', 'cosmos', 'about'])('does not render a floating Capture after navigation: %s', (page) => {
    const { container, rerender } = render(<MobileNavigation activePage="today" onNavigate={vi.fn()} />)
    rerender(<MobileNavigation activePage={page} onNavigate={vi.fn()} />)
    expect(screen.queryByRole('button', { name: 'Capture something' })).toBeNull()
    expect(container.querySelector('[data-global-capture]')).toBeNull()
    rerender(<MobileNavigation activePage="today" onNavigate={vi.fn()} />)
    expect(screen.queryByRole('button', { name: 'Capture something' })).toBeNull()
  })

  it('exposes the approved app drawer without a duplicate Capture entry', async () => {
    const navigate = vi.fn()
    render(<MobileNavigation activePage="today" onNavigate={navigate} />)
    expect(screen.queryByRole('button', { name: 'Capture something' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Open apps' }))
    const drawer = await screen.findByRole('dialog', { name: 'Apps' })
    for (const label of ['Today', 'Finance', 'Exercise', 'Records', 'Review', 'Anime', 'Cosmos', 'About Eden', 'Account']) expect(drawer.textContent).toContain(label)
    expect(drawer.querySelectorAll('nav button')).toHaveLength(9)
    fireEvent.click(screen.getByRole('button', { name: 'Finance' }))
    expect(navigate).toHaveBeenCalledWith('expenses')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Apps' })).toBeNull())
    fireEvent.click(screen.getByRole('button', { name: 'Open apps' }))
    await screen.findByRole('dialog', { name: 'Apps' })
    fireEvent.click(screen.getByRole('button', { name: 'About Eden' }))
    expect(navigate).toHaveBeenCalledWith('about')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Apps' })).toBeNull())
  })

  it('opens for a deliberate left-edge swipe and ignores vertical or short gestures', async () => {
    render(<MobileNavigation activePage="today" onNavigate={vi.fn()} />)
    fireEvent.touchStart(window, { touches: [{ clientX: 10, clientY: 100 }] })
    fireEvent.touchEnd(window, { changedTouches: [{ clientX: 30, clientY: 102 }] })
    expect(screen.queryByRole('dialog', { name: 'Apps' })).toBeNull()
    fireEvent.touchStart(window, { touches: [{ clientX: 10, clientY: 100 }] })
    fireEvent.touchEnd(window, { changedTouches: [{ clientX: 35, clientY: 180 }] })
    expect(screen.queryByRole('dialog', { name: 'Apps' })).toBeNull()
    fireEvent.touchStart(window, { touches: [{ clientX: 10, clientY: 100 }] })
    fireEvent.touchEnd(window, { changedTouches: [{ clientX: 80, clientY: 105 }] })
    expect(await screen.findByRole('dialog', { name: 'Apps' })).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Apps' })).toBeNull())
  })

  it('opens the existing device privacy controls from the eye when a PIN has not been set', async () => {
    render(<DesktopNavigation activePage="today" onNavigate={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Set up Privacy Lock' }))
    expect(await screen.findByRole('dialog', { name: 'Device privacy' })).toBeTruthy()
  })

  it('opens the command palette from the shared toolbar without changing route', () => {
    const navigate = vi.fn()
    const search = vi.fn()
    render(<DesktopNavigation activePage="records" onNavigate={navigate} onOpenCommand={search} />)
    fireEvent.click(screen.getByRole('button', { name: 'Search or run a command' }))
    expect(search).toHaveBeenCalledOnce()
    expect(navigate).not.toHaveBeenCalled()
  })

  it('uses the original Eden OS app icon on the shared home button', () => {
    render(<DesktopNavigation activePage="today" onNavigate={vi.fn()} />)
    const icon = screen.getByRole('button', { name: 'Eden OS home' }).querySelector('img')
    expect(icon?.getAttribute('src')).toBe('/icons/edenos-icon.svg')
    expect(icon?.getAttribute('alt')).toBe('')
  })

  it('preserves the approved desktop destinations', () => {
    const navigate = vi.fn()
    render(<DesktopNavigation activePage="exercise" onNavigate={navigate} />)
    expect(screen.getByRole('button', { name: 'Exercise' }).getAttribute('aria-current')).toBe('page')
    expect(screen.getByRole('navigation', { name: 'Primary navigation' }).querySelectorAll('button')).toHaveLength(8)
    fireEvent.click(screen.getByRole('button', { name: 'About Eden' }))
    expect(navigate).toHaveBeenCalledWith('about')
    expect(screen.getByRole('button', { name: 'Cosmos' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cosmos' }))
    expect(navigate).toHaveBeenCalledWith('cosmos')
  })

  it.each([
    ['en', 'Finance', 'en'],
    ['zh-CN', '财务', 'zh-Hans'],
    ['', 'Finance', 'en'],
  ])('uses the document language (%s) for the Finance label and keeps its destination', async (locale, label, lang) => {
    const original = document.documentElement.lang
    document.documentElement.lang = locale
    const languages = vi.spyOn(window.navigator, 'languages', 'get').mockReturnValue(['zh-CN', 'en'])
    try {
      const navigate = vi.fn()
      const desktop = render(<DesktopNavigation activePage="expenses" onNavigate={navigate} />)
      const finance = screen.getByRole('button', { name: label })
      expect(finance.getAttribute('aria-current')).toBe('page')
      expect(finance.getAttribute('lang')).toBe(lang)
      expect(finance.textContent).toBe(label)
      fireEvent.click(screen.getByRole('button', { name: 'Eden OS home' }))
      expect(navigate).toHaveBeenCalledWith('today')
      desktop.unmount()

      render(<MobileNavigation activePage="today" onNavigate={navigate} />)
      fireEvent.click(screen.getByRole('button', { name: 'Open apps' }))
      fireEvent.click(await screen.findByRole('button', { name: label }))
      expect(navigate).toHaveBeenCalledWith('expenses')
    } finally {
      document.documentElement.lang = original
      languages.mockRestore()
    }
  })
})

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import clsx from 'clsx'
import { NewSessionButton } from './NewSessionButton.tsx'
import type { SidebarRootComponentProps } from './contract/slots.ts'
import { WindowNavigationControls } from './HeaderLeadingControls.tsx'
import { useQuietScrollbars } from './quiet-scrollbars.ts'
import { createScrollHandoff } from './scroll-handoff.ts'
import { PanelRow } from './PanelRow.tsx'
import css from './NavigationRail.module.css'

/** Fixed module launchers and the conversation browser shared by Home and its hover preview.
 * @param props Frame presentation, registered sidebar slots and navigation actions.
 * @returns The permanent rail and its single conversation pane.
 */
export function NavigationRail({ pane, usePanels, usePanelInfo, useShortcuts, useRemoteAccess, selectPanel, toggleSidebar,
  startSession, trackEntryClick, renderSlot, renderFactorySlot, windowControlsHost, t }: SidebarRootComponentProps & {
    pane: NonNullable<SidebarRootComponentProps['navigationPane']>
  }) {
  const canStartSession = useRemoteAccess('session/create')
  const panels = usePanels(value => value)
  const panel = usePanelInfo(info => info.activePanelId)
  const shortcut = useShortcuts(rows => rows.find(row => row.id === 'session.new'))
  const [preview, setPreview] = useState(false)
  const [scrollHandoff] = useState(createScrollHandoff)
  const toolbar = useRef<HTMLDivElement>(null)
  const home = useRef<HTMLButtonElement>(null)
  const browser = useRef<HTMLElement | null>(null)
  const { quiet: quietBars, onPointerEnter: onBrowserPointerEnter, onPointerLeave: onBrowserPointerLeave } = useQuietScrollbars(browser)
  const timer = useRef<number>()
  const floating = pane === 'overlay' || (preview && pane === 'closed')
  const visible = pane !== 'closed' || preview
  const cancel = () => window.clearTimeout(timer.current)
  const close = () => { cancel(); setPreview(false) }
  useEffect(() => {
    cancel()
    setPreview(false)
    return cancel
  }, [panel, pane])
  useEffect(() => {
    if (!floating) return
    const dismiss = () => {
      close()
      if (pane === 'overlay') toggleSidebar()
    }
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node
        && !browser.current?.contains(event.target) && !home.current?.contains(event.target) && !toolbar.current?.contains(event.target)
        && !event.composedPath().some(target => target instanceof Element && target.matches('[role="menu"],[role="dialog"]'))) dismiss()
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('[role="menu"],[role="dialog"]')) return
      dismiss()
      home.current?.focus()
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [floating, pane, toggleSidebar])
  const leave = () => {
    cancel()
    if (!preview) return
    timer.current = window.setTimeout(() => {
      if (!browser.current?.contains(document.activeElement) && !document.querySelector('[role="menu"],[role="dialog"]')) setPreview(false)
    }, 180)
  }
  const toggle = () => {
    close()
    toggleSidebar()
  }
  const newSession = () => {
    close()
    if (pane === 'overlay') toggleSidebar()
    trackEntryClick({ menu_name: 'new_session', position: 'sidebar' })
    startSession()
  }
  const controls = <div ref={toolbar} data-navigation-toolbar>
    <WindowNavigationControls renderHistorySlot={renderSlot} toggleSidebar={toggle} startSession={startSession}
      trackEntryClick={trackEntryClick} t={t} useShortcuts={useShortcuts} controls="sidebar-conversations" expanded={pane !== 'closed'}
      showToggle={panel === null || document.documentElement.hasAttribute('data-windows-titlebar')}
      showNewSession={canStartSession && Boolean(windowControlsHost) && panel === null && !visible} />
  </div>
  return <div className={clsx(css.shell, quietBars && css.quietBars)} data-navigation-shell={pane}>
    <div className={css.chrome} data-window-drag>
      {windowControlsHost === undefined ? controls : windowControlsHost && createPortal(controls, windowControlsHost)}
    </div>
    <div className={css.rail} data-navigation-column>
      <nav className={css.entries} aria-label={t('panels.label')}>
        <button ref={home} className={css.icon} type="button" aria-label={t('home')}
          aria-current={panel === null ? 'page' : undefined} aria-controls="sidebar-conversations" data-preview={preview || undefined}
          onPointerEnter={(event) => {
            cancel()
            if (event.pointerType === 'mouse' && !visible) timer.current = window.setTimeout(() => setPreview(true), 220)
          }} onPointerLeave={leave}
          onKeyDown={(event) => {
            if (event.key === 'ArrowRight') {
              event.preventDefault()
              cancel()
              if (!visible) setPreview(true)
              requestAnimationFrame(() => browser.current?.querySelector('button')?.focus())
            }
          }}
          onClick={() => { close(); if (panel !== null) selectPanel(null) }}>
          {renderSlot('sidebar.home', {})}
        </button>
        {panels.map(({ id, label }) => <PanelRow key={id} id={id} label={label} wide={false}
          usePanelInfo={usePanelInfo} selectPanel={selectPanel} renderSlot={renderSlot}
          renderFactorySlot={renderFactorySlot} trackEntryClick={trackEntryClick} />)}
      </nav>
      <div className={css.foot}>
        {renderSlot('sidebar.footer.action', { wide: false })}
        {renderSlot('sidebar.settings', { wide: false })}
      </div>
    </div>
    <aside ref={(node) => { browser.current = node; scrollHandoff.bindViewportRef(node) }} id="sidebar-conversations" className={css.browser} hidden={!visible} data-preview={floating && preview ? 'hover' : undefined}
      aria-label={t('home')} data-floating={floating || undefined}
      onPointerEnter={() => { cancel(); onBrowserPointerEnter() }}
      onPointerLeave={() => { leave(); onBrowserPointerLeave() }}
      onBlur={(event) => { if (preview && !event.currentTarget.contains(event.relatedTarget)) leave() }}>
      {canStartSession && (
        <div className={css.newSessionRow}>
          <NewSessionButton wide t={t} shortcut={shortcut} onClick={newSession} />
        </div>
      )}
      {renderSlot('sidebar.quickSwitcher', { wide: true, startSession })}
      <div className={css.workspaceSection}>
        {renderSlot('sidebar.workspaces', { wide: visible, expandSidebar: () => { cancel(); setPreview(true) } }, { hookContext: scrollHandoff })}
      </div>
    </aside>
  </div>
}

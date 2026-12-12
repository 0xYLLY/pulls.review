import type { GitlabMessages } from './messages'

export const HOST_ID = 'pulls-review-gitlab'

const WIDTH_STORAGE_KEY = 'pulls-review-gitlab:drawer-width'
const DEFAULT_WIDTH = 800
const MIN_WIDTH = 360
const KEYBOARD_STEP = 40

export interface GitlabPanelOptions {
  /** Where the review is framed from; also the only origin a CSP report is matched against. */
  siteOrigin: string
  messages: GitlabMessages
  /** UnoCSS output for the classes below, generated at build time. */
  css: string
  dark: boolean
}

export interface GitlabPanel {
  /** Points the panel at a review page, or hides the panel when the page shows no merge request. */
  show: (url: string | undefined) => void
  destroy: () => void
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, attributes: Record<string, string> = {}): HTMLElementTagNameMap[K] {
  const node = window.document.createElement(tag)
  node.className = className
  for (const [name, value] of Object.entries(attributes))
    node.setAttribute(name, value)
  return node
}

function readWidth(): number {
  try {
    const stored = Number(window.localStorage.getItem(WIDTH_STORAGE_KEY))
    return Number.isFinite(stored) && stored > 0 ? stored : DEFAULT_WIDTH
  }
  catch {
    return DEFAULT_WIDTH
  }
}

function saveWidth(width: number): void {
  try {
    window.localStorage.setItem(WIDTH_STORAGE_KEY, String(width))
  }
  catch {}
}

/**
 * The opener and the drawer, in a shadow root of their own on `document.body` so
 * neither the GitLab page's styles nor ours cross over. The review loads in an
 * iframe only while the drawer is open; nothing is sent to or read from it.
 */
export function mountGitlabPanel(options: GitlabPanelOptions): GitlabPanel {
  const { messages: t } = options
  const host = element('div', '', { id: HOST_ID })
  const shadow = host.attachShadow({ mode: 'open' })
  const style = window.document.createElement('style')
  style.textContent = options.css
  const root = element('div', `font-sans text-sm${options.dark ? ' dark' : ''}`)

  const opener = element('button', 'z-page-embed [writing-mode:vertical-rl] fixed right-0 top-1/2 cursor-pointer border border-r-0 border-base rounded-l-lg bg-base px-2 py-2.5 text-xs color-base font-semibold shadow-lg -translate-y-1/2', {
    'type': 'button',
    'aria-expanded': 'false',
    'aria-controls': 'drawer',
  })
  opener.textContent = t.open

  const drawer = element('aside', 'z-page-embed fixed right-0 top-0 h-full max-w-[92vw] flex flex-col [&[hidden]]:hidden border-l border-base bg-base color-base shadow-2xl', {
    'id': 'drawer',
    'aria-label': t.panelLabel,
  })
  drawer.hidden = true

  const resizer = element('div', 'absolute left-0 top-0 h-full w-2 cursor-ew-resize -translate-x-1/2 focus-visible:bg-active', {
    'role': 'separator',
    'aria-orientation': 'vertical',
    'aria-label': t.resize,
    'aria-valuemin': String(MIN_WIDTH),
    'tabindex': '0',
  })

  const header = element('header', 'flex shrink-0 items-center gap-3 border-b border-base px-3 py-2')
  const title = element('div', 'flex-auto font-semibold')
  title.textContent = 'pulls.review'
  // Always shown: a frame refused by the site's own headers fails without telling this page.
  const newTab = element('a', 'flex items-center gap-1 color-muted hover:color-base', { target: '_blank', rel: 'noopener noreferrer' })
  const newTabText = element('span', '')
  newTabText.textContent = t.openInNewTab
  newTab.append(element('span', 'i-ph-arrow-square-out-duotone', { 'aria-hidden': 'true' }), newTabText)
  const close = element('button', 'flex cursor-pointer items-center op-fade hover:op-100', { 'type': 'button', 'aria-label': t.close })
  close.append(element('span', 'i-ph-x', { 'aria-hidden': 'true' }))
  header.append(title, newTab, close)

  const blocked = element('p', 'm-3 border border-base rounded bg-secondary p-3', { role: 'status' })
  blocked.textContent = t.frameBlocked
  blocked.hidden = true

  const frameSlot = element('div', 'min-h-0 flex flex-1 flex-col')
  drawer.append(resizer, header, blocked, frameSlot)
  root.append(opener, drawer)
  shadow.append(style, root)
  window.document.body.append(host)

  let url: string | undefined
  let frame: HTMLIFrameElement | undefined
  let width = DEFAULT_WIDTH

  function maxWidth(): number {
    return Math.max(MIN_WIDTH, Math.round(window.innerWidth * 0.92))
  }

  function setWidth(next: number): void {
    width = Math.min(Math.max(Math.round(next), MIN_WIDTH), maxWidth())
    drawer.style.width = `${width}px`
    resizer.setAttribute('aria-valuemax', String(maxWidth()))
    resizer.setAttribute('aria-valuenow', String(width))
  }

  function removeFrame(): void {
    frame?.remove()
    frame = undefined
    blocked.hidden = true
  }

  function loadFrame(): void {
    if (!url)
      return
    if (frame?.src === url)
      return
    removeFrame()
    frame = element('iframe', 'min-h-0 w-full flex-1 border-0', {
      title: t.frameTitle,
      referrerpolicy: 'no-referrer',
      allow: 'clipboard-write',
    })
    frame.src = url
    frameSlot.append(frame)
  }

  function isOpen(): boolean {
    return !drawer.hidden
  }

  function setOpen(open: boolean): void {
    if (open === isOpen())
      return
    drawer.hidden = !open
    opener.hidden = open
    opener.setAttribute('aria-expanded', String(open))
    if (open) {
      setWidth(readWidth())
      loadFrame()
      close.focus()
    }
    else {
      endDrag()
      // Closed, the review holds no connection open and fetches nothing.
      removeFrame()
      opener.focus()
    }
  }

  function onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape' && isOpen()) {
      event.stopPropagation()
      setOpen(false)
    }
  }

  function onResizeKey(event: KeyboardEvent): void {
    const delta = event.key === 'ArrowLeft' ? KEYBOARD_STEP : event.key === 'ArrowRight' ? -KEYBOARD_STEP : 0
    if (!delta)
      return
    event.preventDefault()
    setWidth(width + delta)
    saveWidth(width)
  }

  let dragging = false
  let dragStartX = 0
  let dragStartWidth = 0
  function onPointerMove(event: PointerEvent): void {
    setWidth(dragStartWidth + (dragStartX - event.clientX))
  }
  /** Ends a drag however it ends: released, cancelled by the browser, capture lost, or the drawer closed. */
  function endDrag(): void {
    if (!dragging)
      return
    dragging = false
    resizer.removeEventListener('pointermove', onPointerMove)
    resizer.removeEventListener('pointerup', endDrag)
    resizer.removeEventListener('pointercancel', endDrag)
    resizer.removeEventListener('lostpointercapture', endDrag)
    // The frame swallows pointer events it passes over; give them back once the drag ends.
    frameSlot.style.pointerEvents = ''
    saveWidth(width)
  }
  function onPointerDown(event: PointerEvent): void {
    event.preventDefault()
    endDrag()
    dragging = true
    dragStartX = event.clientX
    dragStartWidth = width
    frameSlot.style.pointerEvents = 'none'
    resizer.setPointerCapture?.(event.pointerId)
    resizer.addEventListener('pointermove', onPointerMove)
    resizer.addEventListener('pointerup', endDrag)
    resizer.addEventListener('pointercancel', endDrag)
    resizer.addEventListener('lostpointercapture', endDrag)
  }

  function isSiteUrl(uri: string): boolean {
    try {
      return new URL(uri).origin === options.siteOrigin
    }
    catch {
      return false
    }
  }

  // GitLab's CSP names the frames it allows; a review it refuses is reported here.
  // A report-only policy lets the frame load, so only an enforced block counts.
  function onViolation(event: SecurityPolicyViolationEvent): void {
    if (event.disposition === 'report')
      return
    const directive = event.effectiveDirective || event.violatedDirective
    if (!/^(?:frame|child|default)-src/.test(directive) || !isSiteUrl(event.blockedURI))
      return
    frame?.remove()
    frame = undefined
    blocked.hidden = false
  }

  opener.addEventListener('click', () => setOpen(true))
  close.addEventListener('click', () => setOpen(false))
  root.addEventListener('keydown', onKeydown)
  resizer.addEventListener('keydown', onResizeKey)
  resizer.addEventListener('pointerdown', onPointerDown)
  window.document.addEventListener('securitypolicyviolation', onViolation)

  function show(next: string | undefined): void {
    url = next
    host.hidden = !next
    if (!next) {
      if (isOpen())
        setOpen(false)
      return
    }
    newTab.href = next
    if (isOpen())
      loadFrame()
  }

  return {
    show,
    destroy() {
      window.document.removeEventListener('securitypolicyviolation', onViolation)
      removeFrame()
      host.remove()
    },
  }
}

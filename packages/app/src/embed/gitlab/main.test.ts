import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { start } from './main'
import { HOST_ID } from './panel'

const SITE = 'https://review.example.com'
const GITLAB = 'https://gitlab.example.com:8443'
const MR_PATH = '/group/sub/project/-/merge_requests/3'
const REVIEW = `${SITE}/gl/group/sub/project/-/merge_requests/3`
const options = { siteOrigin: SITE, gitlabHost: 'gitlab.example.com:8443', gitlabHostname: 'gitlab.example.com', css: '' }

const settle = () => new Promise(resolve => setTimeout(resolve, 0))

const happyDOM: { setURL: (url: string) => void, settings: { disableIframePageLoading: boolean } } = Reflect.get(window, 'happyDOM')
// A frame's `src` is only checked, never fetched. happy-dom still logs each frame it declines to load.
happyDOM.settings.disableIframePageLoading = true

/** GitLab's own navigation: `pushState`, then a re-render. */
async function navigate(path: string): Promise<void> {
  history.pushState(null, '', path)
  document.body.append(document.createElement('div'))
  await settle()
}

function shadow(): ShadowRoot {
  return document.getElementById(HOST_ID)!.shadowRoot!
}
const opener = () => shadow().querySelector<HTMLButtonElement>('button[aria-controls]')!
const drawer = () => shadow().querySelector<HTMLElement>('aside')!
const frame = () => shadow().querySelector('iframe')
const newTab = () => shadow().querySelector<HTMLAnchorElement>('header a')!
const closeButton = () => shadow().querySelector<HTMLButtonElement>('header button')!
const notice = () => shadow().querySelector<HTMLElement>('[role="status"]')!

let stop: (() => void) | undefined

function violation(init: { directive: string, blockedURI: string, disposition?: 'enforce' | 'report' }): Event {
  return Object.assign(new Event('securitypolicyviolation'), {
    effectiveDirective: init.directive,
    violatedDirective: init.directive,
    blockedURI: init.blockedURI,
    disposition: init.disposition ?? 'enforce',
  })
}

function pointer(type: string, clientX: number): Event {
  return Object.assign(new Event(type, { bubbles: true }), { clientX, pointerId: 1 })
}

beforeEach(() => {
  happyDOM.setURL(`${GITLAB}${MR_PATH}`)
  document.documentElement.lang = 'en'
})

afterEach(() => {
  stop?.()
  stop = undefined
  document.body.innerHTML = ''
  document.documentElement.className = ''
  localStorage.clear()
})

describe('start', () => {
  it('adds a closed opener on a merge request page, with no frame yet', () => {
    stop = start(options)
    expect(opener().textContent).toBe('Review changes')
    expect(opener().getAttribute('aria-expanded')).toBe('false')
    expect(drawer().hidden).toBe(true)
    expect(frame()).toBeNull()
  })

  it('does nothing on another GitLab host or port', () => {
    happyDOM.setURL(`https://gitlab.example.com${MR_PATH}`)
    stop = start(options)
    expect(document.getElementById(HOST_ID)).toBeNull()
  })

  it('does nothing when the template was never rendered', () => {
    stop = start({ siteOrigin: '{{PR_SITE_ORIGIN}}', gitlabHost: '{{PR_GITLAB_HOST}}', gitlabHostname: '{{PR_GITLAB_HOSTNAME}}', css: '' })
    expect(document.getElementById(HOST_ID)).toBeNull()
  })

  it('mounts once when run twice', () => {
    stop = start(options)
    const second = start(options)
    expect(document.querySelectorAll(`#${HOST_ID}`)).toHaveLength(1)
    second()
    expect(document.getElementById(HOST_ID)).not.toBeNull()
  })

  it('uses the language GitLab sets on the page', () => {
    document.documentElement.lang = 'de'
    stop = start(options)
    expect(opener().textContent).toBe('Änderungen reviewen')
  })

  it('follows GitLab\'s dark theme', () => {
    document.documentElement.classList.add('gl-dark')
    stop = start(options)
    expect(shadow().querySelector('.dark')).not.toBeNull()
  })
})

describe('panel', () => {
  it('opens the review in a frame, with a new-tab link and focus on close', () => {
    stop = start(options)
    opener().click()
    expect(drawer().hidden).toBe(false)
    expect(opener().getAttribute('aria-expanded')).toBe('true')
    expect(frame()!.src).toBe(REVIEW)
    expect(frame()!.title).toBe('Review of this merge request')
    expect(frame()!.getAttribute('referrerpolicy')).toBe('no-referrer')
    expect(newTab().href).toBe(REVIEW)
    expect(newTab().target).toBe('_blank')
    expect(newTab().rel).toBe('noopener noreferrer')
    expect(shadow().activeElement).toBe(closeButton())
  })

  it('closes on Escape, drops the frame and returns focus to the opener', () => {
    stop = start(options)
    opener().click()
    closeButton().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true }))
    expect(drawer().hidden).toBe(true)
    expect(frame()).toBeNull()
    expect(shadow().activeElement).toBe(opener())
  })

  it('closes from its close button', () => {
    stop = start(options)
    opener().click()
    closeButton().click()
    expect(drawer().hidden).toBe(true)
    expect(opener().hidden).toBe(false)
  })

  it('follows GitLab\'s tabs and merge requests without reloading the frame needlessly', async () => {
    stop = start(options)
    opener().click()
    const first = frame()

    await navigate(`${MR_PATH}/diffs`)
    expect(frame()).toBe(first)

    await navigate('/group/sub/project/-/merge_requests/4')
    expect(frame()!.src).toBe(`${SITE}/gl/group/sub/project/-/merge_requests/4`)
    expect(newTab().href).toBe(`${SITE}/gl/group/sub/project/-/merge_requests/4`)
  })

  it('hides itself and closes on a page with no merge request', async () => {
    stop = start(options)
    opener().click()
    await navigate('/group/sub/project/-/issues/1')
    expect(document.getElementById(HOST_ID)!.hidden).toBe(true)
    expect(drawer().hidden).toBe(true)
    expect(frame()).toBeNull()

    await navigate(MR_PATH)
    expect(document.getElementById(HOST_ID)!.hidden).toBe(false)
  })

  it('closes on a merge request page that is not one of its tabs', async () => {
    stop = start(options)
    opener().click()
    await navigate(`${MR_PATH}/edit`)
    expect(document.getElementById(HOST_ID)!.hidden).toBe(true)
    expect(frame()).toBeNull()
  })

  it('shows the new-tab notice when GitLab\'s CSP refuses the frame', () => {
    stop = start(options)
    opener().click()
    document.dispatchEvent(violation({ directive: 'frame-src', blockedURI: REVIEW }))
    expect(notice().hidden).toBe(false)
    expect(frame()).toBeNull()
    expect(newTab().href).toBe(REVIEW)
  })

  it('ignores CSP reports about anything else', () => {
    stop = start(options)
    opener().click()
    document.dispatchEvent(violation({ directive: 'frame-src', blockedURI: 'https://ads.example.net/frame' }))
    document.dispatchEvent(violation({ directive: 'img-src', blockedURI: `${SITE}/logo.png` }))
    // Another port on the site's hostname is another origin.
    document.dispatchEvent(violation({ directive: 'frame-src', blockedURI: 'https://review.example.com:8443/gl/group/sub/project/-/merge_requests/3' }))
    expect(notice().hidden).toBe(true)
    expect(frame()).not.toBeNull()
  })

  it('keeps the frame when the policy only reports', () => {
    stop = start(options)
    opener().click()
    document.dispatchEvent(violation({ directive: 'frame-src', blockedURI: REVIEW, disposition: 'report' }))
    expect(notice().hidden).toBe(true)
    expect(frame()).not.toBeNull()
  })

  it('gives the frame its input back when the browser cancels a resize', () => {
    stop = start(options)
    opener().click()
    const separator = shadow().querySelector<HTMLElement>('[role="separator"]')!
    const slot = frame()!.parentElement!
    separator.dispatchEvent(pointer('pointerdown', 500))
    separator.dispatchEvent(pointer('pointermove', 460))
    const resized = separator.getAttribute('aria-valuenow')
    expect(slot.style.pointerEvents).toBe('none')

    separator.dispatchEvent(pointer('pointercancel', 460))
    expect(slot.style.pointerEvents).toBe('')
    separator.dispatchEvent(pointer('pointermove', 300))
    expect(separator.getAttribute('aria-valuenow')).toBe(resized)
  })

  it('ends a resize when the drawer closes mid-drag', () => {
    stop = start(options)
    opener().click()
    const separator = shadow().querySelector<HTMLElement>('[role="separator"]')!
    separator.dispatchEvent(pointer('pointerdown', 500))
    closeButton().click()
    opener().click()
    expect(frame()!.parentElement!.style.pointerEvents).toBe('')
  })

  it('resizes from the keyboard and remembers the width', () => {
    stop = start(options)
    opener().click()
    const separator = shadow().querySelector<HTMLElement>('[role="separator"]')!
    const before = Number(separator.getAttribute('aria-valuenow'))
    separator.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
    expect(Number(separator.getAttribute('aria-valuenow'))).toBe(before + 40)
    expect(localStorage.getItem('pulls-review-gitlab:drawer-width')).toBe(String(before + 40))
  })

  it('removes everything it added when stopped', async () => {
    stop = start(options)
    opener().click()
    stop()
    stop = undefined
    expect(document.getElementById(HOST_ID)).toBeNull()

    await navigate('/group/sub/project/-/merge_requests/5')
    expect(document.getElementById(HOST_ID)).toBeNull()
  })
})

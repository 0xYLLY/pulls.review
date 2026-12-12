// @vitest-environment node
import { Window } from 'happy-dom'
import { beforeAll, describe, expect, it } from 'vitest'
import { buildGitlabUserscriptTemplate } from '../vite.config.gitlab'

/** What the deployment does at startup: the three placeholders, nothing else. */
function render(template: string, values: { site: string, host: string, hostname: string }): string {
  return template
    .replaceAll('{{PR_SITE_ORIGIN}}', values.site)
    .replaceAll('{{PR_GITLAB_HOST}}', values.host)
    .replaceAll('{{PR_GITLAB_HOSTNAME}}', values.hostname)
}

describe('gitlab userscript template', () => {
  let template: string
  beforeAll(async () => {
    template = await buildGitlabUserscriptTemplate()
  }, 60_000)

  it('carries only the three placeholders, each where a value of its shape goes', () => {
    expect(new Set(template.match(/\{\{[^}]*\}\}/g))).toEqual(new Set(['{{PR_SITE_ORIGIN}}', '{{PR_GITLAB_HOST}}', '{{PR_GITLAB_HOSTNAME}}']))
    expect(template).toContain('// @match        https://{{PR_GITLAB_HOSTNAME}}/*')
    expect(template).toContain('// @include      https://{{PR_GITLAB_HOST}}/*')
    expect(template).toContain('// @updateURL    {{PR_SITE_ORIGIN}}/pulls-review-gitlab.user.js')
    expect(template).toContain('// @downloadURL  {{PR_SITE_ORIGIN}}/pulls-review-gitlab.user.js')
    expect(template).toContain('// @noframes')
    expect(template).toContain('// @grant        none')
    expect(template).not.toMatch(/@require|@connect/)
  })

  it('names no endpoint of its own', () => {
    const urls = template.match(/https?:\/\/[^\s'"`)]+/g) ?? []
    // Only the placeholder slots, the origin the code builds from the GitLab host, and the SVG namespace in icon CSS.
    expect(urls.filter(url => !/^https:\/\/(?:\{\{|\$\{)/.test(url) && !url.startsWith('http://www.w3.org/'))).toEqual([])
    expect(template).not.toContain('pulls.review/')
  })

  it('styles its classes with UnoCSS inside the script', () => {
    expect(template).toContain('.i-ph-x')
    expect(template).toContain('.dark .bg-base')
    expect(template).toContain('.z-page-embed{z-index:2147483000;}')
  })

  it('keeps the closed drawer out of the layout and above the page with the generated CSS', async () => {
    const page = new Window({ url: 'https://gitlab.example.com:8443/group/project/-/merge_requests/1' })
    page.eval(render(template, { site: 'https://review.example.com', host: 'gitlab.example.com:8443', hostname: 'gitlab.example.com' }))
    const shadow = page.document.getElementById('pulls-review-gitlab')!.shadowRoot!
    const opener = shadow.querySelector('button')!
    const drawer = shadow.querySelector('aside')!
    const style = (element: typeof drawer) => page.getComputedStyle(element)

    expect(style(drawer).display).toBe('none')
    expect(style(opener).zIndex).toBe('2147483000')
    opener.click()
    expect(style(drawer).display).toBe('flex')
    expect(style(drawer).zIndex).toBe('2147483000')
    shadow.querySelector<typeof opener>('header button')!.click()
    expect(style(drawer).display).toBe('none')
    await page.happyDOM.close()
  })

  it('runs once rendered: the panel appears on the configured host and nowhere else', async () => {
    const rendered = render(template, { site: 'https://review.example.com', host: 'gitlab.example.com:8443', hostname: 'gitlab.example.com' })
    expect(rendered).not.toContain('{{')
    const panelOn = async (url: string) => {
      const page = new Window({ url })
      page.eval(rendered)
      const mounted = !!page.document.getElementById('pulls-review-gitlab')
      await page.happyDOM.close()
      return mounted
    }
    expect(await panelOn('https://gitlab.example.com:8443/group/project/-/merge_requests/1')).toBe(true)
    expect(await panelOn('https://gitlab.example.com/group/project/-/merge_requests/1')).toBe(false)
  })

  it('does nothing when run unrendered', async () => {
    const page = new Window({ url: 'https://gitlab.example.com/group/project/-/merge_requests/1' })
    page.eval(template)
    expect(page.document.getElementById('pulls-review-gitlab')).toBeNull()
    await page.happyDOM.close()
  })
})

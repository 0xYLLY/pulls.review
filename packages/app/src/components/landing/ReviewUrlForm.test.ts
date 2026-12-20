import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { i18n } from '../../i18n'
import { settings } from '../../state/settings'
import ReviewUrlForm from './ReviewUrlForm.vue'

const deployment = vi.hoisted(() => ({ host: 'gitlab.com' }))
vi.mock('../../gitlab-host', () => ({
  get GITLAB_HOST() { return deployment.host },
}))

const original = settings.value
const github = 'https://github.com/owner/repo/pull/123'
const gitlab = 'https://gitlab.com/group/project/-/merge_requests/123'
let wrapper: ReturnType<typeof mount>

function render(githubToken: string, gitlabToken: string, hint?: string) {
  settings.value = {
    ...original,
    githubToken,
    gitlabTokens: { 'other.example.org': 'unrelated', [deployment.host]: gitlabToken },
  }
  vi.stubGlobal('fetch', vi.fn())
  wrapper = mount(ReviewUrlForm, { props: { hint }, global: { plugins: [i18n] } })
}

afterEach(() => {
  wrapper.unmount()
  settings.value = original
  deployment.host = 'gitlab.com'
  vi.unstubAllGlobals()
})

describe('review URL entry', () => {
  it('describes the native textbox with the web hint, excluding the example URLs', () => {
    const hint = i18n.global.t('landing.pasteHint')
    render('', '', hint)
    const id = wrapper.get('input').attributes('aria-describedby')
    expect(wrapper.get(`[id="${id}"]`).text()).toBe(hint)
  })

  it.each([
    { gh: '', gl: '', expected: [github, gitlab] },
    { gh: 'saved', gl: '', expected: [github] },
    { gh: '', gl: 'saved', expected: [gitlab] },
    { gh: 'saved', gl: 'saved', expected: [github, gitlab] },
  ])('shows stable examples for the configured providers ($gh, $gl)', ({ gh, gl, expected }) => {
    render(gh, gl)
    expect(wrapper.findAll('code').map(code => code.text())).toEqual(expected)
    expect(wrapper.get('input').attributes('placeholder')).toBe('Review URL')
    expect(wrapper.get('label').text()).toBe('Review URL')
    expect(wrapper.get('button').attributes('disabled')).toBeDefined()
    expect(wrapper.find('a').exists()).toBe(false)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('keeps the configured host and port first without a token and preserves typed input across settings changes', async () => {
    deployment.host = 'gitlab.long-deployment-name.example.org:8443'
    const example = `https://${deployment.host}/group/project/-/merge_requests/123`
    render('', '')
    expect(wrapper.get('dt').text()).toBe('GitLab example')
    expect(wrapper.findAll('code').map(code => code.text())).toEqual([example])

    const input = wrapper.get('input')
    const id = input.attributes('aria-describedby')
    expect(wrapper.get(`[id="${id}"]`).text()).toBe(`GitLab (${deployment.host}) or GitHub`)
    await input.setValue(example)
    settings.value = { ...settings.value, githubToken: 'saved' }
    await nextTick()
    expect(wrapper.findAll('code').map(code => code.text())).toEqual([example, github])
    expect(wrapper.get('input').element).toBe(input.element)
    expect(input.element.value).toBe(example)
    await wrapper.get('form').trigger('submit')
    await input.setValue(github)
    await wrapper.get('form').trigger('submit')
    expect(wrapper.emitted('open')).toEqual([['/gl/group/project/-/merge_requests/123'], ['/gh/owner/repo/123']])
    expect(fetch).not.toHaveBeenCalled()
  })
})

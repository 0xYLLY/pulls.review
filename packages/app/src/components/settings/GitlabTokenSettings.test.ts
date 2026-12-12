import DisplayAvatar from '@antfu/design/components/Display/DisplayAvatar.vue'
import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { GITLAB_HOST } from '../../gitlab-host'
import { i18n } from '../../i18n'
import GitlabTokenSettings from './GitlabTokenSettings.vue'

const meta = { login: 'reviewer', avatarUrl: 'https://avatars.example.org/a', name: null, scopes: ['api'], expiresAt: null, setAt: Date.now() }

describe('the GitLab token card', () => {
  it.each(['cached', 'fresh'])('uses initials for an external avatar in %s metadata', async (source) => {
    const wrapper = mount(GitlabTokenSettings, {
      props: { tokenSet: true, meta: source === 'cached' ? meta : null },
      global: { plugins: [i18n] },
    })
    if (source === 'fresh')
      await wrapper.setProps({ meta })
    expect(wrapper.getComponent(DisplayAvatar).props()).toMatchObject({ src: '', name: meta.login })
    expect(wrapper.find('img').exists()).toBe(false)
    wrapper.unmount()
  })

  it('keeps avatars on the configured instance', () => {
    const wrapper = mount(GitlabTokenSettings, {
      props: { tokenSet: true, meta: { ...meta, avatarUrl: '/uploads/avatar.png' } },
      global: { plugins: [i18n] },
    })
    expect(wrapper.getComponent(DisplayAvatar).props('src')).toBe(`https://${GITLAB_HOST}/uploads/avatar.png`)
    wrapper.unmount()
  })
})

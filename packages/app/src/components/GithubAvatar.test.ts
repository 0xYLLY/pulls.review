import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { GITLAB_HOST } from '../gitlab-host'
import { i18n } from '../i18n'
import GithubAvatar from './GithubAvatar.vue'

describe('github avatar source', () => {
  it.each([undefined, '', '  ', 'https://avatars.example.org/a', '//avatars.example.org/a', 'data:,avatar', 'https://['])('uses an initial for a missing or external GitLab URL (%s)', (avatarUrl) => {
    const wrapper = mount(GithubAvatar, {
      props: { login: 'reviewer', auth: 'gitlab-token', avatarUrl },
      global: { plugins: [i18n] },
    })
    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.text()).toBe('R')
  })

  it('resolves GitLab avatars on the configured instance only', async () => {
    const wrapper = mount(GithubAvatar, {
      props: { login: 'reviewer', auth: 'gitlab-token', avatarUrl: '/uploads/avatar.png' },
      global: { plugins: [i18n] },
    })
    expect(wrapper.get('img').attributes('src')).toBe(`https://${GITLAB_HOST}/uploads/avatar.png`)
    await wrapper.setProps({ avatarUrl: `https://${GITLAB_HOST}/uploads/current.png` })
    expect(wrapper.get('img').attributes('src')).toBe(`https://${GITLAB_HOST}/uploads/current.png`)
  })

  it('uses the avatar URL returned by GitHub for bot accounts', () => {
    const avatarUrl = 'https://avatars.githubusercontent.com/in/1144995?v=4'
    const wrapper = mount(GithubAvatar, {
      props: { login: 'chatgpt-codex-connector[bot]', avatarUrl, size: 18 },
      global: { plugins: [i18n] },
    })

    expect(wrapper.find('img').attributes('src')).toBe(avatarUrl)
  })

  it('removes the bot suffix when only a login is available', () => {
    const wrapper = mount(GithubAvatar, {
      props: { login: 'chatgpt-codex-connector[bot]', size: 18 },
      global: { plugins: [i18n] },
    })

    expect(wrapper.find('img').attributes('src')).toBe('https://github.com/chatgpt-codex-connector.png?size=36')
  })

  it('keeps a fixed-size accessible placeholder when the image fails', async () => {
    const wrapper = mount(GithubAvatar, {
      props: { login: 'chatgpt-codex-connector[bot]', size: 18 },
      global: { plugins: [i18n] },
    })

    await wrapper.find('img').trigger('error')

    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.attributes('role')).toBe('img')
    expect(wrapper.attributes('aria-label')).toContain('chatgpt-codex-connector[bot]')
    expect(wrapper.attributes('style')).toContain('width: 18px')
    expect(wrapper.attributes('style')).toContain('height: 18px')
    expect(wrapper.text()).toBe('C')

    await wrapper.setProps({ avatarUrl: 'https://avatars.githubusercontent.com/in/1144995?v=4' })
    expect(wrapper.find('img').exists()).toBe(true)
  })
})

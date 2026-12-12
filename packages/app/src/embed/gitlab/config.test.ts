import { describe, expect, it } from 'vitest'
import { parseGitlabEmbedConfig, PLACEHOLDERS } from './config'

const valid = { siteOrigin: 'https://review.example.com', gitlabHost: 'gitlab.example.com', gitlabHostname: 'gitlab.example.com' }

describe('parseGitlabEmbedConfig', () => {
  it('returns both origins for rendered values', () => {
    expect(parseGitlabEmbedConfig(valid)).toEqual({ siteOrigin: 'https://review.example.com', gitlabOrigin: 'https://gitlab.example.com' })
  })

  it('keeps a port on either side', () => {
    expect(parseGitlabEmbedConfig({ siteOrigin: 'https://review.example.com:8443', gitlabHost: 'gitlab.example.com:8080', gitlabHostname: 'gitlab.example.com' }))
      .toEqual({ siteOrigin: 'https://review.example.com:8443', gitlabOrigin: 'https://gitlab.example.com:8080' })
  })

  it('refuses a template nobody rendered', () => {
    expect(parseGitlabEmbedConfig(PLACEHOLDERS)).toBeUndefined()
  })

  it.each([
    ['a plain-HTTP site', { siteOrigin: 'http://review.example.com' }],
    ['a site with a path', { siteOrigin: 'https://review.example.com/review' }],
    ['a site with a trailing slash', { siteOrigin: 'https://review.example.com/' }],
    ['a quote in the site', { siteOrigin: 'https://review.example.com\'' }],
    ['a GitLab host with a scheme', { gitlabHost: 'https://gitlab.example.com' }],
    ['a GitLab host with a path', { gitlabHost: 'gitlab.example.com/gitlab' }],
    ['a hostname that is not the host\'s', { gitlabHostname: 'other.example.com' }],
    ['an empty GitLab host', { gitlabHost: '', gitlabHostname: '' }],
  ])('refuses %s', (_, override) => {
    expect(parseGitlabEmbedConfig({ ...valid, ...override })).toBeUndefined()
  })

  it('refuses a site served from the GitLab origin itself', () => {
    expect(parseGitlabEmbedConfig({ siteOrigin: 'https://gitlab.example.com', gitlabHost: 'gitlab.example.com', gitlabHostname: 'gitlab.example.com' })).toBeUndefined()
    expect(parseGitlabEmbedConfig({ siteOrigin: 'https://gitlab.example.com:443', gitlabHost: 'gitlab.example.com', gitlabHostname: 'gitlab.example.com' })).toBeUndefined()
  })

  it('accepts the same host on another port, which is another origin', () => {
    expect(parseGitlabEmbedConfig({ siteOrigin: 'https://gitlab.example.com:8443', gitlabHost: 'gitlab.example.com', gitlabHostname: 'gitlab.example.com' }))
      .toEqual({ siteOrigin: 'https://gitlab.example.com:8443', gitlabOrigin: 'https://gitlab.example.com' })
  })
})

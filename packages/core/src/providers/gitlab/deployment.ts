import { SITE_ORIGIN } from '../site-origin'
import { GITLAB_COM } from './url'

/** Accept a DNS name or IPv4 address and an optional HTTPS port, never URL credentials or a path. */
export function gitlabHost(value: string): string {
  const [name = '', port] = value.split(':')
  const validName = name.length <= 253 && name.split('.').every(label =>
    label.length <= 63 && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(label))
  if (!validName || value.includes('\n') || !/^[\w.-]+(?::[1-9]\d{0,4})?$/.test(value) || Number(port) > 65535)
    throw new Error('Expected a hostname with an optional port.')
  const url = new URL(`https://${value}`)
  if (url.hostname !== name.toLowerCase())
    throw new Error('Expected a canonical hostname.')
  return url.host
}

/** Configuration comes only from the build or the deployment, never the browser location. */
export function gitlabSiteOrigin(host: string, value?: string): string | undefined {
  if (!value)
    return host === GITLAB_COM ? SITE_ORIGIN : undefined
  if (!value.startsWith('https://'))
    throw new Error('PR_SITE_ORIGIN must be an HTTPS origin.')
  const origin = `https://${gitlabHost(value.slice(8).replace(/\/$/, ''))}`
  if (host !== GITLAB_COM && origin === SITE_ORIGIN)
    throw new Error('Configure a site for this GitLab instance.')
  return origin
}

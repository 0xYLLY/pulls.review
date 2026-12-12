/**
 * The deployment values the GitLab userscript is rendered with. The built template
 * carries these placeholders verbatim; the deployment serving the script replaces
 * them when it starts. Each one MUST appear only where a value of its own shape is
 * expected, so a rendered value can never become code.
 */
export const PLACEHOLDERS = {
  siteOrigin: '{{PR_SITE_ORIGIN}}',
  gitlabHost: '{{PR_GITLAB_HOST}}',
  gitlabHostname: '{{PR_GITLAB_HOSTNAME}}',
} as const

export type RawGitlabEmbedConfig = Record<keyof typeof PLACEHOLDERS, string>

export interface GitlabEmbedConfig {
  /** Where the review site is served, e.g. `https://review.example.com:8443`. */
  siteOrigin: string
  /** The origin of the one GitLab instance the script runs on, e.g. `https://gitlab.example.com`. */
  gitlabOrigin: string
}

const SITE_ORIGIN = /^https:\/\/[a-z0-9.-]+(?::\d{1,5})?$/i
const GITLAB_HOST = /^[a-z0-9.-]+(?::\d{1,5})?$/i

/**
 * Checks the rendered values and returns them as origins, or `undefined` when the
 * script must do nothing: a placeholder was never filled in, a value has the wrong
 * shape, the hostname disagrees with the host, or the site and GitLab share an origin.
 */
export function parseGitlabEmbedConfig(raw: RawGitlabEmbedConfig): GitlabEmbedConfig | undefined {
  if (!SITE_ORIGIN.test(raw.siteOrigin) || !GITLAB_HOST.test(raw.gitlabHost))
    return undefined
  let site: URL
  let gitlab: URL
  try {
    site = new URL(raw.siteOrigin)
    gitlab = new URL(`https://${raw.gitlabHost}`)
  }
  catch {
    return undefined
  }
  if (gitlab.hostname !== raw.gitlabHostname.toLowerCase())
    return undefined
  // The review runs in its own origin so the GitLab page can't reach its storage or DOM.
  if (site.origin === gitlab.origin)
    return undefined
  return { siteOrigin: site.origin, gitlabOrigin: gitlab.origin }
}

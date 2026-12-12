import { gitlabHost, gitlabSiteOrigin } from '@pulls.review/core/gitlab'

// Only the standalone site may read configuration from its server's HTML.
// In particular a userscript must never trust meta tags in the host page.
const deployment = !import.meta.env.PR_EMBED && !import.meta.env.PR_LOCAL && typeof document !== 'undefined'
  ? document.head.querySelector<HTMLMetaElement>('meta[name="pr-gitlab-host"]')
  : null

export const GITLAB_HOST = gitlabHost(deployment?.content || import.meta.env.PR_GITLAB_HOST)
export const GITLAB_SITE_ORIGIN = gitlabSiteOrigin(GITLAB_HOST, deployment
  ? deployment.dataset.siteOrigin
  : import.meta.env.PR_SITE_ORIGIN)

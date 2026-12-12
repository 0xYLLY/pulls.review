import type { SourceRef } from '../../types/source'

/** The instance assumed when none is named; a ref always carries its host, so two instances never share a key. */
export const GITLAB_COM = 'gitlab.com'

/**
 * What a GitLab URL points at: a diff the app can open, or a project (its merge request
 * list). A merge request's link to one of its commits keeps that commit as `commit`.
 */
export type GitlabLocation
  = | (Extract<SourceRef, { kind: 'gitlab-mr' }> & { commit?: string })
    | Extract<SourceRef, { kind: 'gitlab-compare' | 'gitlab-commit' }>
    | { kind: 'gitlab-project', host: string, project: string }

const SHORTHAND_RE = /^([\w.-]+(?:\/[\w.-]+)+)!(\d+)$/

/**
 * GitLab separates a project's path from its own pages with `/-/`, so namespaces nest
 * to any depth. The path matches lazily: `-` is a legal path character, and a greedy
 * match would take `/-/merge_requests/1` for three more namespaces.
 */
const URL_RE = /^(?:https?:\/\/)?([\w.-]+(?::\d+)?)\/([\w.-]+(?:\/[\w.-]+)+?)(?:\/-\/([^\s?#]*))?\/?(?:\?([^#]*))?(?:#.*)?$/i

/** Compare the HTTPS authority only. Project paths retain their original case. */
function authority(host: string): string {
  return host.toLowerCase().replace(/:443$/, '')
}

/** `undefined` for malformed percent-encoding, which names no ref. */
function decode(text: string): string | undefined {
  try {
    return decodeURIComponent(text)
  }
  catch {
    return undefined
  }
}

/** A query's parameters, decoded without reading `+` as a space: a ref name may hold one. */
function queryParams(query: string): Map<string, string> {
  const params = new Map<string, string>()
  for (const pair of query.split('&')) {
    const eq = pair.indexOf('=')
    const name = decode(eq === -1 ? pair : pair.slice(0, eq))
    const value = eq === -1 ? '' : decode(pair.slice(eq + 1))
    if (name && value !== undefined && !params.has(name))
      params.set(name, value)
  }
  return params
}

/** A compare's two sides, from `compare/base...head` or `compare?from=base&to=head`. */
function compareRange(path: string, params: Map<string, string>): { base: string, head: string } | undefined {
  // A straight (`from..to`) compare is a different diff from the merge-base one the app
  // shows, and one from another project (a fork) names a base this project may not have.
  if (params.get('straight') === 'true' || params.has('from_project_id'))
    return undefined
  const range = path.slice('compare'.length)
  if (range === '' || range === '/') {
    const base = params.get('from')
    const head = params.get('to')
    return base && head ? { base, head } : undefined
  }
  if (!range.startsWith('/'))
    return undefined
  const dots = range.indexOf('...')
  const base = dots > 1 ? decode(range.slice(1, dots)) : undefined
  const head = dots > 1 ? decode(range.slice(dots + 3)) : undefined
  return base && head ? { base, head } : undefined
}

/**
 * A pasted URL on `host` (a merge request, a commit, a compare, a project or one of its
 * pages), or the `group/project!123` shorthand for a merge request there. A URL on any
 * other host is not read; a page the app has no view for opens as its project.
 */
export function parseGitlabUrl(text: string, host = GITLAB_COM): GitlabLocation | undefined {
  const shorthand = SHORTHAND_RE.exec(text.trim())
  if (shorthand)
    return { kind: 'gitlab-mr', host, project: shorthand[1]!, iid: shorthand[2]! }

  const match = URL_RE.exec(text.trim())
  if (!match || authority(match[1]!) !== authority(host))
    return undefined
  const [, , project = '', page = '', query = ''] = match
  const params = queryParams(query)

  const mergeRequest = /^merge_requests\/(\d+)(?:\/|$)/.exec(page)
  if (mergeRequest) {
    const commit = params.get('commit_id')
    return { kind: 'gitlab-mr', host, project, iid: mergeRequest[1]!, ...(commit ? { commit } : {}) }
  }

  const commit = /^commit\/([^/]+)/.exec(page)?.[1]
  const sha = commit === undefined ? undefined : decode(commit)
  if (sha)
    return { kind: 'gitlab-commit', host, project, sha }

  const range = page === 'compare' || page.startsWith('compare/') ? compareRange(page, params) : undefined
  if (range)
    return { kind: 'gitlab-compare', host, project, ...range }

  return { kind: 'gitlab-project', host, project }
}

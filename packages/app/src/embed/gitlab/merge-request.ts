export interface PageMergeRequest {
  /** The full project path, every namespace included: `group/subgroup/project`. */
  project: string
  iid: string
}

const MERGE_REQUEST_PATH = /^\/((?:[\w.-]+\/)+[\w.-]+)\/-\/merge_requests\/(\d+)(?:\/(?:diffs|commits|pipelines))?\/?$/

/**
 * The merge request a GitLab page shows, from its pathname: its overview and every
 * tab under it (`/diffs`, `/commits`, `/pipelines`). Any other page, such as `/edit`, gives `undefined`.
 */
export function parseMergeRequestPath(pathname: string): PageMergeRequest | undefined {
  const match = pathname.match(MERGE_REQUEST_PATH)
  if (!match)
    return undefined
  const project = match[1]!
  // `-` separates a project path from its pages; it is never a namespace.
  if (project.split('/').includes('-'))
    return undefined
  return { project, iid: match[2]! }
}

/** The review site's page for a merge request (the app's `/gl/...` route). */
export function reviewUrl(siteOrigin: string, mr: PageMergeRequest): string {
  return `${siteOrigin}/gl/${mr.project}/-/merge_requests/${mr.iid}`
}

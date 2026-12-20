import type { GitlabClient } from './client'
import { encodeProject, GitlabApiError } from './client'

/** A merge request by its project's full path and its project-scoped number. */
export interface MergeRequestRef { project: string, iid: string }

export interface GitlabUserJson {
  username: string
  name?: string
  avatar_url: string | null
}

export interface GitlabMergeRequestJson {
  title: string
  description: string | null
  state: 'opened' | 'closed' | 'locked' | 'merged'
  draft: boolean
  author: GitlabUserJson | null
  source_branch: string
  target_branch: string
  /** The head commit; `null` until GitLab has prepared the diff. */
  sha: string | null
  /** The three commits the current diff version compares; `null` until GitLab has prepared the diff. */
  diff_refs: { base_sha: string, start_sha: string, head_sha: string } | null
  web_url: string
  created_at: string
  updated_at: string
  /** A count as text; it ends in `+` when GitLab stopped storing files at its limit. */
  changes_count: string | null
}

export interface GitlabDiffJson {
  old_path: string
  new_path: string
  new_file: boolean
  renamed_file: boolean
  deleted_file: boolean
  /** Hunks only, without the `diff --git` preamble; empty when GitLab left the patch out. */
  diff: string
  /** The patch was left out for being large; the raw diff still has it. */
  collapsed?: boolean
  /** The patch is over GitLab's per-file limit. */
  too_large?: boolean
}

/** A commit as the merge request commits, repository commits and compare endpoints list it. */
export interface GitlabCommitJson {
  id: string
  message: string
  /** The author's display name, not a username. */
  author_name?: string
  authored_date?: string
}

/** One commit read on its own. */
export interface GitlabSingleCommitJson extends GitlabCommitJson {
  short_id: string
  title: string
  /** The first is the parent the commit's diff is against; empty for a root commit. */
  parent_ids: string[]
  web_url: string
}

export interface GitlabCompareJson {
  /** The head commit; `null` when there is none to compare. */
  commit: GitlabCommitJson | null
  /** Oldest first. */
  commits: GitlabCommitJson[]
  diffs: GitlabDiffJson[]
  /** GitLab stopped at its size or time limit, and `diffs` may be missing files. */
  compare_timeout: boolean
  compare_same_ref: boolean
  web_url: string
}

export function mergeRequestPath({ project, iid }: MergeRequestRef): string {
  return `/projects/${encodeProject(project)}/merge_requests/${iid}`
}

/** The merge request's page on its instance; a note is addressed by a `#note_<id>` fragment on it. */
export function mergeRequestUrl(host: string, { project, iid }: MergeRequestRef): string {
  return `https://${host}/${project}/-/merge_requests/${iid}`
}

export async function fetchMergeRequest(client: GitlabClient, mr: MergeRequestRef, signal?: AbortSignal): Promise<GitlabMergeRequestJson> {
  return (await client.request(mergeRequestPath(mr), { signal })).json()
}

// Some self-managed instances fail with HTTP 500 above 30 on this endpoint alone.
const MR_DIFF_PAGE_SIZE = 30

/** One entry per changed file, up to the instance's file limit (see `GitlabMergeRequestJson.changes_count`). */
export async function fetchMergeRequestDiffs(client: GitlabClient, mr: MergeRequestRef): Promise<GitlabDiffJson[]> {
  const path = `${mergeRequestPath(mr)}/diffs?per_page=${MR_DIFF_PAGE_SIZE}`
  const diffs: GitlabDiffJson[] = []
  const seen = new Set<string>()
  for (let page = 1; ; page++) {
    const response = await client.request(`${path}&page=${page}`)
    const batch: GitlabDiffJson[] = await response.json()
    // A proxy ignoring the page parameter must not loop or duplicate files.
    const paths = JSON.stringify(batch.map(file => [file.old_path, file.new_path]))
    if (seen.has(paths))
      throw new Error('GitLab returned a repeated merge request diff page')
    seen.add(paths)
    diffs.push(...batch)

    // An empty header explicitly ends the listing. When the header is hidden,
    // probe after every full page, including an exact multiple of the page size.
    const next = response.headers.get('x-next-page')
    if (next === '' || (next === null && batch.length < MR_DIFF_PAGE_SIZE))
      return diffs
    if (next !== null && next !== String(page + 1))
      throw new Error('GitLab returned an invalid next merge request diff page')
  }
}

/** Newest first, as GitLab lists them. */
export function fetchMergeRequestCommits(client: GitlabClient, mr: MergeRequestRef): Promise<GitlabCommitJson[]> {
  return client.paginate(`${mergeRequestPath(mr)}/commits`)
}

/**
 * The whole merge request as git diff text, which carries what the diffs listing
 * lacks: blob shas, binary markers and the patches the listing collapsed.
 * `undefined` on an instance that predates the endpoint (404).
 */
export async function fetchRawDiff(client: GitlabClient, mr: MergeRequestRef): Promise<string | undefined> {
  try {
    return await (await client.request(`${mergeRequestPath(mr)}/raw_diffs`)).text()
  }
  catch (err) {
    if (err instanceof GitlabApiError && err.status === 404)
      return undefined
    throw err
  }
}

function repositoryPath(project: string): string {
  return `/projects/${encodeProject(project)}/repository`
}

/** `sha` may be a full or short sha, a branch or a tag; the answer names the commit it resolves to now. */
export async function fetchCommit(client: GitlabClient, project: string, sha: string): Promise<GitlabSingleCommitJson> {
  return (await client.request(`${repositoryPath(project)}/commits/${encodeURIComponent(sha)}`)).json()
}

/** A commit's changed files against its first parent, up to the instance's file limit. */
export function fetchCommitDiffs(client: GitlabClient, project: string, sha: string): Promise<GitlabDiffJson[]> {
  return client.paginate(`${repositoryPath(project)}/commits/${encodeURIComponent(sha)}/diff`)
}

/** What `head` adds since it forked from `base` (`straight=false` compares against their merge base). */
export async function fetchCompare(client: GitlabClient, project: string, base: string, head: string): Promise<GitlabCompareJson> {
  return (await client.request(`${repositoryPath(project)}/compare?from=${encodeURIComponent(base)}&to=${encodeURIComponent(head)}&straight=false`)).json()
}

/** The commit `head` forked from `base` at. */
export async function fetchMergeBase(client: GitlabClient, project: string, base: string, head: string): Promise<string> {
  const refs = [base, head].map(ref => `refs%5B%5D=${encodeURIComponent(ref)}`).join('&')
  const commit: GitlabCommitJson = await (await client.request(`${repositoryPath(project)}/merge_base?${refs}`)).json()
  return commit.id
}

/**
 * A file's full raw content at a commit, branch or tag. `undefined` means the file
 * doesn't exist there - expected for the base side of an added file, or the head
 * side of a removed one - not an error.
 */
export async function fetchFileContentAtRef(client: GitlabClient, project: string, path: string, ref: string): Promise<string | undefined> {
  try {
    return await (await client.request(`/projects/${encodeProject(project)}/repository/files/${encodeURIComponent(path)}/raw?ref=${encodeURIComponent(ref)}`)).text()
  }
  catch (err) {
    if (err instanceof GitlabApiError && err.status === 404)
      return undefined
    throw err
  }
}

import type { DiffsPayload } from '../../types/diff'
import type { Credentials, DiffSource, SourceRef } from '../../types/source'
import type { MergeRequestRef } from './api'
import type { DiffVersion } from './position'
import type { GitlabTokenMeta } from './token-meta'
import { diagnostics } from '../../diagnostics'
import { serializeRef } from '../../types/source'
import { fetchFileContentAtRef, fetchMergeRequest, fetchMergeRequestCommits, fetchMergeRequestDiffs, fetchRawDiff } from './api'
import { createGitlabClient } from './client'
import { normalizeMergeRequest } from './normalize'
import { createGitlabCommitSource, createGitlabCompareSource } from './refs'
import { createGitlabReviewsApi } from './reviews'
import { createGitlabSharingApi } from './sharing'
import { fetchGitlabTokenMeta } from './token-meta'

export interface GitlabSourceOptions {
  siteOrigin?: string
  /** Looks up who a token is; the app passes a cached lookup so a page load costs no `/user` call. */
  tokenMeta?: (host: string, token: string) => Promise<Pick<GitlabTokenMeta, 'login' | 'scopes'> | undefined>
}

/** Every write needs `api`. A token that won't list its scopes starts optimistic. */
function scopesAllowWrite(scopes: string[]): boolean {
  return scopes.length === 0 || scopes.includes('api')
}

/** A GitLab merge request offers every capability a source can. */
export type GitlabMergeRequestSource = DiffSource & Required<Pick<DiffSource, 'fingerprint' | 'loadFile' | 'viewer' | 'reviews' | 'sharing'>>

export function createGitlabMergeRequestSource({ host, project, iid }: { host: string, project: string, iid: string }, credentials?: Credentials, { tokenMeta = fetchGitlabTokenMeta, siteOrigin }: GitlabSourceOptions = {}): GitlabMergeRequestSource {
  const client = createGitlabClient(host, credentials)
  const mr: MergeRequestRef = { project, iid }
  const key = serializeRef({ kind: 'gitlab-mr', host, project, iid })
  let displayed: DiffsPayload | undefined
  let latest: DiffsPayload | undefined

  async function fetch(): Promise<DiffsPayload> {
    // These endpoints follow the moving MR. Bracket all pages with revision reads
    // so a push or retarget cannot label older patches with a newer approval SHA.
    const details = await fetchMergeRequest(client, mr)
    const [diffs, commits, rawDiff] = await Promise.all([
      fetchMergeRequestDiffs(client, mr),
      fetchMergeRequestCommits(client, mr),
      fetchRawDiff(client, mr),
    ])
    const current = await fetchMergeRequest(client, mr)
    const before = details.diff_refs
    const after = current.diff_refs
    if (details.sha !== current.sha || (before && details.sha && before.head_sha !== details.sha)
      || before?.head_sha !== after?.head_sha || before?.base_sha !== after?.base_sha
      || before?.start_sha !== after?.start_sha) {
      throw diagnostics.diffOutdated()
    }
    latest = await normalizeMergeRequest(host, mr, details, diffs, commits, rawDiff)
    return latest
  }

  /**
   * The view may hold a diff this source never fetched (it came from the cache), and
   * the merge request may have moved since. A comment is only placed on the version
   * the reviewer is looking at.
   */
  async function versionAt(headSha: string, signal?: AbortSignal): Promise<DiffVersion> {
    // Standalone API callers can fetch on demand. Never reconstruct a displayed
    // diff from the current MR, even when an older cache lacks the start SHA.
    const diff = displayed ?? latest ?? await fetch()
    const baseSha = diff.base?.sha
    const { startSha, files } = diff
    if (!baseSha || !startSha || !headSha || diff.head?.sha !== headSha)
      throw diagnostics.diffOutdated()
    const { diff_refs, sha } = await fetchMergeRequest(client, mr, signal)
    if (!diff_refs || (sha && sha !== headSha) || diff_refs.head_sha !== headSha
      || diff_refs.base_sha !== baseSha || diff_refs.start_sha !== startSha) {
      throw diagnostics.diffOutdated()
    }
    return { baseSha, startSha, headSha, files }
  }

  return {
    key: async () => key,
    fetch,
    onDisplay: (diff) => { displayed = diff },
    async fingerprint() {
      const { diff_refs, sha } = await fetchMergeRequest(client, mr)
      return diff_refs?.head_sha ?? sha ?? ''
    },
    loadFile: (path, sha) => fetchFileContentAtRef(client, project, path, sha),
    onCredentialsChange: invalidate => credentials?.onGitlabTokenChange?.(host, invalidate),
    async viewer() {
      const token = await client.token()
      const meta = token ? await tokenMeta(host, token) : undefined
      return meta && { login: meta.login, canWrite: scopesAllowWrite(meta.scopes) }
    },
    reviews: createGitlabReviewsApi(client, mr, versionAt, () => displayed),
    sharing: createGitlabSharingApi(client, mr, siteOrigin),
    auth: 'gitlab-token',
  }
}

/** Every ref kind GitLab serves. */
export type GitlabRef = Extract<SourceRef, { kind: 'gitlab-mr' | 'gitlab-compare' | 'gitlab-commit' }>

export function createGitlabSource(ref: GitlabRef, credentials?: Credentials, options?: GitlabSourceOptions): DiffSource {
  switch (ref.kind) {
    case 'gitlab-mr':
      return createGitlabMergeRequestSource(ref, credentials, options)
    case 'gitlab-compare':
      return createGitlabCompareSource(ref, credentials)
    case 'gitlab-commit':
      return createGitlabCommitSource(ref, credentials)
  }
}

import type { DiffsPayload } from '../../types/diff'
import type { Credentials, DiffSource } from '../../types/source'
import { diagnostics } from '../../diagnostics'
import { isFullSha, serializeRef } from '../../types/source'
import { fetchCommit, fetchCommitDiffs, fetchCompare, fetchFileContentAtRef, fetchMergeBase } from './api'
import { createGitlabClient, GitlabApiError } from './client'
import { normalizeGitlabFile, toGitlabCommit } from './normalize'

interface ProjectRef { host: string, project: string }

/**
 * One commit against its first parent. A full sha never changes, so it has no staleness
 * check; any other name (a short sha, branch or tag) is resolved on every fetch and
 * checked for having moved.
 */
export function createGitlabCommitSource({ host, project, sha }: ProjectRef & { sha: string }, credentials?: Credentials): DiffSource {
  const client = createGitlabClient(host, credentials)
  const ref = { kind: 'gitlab-commit', host, project, sha } as const
  const key = serializeRef(ref)
  const resolve = async () => (await fetchCommit(client, project, sha)).id
  return {
    key: async () => key,
    async fetch(): Promise<DiffsPayload> {
      // The files are read for the commit the name resolved to, so both halves describe one commit.
      const commit = await fetchCommit(client, project, sha)
      const diffs = await fetchCommitDiffs(client, project, commit.id)
      const [subject = '', ...body] = commit.message.split('\n')
      const parent = commit.parent_ids[0]
      return {
        ref,
        title: subject || commit.title,
        label: commit.short_id,
        description: body.join('\n').trim(),
        url: commit.web_url,
        author: commit.author_name ? { name: commit.author_name } : undefined,
        createdAt: commit.authored_date,
        base: parent ? { sha: parent, ref: parent.slice(0, commit.short_id.length) } : undefined,
        head: { sha: commit.id, ref: commit.short_id },
        commits: [toGitlabCommit(commit)],
        files: await Promise.all(diffs.map(diff => normalizeGitlabFile(diff, undefined, `${parent ?? ''}..${commit.id}`))),
      }
    },
    ...(isFullSha(sha) ? {} : { fingerprint: resolve }),
    loadFile: (path, fileSha) => fetchFileContentAtRef(client, project, path, fileSha),
    auth: 'gitlab-token',
  }
}

/**
 * What `head` adds since it forked from `base`, the diff GitLab shows at
 * `/-/compare/base...head`. Both ends are resolved to commits first, so the files,
 * commits and shas describe the same two commits even if a branch moves mid-load.
 * Fingerprinted by its head. A full-sha head never moves, but a branch base can (merging
 * the topic into it empties the diff), so the fingerprint stays, refreshable by hand,
 * unless both ends are full shas.
 */
export function createGitlabCompareSource({ host, project, base, head }: ProjectRef & { base: string, head: string }, credentials?: Credentials): DiffSource {
  const client = createGitlabClient(host, credentials)
  const ref = { kind: 'gitlab-compare', host, project, base, head } as const
  const key = serializeRef(ref)
  const resolve = async (name: string) => isFullSha(name) ? name : (await fetchCommit(client, project, name)).id
  return {
    key: async () => key,
    async fetch(): Promise<DiffsPayload> {
      const [baseSha, headSha] = await Promise.all([resolve(base), resolve(head)])
      const [mergeBase, compare] = await Promise.all([
        fetchMergeBase(client, project, baseSha, headSha),
        fetchCompare(client, project, baseSha, headSha),
      ])
      return {
        ref,
        title: `${base}...${head}`,
        url: compare.web_url,
        base: { sha: mergeBase, ref: base },
        head: { sha: headSha, ref: head },
        commits: compare.commits.map(toGitlabCommit),
        files: await Promise.all(compare.diffs.map(diff => normalizeGitlabFile(diff, undefined, `${mergeBase}..${headSha}`))),
        incomplete: compare.compare_timeout ? true : undefined,
      }
    },
    ...(isFullSha(base) && isFullSha(head) ? {} : { fingerprint: () => resolve(head) }),
    loadFile: (path, sha) => fetchFileContentAtRef(client, project, path, sha),
    auth: 'gitlab-token',
  }
}

/**
 * What a merge request's head adds since `baseline`, a head the viewer marked as
 * reviewed: a compare of two full shas. It is only that when `baseline` is still in the
 * head's history. After a rebase or force push the compare would mix in the target
 * branch's changes, so it fails with `reviewBaselineRewritten` instead; a baseline
 * GitLab no longer has fails with `reviewBaselineUnavailable`.
 *
 * Cached apart from the plain compare of the same two shas: a cache hit skips `fetch`,
 * so sharing that entry would show an unchecked compare as changes since review.
 */
export function createGitlabReviewDeltaSource({ host, project, baseline, head }: ProjectRef & { baseline: string, head: string }, credentials?: Credentials): DiffSource {
  const compare = createGitlabCompareSource({ host, project, base: baseline, head }, credentials)
  return {
    ...compare,
    key: async () => `since-review:${await compare.key()}`,
    async fetch() {
      let payload: DiffsPayload
      try {
        payload = await compare.fetch()
      }
      catch (err) {
        // GitLab answers an unknown commit with 404 (compare) or 400 (merge base).
        if (err instanceof GitlabApiError && (err.status === 404 || err.status === 400))
          throw diagnostics.reviewBaselineUnavailable({ sha: baseline })
        throw err
      }
      if (payload.base?.sha !== baseline)
        throw diagnostics.reviewBaselineRewritten({ sha: baseline })
      // Both ends are commits, not branches: named by short sha, as GitLab writes them.
      const [from, to] = [baseline, head].map(sha => sha.slice(0, 8))
      return { ...payload, title: `${from}...${to}`, base: { sha: baseline, ref: from }, head: { sha: head, ref: to } }
    },
  }
}

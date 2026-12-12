import type { Credentials, DiffSource, RepositoryRef } from '@pulls.review/core/types'
import type { RoutableRef } from './source-routes'
import type { PullRequestListSource } from './stores/pull-request-list-store'
import { createGithubClient, createGithubSource, fetchOpenPullRequests } from '@pulls.review/core/github'
import { createGitlabClient, createGitlabReviewDeltaSource, createGitlabSource, fetchOpenMergeRequests } from '@pulls.review/core/gitlab'
import { resolveStoredTokenMeta } from './composables/useGithubTokenMeta'
import { resolveStoredGitlabTokenMeta } from './composables/useGitlabTokenMeta'
import { GITLAB_HOST, GITLAB_SITE_ORIGIN } from './gitlab-host'
import { repositoryName } from './source-routes'

/**
 * The only module that picks a host's provider for a ref. Pages build their stores
 * from what it returns, so nothing downstream asks which host it is talking to.
 */

/** The live source behind a routable ref, looking tokens up through this browser's meta cache. */
export function createSourceForRef(ref: RoutableRef, credentials: Credentials): DiffSource {
  switch (ref.kind) {
    case 'gitlab-mr':
    case 'gitlab-compare':
    case 'gitlab-commit':
      return createGitlabSource(ref, credentials, {
        siteOrigin: ref.host === GITLAB_HOST ? GITLAB_SITE_ORIGIN : undefined,
        tokenMeta: (_host, token) => resolveStoredGitlabTokenMeta(token),
      })
    default:
      return createGithubSource(ref, credentials, { tokenMeta: resolveStoredTokenMeta })
  }
}

/** Builds the source of one commit of a ref's repository; `undefined` where the host has no commit source. */
export function commitSourceForRef(ref: RoutableRef, credentials: Credentials): ((sha: string) => DiffSource) | undefined {
  switch (ref.kind) {
    case 'gitlab-mr':
    case 'gitlab-compare':
    case 'gitlab-commit':
      return sha => createSourceForRef({ kind: 'gitlab-commit', host: ref.host, project: ref.project, sha }, credentials)
    default:
      return sha => createSourceForRef({ kind: 'github-commit', owner: ref.owner, repo: ref.repo, sha }, credentials)
  }
}

/**
 * Builds the source of what a diff's head added since a head the viewer marked as
 * reviewed; `undefined` for a ref with no reviewed baseline (only a merge request has one).
 */
export function reviewDeltaSourceForRef(ref: RoutableRef, credentials: Credentials): ((baseline: string, head: string) => DiffSource) | undefined {
  if (ref.kind !== 'gitlab-mr')
    return undefined
  return (baseline, head) => createGitlabReviewDeltaSource({ host: ref.host, project: ref.project, baseline, head }, credentials)
}

/** A repository's open pull requests, with where its header links to on the host. */
export function createPullRequestListSource(repository: RepositoryRef, credentials: Credentials): PullRequestListSource {
  const { owner, name } = repositoryName(repository)
  if (repository.kind === 'github-repo') {
    const client = createGithubClient(credentials)
    return {
      repository,
      ownerUrl: `https://github.com/${owner}`,
      url: `https://github.com/${owner}/${name}/pulls`,
      auth: 'github-token',
      fetchPage: next => fetchOpenPullRequests(client, owner, name, next),
    }
  }
  const client = createGitlabClient(repository.host, credentials)
  return {
    repository,
    ownerUrl: `https://${repository.host}/${owner}`,
    url: `https://${repository.host}/${repository.project}/-/merge_requests`,
    auth: 'gitlab-token',
    fetchPage: next => fetchOpenMergeRequests(client, repository.project, next),
  }
}

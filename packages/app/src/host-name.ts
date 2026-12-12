import type { DiffSource, RepositoryRef } from '@pulls.review/core/types'

/** The host a credential belongs to, as messages name it. A source that takes no credential reads as GitHub's, as it always has. */
export function hostName(auth: DiffSource['auth']): string {
  return auth === 'gitlab-token' ? 'GitLab' : 'GitHub'
}

export function repositoryAuth(repository: RepositoryRef): DiffSource['auth'] {
  return repository.kind === 'gitlab-project' ? 'gitlab-token' : 'github-token'
}

export function requestLabel(repository: RepositoryRef, number: number): string {
  return repository.kind === 'gitlab-project' ? `!${number}` : `#${number}`
}

/** Translate whole sentences so each language can inflect the request name. */
export function reviewKey<Key extends string>(auth: DiffSource['auth'], key: Key): Key | `gitlabReview.${Key}` {
  return auth === 'gitlab-token' ? `gitlabReview.${key}` : key
}

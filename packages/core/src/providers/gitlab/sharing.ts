import type { SharedAnalysis, SharedAnalysisComment } from '../../types/shared-analysis'
import type { SharingApi } from '../../types/source'
import type { MergeRequestRef } from './api'
import type { GitlabClient } from './client'
import { diagnostics } from '../../diagnostics'
import { parseSharedAnalysisBody, renderSharedAnalysisBody } from '../shared-analysis-body'
import { mergeRequestUrl } from './api'
import { GitlabApiError } from './client'
import { gitlabSiteOrigin } from './deployment'
import { createNote, fetchRecentNotes, updateNote } from './review-api'
import { asWrite } from './writes'

/** GitLab caps a note at 1,000,000 characters. */
const MAX_NOTE_LENGTH = 1_000_000

/** A deployment serves exactly one GitLab instance under /gl/. */
export function gitlabSitePath({ project, iid }: MergeRequestRef): string {
  return `/gl/${project}/-/merge_requests/${iid}`
}

export function renderSharedAnalysisNote(host: string, mr: MergeRequestRef, login: string, analysis: SharedAnalysis, origin?: string): string {
  const siteOrigin = gitlabSiteOrigin(host, origin)
  if (!siteOrigin)
    throw diagnostics.gitlabSiteRequired()
  return renderSharedAnalysisBody(analysis, {
    siteOrigin,
    link: `${siteOrigin}${gitlabSitePath(mr)}?from=${encodeURIComponent(login)}`,
    subject: 'merge request',
    maxLength: MAX_NOTE_LENGTH,
  })
}

/**
 * Shared analyses among the merge request's 100 most recently updated notes, newest
 * first - discovery is best-effort and must stay one request. Needs a token.
 */
export async function fetchSharedAnalysisNotes(client: GitlabClient, mr: MergeRequestRef, signal?: AbortSignal): Promise<SharedAnalysisComment[]> {
  const url = mergeRequestUrl(client.host, mr)
  return (await fetchRecentNotes(client, mr, signal)).flatMap((note) => {
    const analysis = parseSharedAnalysisBody(note.body)
    return analysis && note.author
      ? [{ id: note.id, login: note.author.username, url: `${url}#note_${note.id}`, updatedAt: note.updated_at, analysis }]
      : []
  })
}

export function createGitlabSharingApi(client: GitlabClient, mr: MergeRequestRef, siteOrigin?: string): SharingApi {
  const saved = (note: { id: number }) => ({ id: note.id, url: `${mergeRequestUrl(client.host, mr)}#note_${note.id}` })
  return {
    list: signal => fetchSharedAnalysisNotes(client, mr, signal),
    upsert: (login, analysis, remembered, signal) => asWrite(async () => {
      const body = renderSharedAnalysisNote(client.host, mr, login, analysis, siteOrigin)
      if (remembered) {
        try {
          return saved(await updateNote(client, mr, remembered.id, body, signal))
        }
        catch (err) {
          // The remembered note was deleted on GitLab - fall through to the scan.
          if (!(err instanceof GitlabApiError && err.status === 404))
            throw err
        }
      }
      const existing = (await fetchSharedAnalysisNotes(client, mr, signal)).find(entry => entry.login === login)
      return saved(existing
        ? await updateNote(client, mr, existing.id, body, signal)
        : await createNote(client, mr, body, signal))
    }),
  }
}

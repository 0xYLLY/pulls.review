import type { GitlabUserJson, MergeRequestRef } from './api'
import type { GitlabClient } from './client'
import type { GitlabPositionJson } from './position'
import { diagnostics } from '../../diagnostics'
import { mergeRequestPath } from './api'
import { GitlabApiError } from './client'

export interface GitlabNoteJson {
  id: number
  /** `DiffNote` on a diff line; `DiscussionNote` or `null` on the merge request itself. */
  type: string | null
  body: string
  author: GitlabUserJson | null
  created_at: string
  updated_at: string
  /** Written by GitLab to record an event (a push, a label change), not by a person. */
  system: boolean
  resolvable?: boolean
  resolved?: boolean
  position?: GitlabPositionJson
}

export interface GitlabDiscussionJson {
  id: string
  notes: GitlabNoteJson[]
}

export interface GitlabApprovalsJson {
  approved_by: { user: GitlabUserJson & { id: number }, approved_at?: string }[]
}

/** Needs a token even on a public project. */
export function fetchDiscussions(client: GitlabClient, mr: MergeRequestRef, signal?: AbortSignal): Promise<GitlabDiscussionJson[]> {
  return client.paginate(`${mergeRequestPath(mr)}/discussions`, signal)
}

export async function fetchApprovals(client: GitlabClient, mr: MergeRequestRef, signal?: AbortSignal): Promise<GitlabApprovalsJson> {
  return (await client.request(`${mergeRequestPath(mr)}/approvals`, { signal })).json()
}

/** Starts a thread on a diff line. */
export async function createDiffDiscussion(client: GitlabClient, mr: MergeRequestRef, body: string, position: GitlabPositionJson, signal?: AbortSignal): Promise<void> {
  await client.request(`${mergeRequestPath(mr)}/discussions`, { signal, method: 'POST', body: { body, position } })
}

export async function replyToDiscussion(client: GitlabClient, mr: MergeRequestRef, discussionId: string, body: string, signal?: AbortSignal): Promise<void> {
  await client.request(`${mergeRequestPath(mr)}/discussions/${discussionId}/notes`, { signal, method: 'POST', body: { body } })
}

export async function setDiscussionResolved(client: GitlabClient, mr: MergeRequestRef, discussionId: string, resolved: boolean, signal?: AbortSignal): Promise<void> {
  await client.request(`${mergeRequestPath(mr)}/discussions/${discussionId}`, { signal, method: 'PUT', body: { resolved } })
}

/** Newest activity first, one page: enough to find a note without walking a long history. */
export async function fetchRecentNotes(client: GitlabClient, mr: MergeRequestRef, signal?: AbortSignal): Promise<GitlabNoteJson[]> {
  return (await client.request(`${mergeRequestPath(mr)}/notes?order_by=updated_at&sort=desc&per_page=100`, { signal })).json()
}

/** A comment on the merge request as a whole. */
export async function createNote(client: GitlabClient, mr: MergeRequestRef, body: string, signal?: AbortSignal): Promise<GitlabNoteJson> {
  return (await client.request(`${mergeRequestPath(mr)}/notes`, { signal, method: 'POST', body: { body } })).json()
}

export async function updateNote(client: GitlabClient, mr: MergeRequestRef, noteId: number, body: string, signal?: AbortSignal): Promise<GitlabNoteJson> {
  return (await client.request(`${mergeRequestPath(mr)}/notes/${noteId}`, { signal, method: 'PUT', body: { body } })).json()
}

export async function deleteNote(client: GitlabClient, mr: MergeRequestRef, noteId: number, signal?: AbortSignal): Promise<void> {
  await client.request(`${mergeRequestPath(mr)}/notes/${noteId}`, { signal, method: 'DELETE' })
}

/**
 * Approves `sha` only: GitLab answers 409 once the merge request's head has moved past it,
 * so commits pushed after the reviewer loaded the diff are never approved unseen.
 * GitLab answers 401 to a valid token whose user may not approve this merge request.
 */
export async function approve(client: GitlabClient, mr: MergeRequestRef, sha: string, signal?: AbortSignal): Promise<void> {
  try {
    await client.request(`${mergeRequestPath(mr)}/approve`, { signal, method: 'POST', body: { sha } })
  }
  catch (err) {
    if (err instanceof GitlabApiError && err.status === 409)
      throw diagnostics.diffOutdated()
    throw err instanceof GitlabApiError && err.status === 401 ? diagnostics.approvalRefused() : err
  }
}

export async function unapprove(client: GitlabClient, mr: MergeRequestRef, signal?: AbortSignal): Promise<void> {
  await client.request(`${mergeRequestPath(mr)}/unapprove`, { signal, method: 'POST' })
}

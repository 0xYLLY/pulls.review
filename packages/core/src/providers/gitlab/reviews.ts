import type { DiffsPayload } from '../../types/diff'
import type { ReviewsApi } from '../../types/source'
import type { MergeRequestRef } from './api'
import type { GitlabClient } from './client'
import type { DiffVersion } from './position'
import { diagnostics } from '../../diagnostics'
import { fetchMergeRequest, mergeRequestUrl } from './api'
import { createDraftsApi } from './drafts'
import { toGitlabPosition } from './position'
import { approve, createDiffDiscussion, createNote, deleteNote, fetchApprovals, fetchDiscussions, replyToDiscussion, setDiscussionResolved, unapprove, updateNote } from './review-api'
import { normalizeReviewData } from './review-normalize'
import { asWrite } from './writes'

/**
 * GitLab has no review object to submit. A comment posts at once, approving is its
 * own action, and a review's summary is a comment on the merge request. Draft notes
 * are private until individually published, independent of approval.
 *
 * `versionAt` returns the diff version whose head is the given sha, and throws when
 * the merge request has moved past it.
 */
export function createGitlabReviewsApi(
  client: GitlabClient,
  mr: MergeRequestRef,
  versionAt: (headSha: string, signal?: AbortSignal) => Promise<DiffVersion>,
  getDisplayed: () => DiffsPayload | undefined,
): ReviewsApi {
  /** The contract replies by root comment id; GitLab replies to the discussion holding it. */
  let discussionIds = new Map<number, string>()

  async function fetch(signal?: AbortSignal) {
    const displayed = getDisplayed()
    const [discussions, approvals, remote] = await Promise.all([
      fetchDiscussions(client, mr, signal),
      fetchApprovals(client, mr, signal),
      displayed ? undefined : fetchMergeRequest(client, mr, signal),
    ])
    signal?.throwIfAborted()
    // A legacy displayed diff can lack refs. Never fill those gaps from a newer MR.
    const data = normalizeReviewData({
      discussions,
      approvals,
      headSha: displayed?.head?.sha ?? remote?.diff_refs?.head_sha ?? remote?.sha ?? '',
      baseSha: displayed?.base?.sha ?? remote?.diff_refs?.base_sha ?? '',
      startSha: displayed?.startSha ?? remote?.diff_refs?.start_sha ?? '',
      url: mergeRequestUrl(client.host, mr),
    })
    if (displayed === getDisplayed())
      discussionIds = new Map(data.threads.map(thread => [thread.rootId, thread.threadId!]))
    return data
  }

  async function discussionOf(rootCommentId: number, signal?: AbortSignal): Promise<string> {
    if (!discussionIds.has(rootCommentId))
      await fetch(signal)
    const id = discussionIds.get(rootCommentId)
    if (!id)
      throw new Error(`No discussion starts with note ${rootCommentId}`)
    return id
  }

  return {
    supports: { pendingReview: false, requestChanges: false },
    drafts: createDraftsApi(client, mr, versionAt),
    fetch,
    addComment: ({ target, body, headSha }, signal) => asWrite(async () =>
      createDiffDiscussion(client, mr, body, await toGitlabPosition(await versionAt(headSha, signal), target), signal)),
    reply: (rootCommentId, body, signal) => asWrite(async () => replyToDiscussion(client, mr, await discussionOf(rootCommentId, signal), body, signal)),
    editComment: (commentId, body, signal) => asWrite(async () => {
      await updateNote(client, mr, commentId, body, signal)
    }),
    deleteComment: (commentId, signal) => asWrite(() => deleteNote(client, mr, commentId, signal)),
    resolveThread: (threadId, signal) => asWrite(() => setDiscussionResolved(client, mr, threadId, true, signal)),
    unresolveThread: (threadId, signal) => asWrite(() => setDiscussionResolved(client, mr, threadId, false, signal)),
    submitReview: (verdict, body, _pendingReview, headSha, signal) => asWrite(async () => {
      // Approving first: a refused approval must not leave its summary behind as a stray comment.
      if (verdict === 'APPROVE') {
        // Without a sha GitLab approves whatever its head is now: refuse rather than approve unseen commits.
        if (!headSha)
          throw diagnostics.approvalNeedsHead()
        await approve(client, mr, headSha, signal)
      }
      if (body.trim())
        await createNote(client, mr, body, signal)
    }),
    // There is no pending review object. Drafts are discarded by id.
    discardPendingReview: async () => {},
    revokeApproval: signal => asWrite(() => unapprove(client, mr, signal)),
  }
}

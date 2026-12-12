import type { CacheRepositories } from '@pulls.review/core/cache'
import type { ReviewData, ReviewDraftTarget, ReviewsApi, ReviewVerdict } from '@pulls.review/core/types'
import type { DiffsStoreReviews } from './types'
import type { WriteAccess } from './write-access'
import { computed, reactive, ref } from 'vue'
import { t } from '../i18n'
import { showReviewComments } from '../state/review-comments'
import { createReviewDraftsStore } from './review-drafts-store'

export interface ReviewsStoreOptions {
  cache: CacheRepositories
  access: WriteAccess
  /** Head sha of the loaded diff - `commit_id` for new comments; unset until the diff loads. */
  getHeadSha: () => string | undefined
  /** PR cache key of the loaded diff, for persisting the SWR snapshot; unset until the diff loads. */
  getCacheKey: () => string | undefined
  /** SWR seed from the PR cache entry, shown until the fresh fetch lands. */
  cachedData?: () => ReviewData | undefined
}

/**
 * The review sub-store behind `DiffsStore.reviews` - same `reactive()` construction as
 * `createDiffsStore`, created by it for a source that has a review lifecycle
 * (`DiffSource.reviews`).
 */
export function createReviewsStore(api: ReviewsApi, opts: ReviewsStoreOptions): DiffsStoreReviews {
  const { write } = opts.access

  const empty: ReviewData = { threads: [], summaries: [], pendingReview: undefined }
  const data = ref<ReviewData>(empty)
  let generation = 0
  const isLoading = ref(false)
  const pendingCommentCount = computed(() =>
    data.value.threads.reduce((count, thread) => count + thread.comments.filter(comment => comment.pending).length, 0))

  async function refetch() {
    const request = generation
    const { signal } = opts.access.session.value
    const fresh = await api.fetch(signal)
    if (signal.aborted || request !== generation)
      return
    data.value = fresh
    const key = opts.getCacheKey()
    if (key)
      await opts.cache.diffs.setReviewData(key, fresh)
  }

  const drafts = api.drafts && createReviewDraftsStore(api.drafts, opts, refetch)

  async function load() {
    const request = ++generation
    const { signal } = opts.access.session.value
    const cached = opts.cachedData?.()
    data.value = cached ?? empty
    isLoading.value = !cached
    try {
      await opts.access.resolve()
      if (signal.aborted || request !== generation)
        return
      await Promise.all([refetch(), drafts?.load()])
    }
    catch {
      // Non-fatal: the diff view renders fine without threads (e.g. rate-limited
      // anonymous fetch); a cached snapshot, when present, stays on screen.
    }
    finally {
      if (!signal.aborted && request === generation)
        isLoading.value = false
    }
  }

  /** Every mutation refetches, so the view always reflects the source. */
  async function mutate(action: (signal: AbortSignal) => Promise<void>) {
    const { signal } = opts.access.session.value
    await write(action)
    if (!signal.aborted)
      await refetch()
  }

  async function addComment(target: ReviewDraftTarget, body: string, mode: 'single' | 'review') {
    const headSha = opts.getHeadSha()
    if (!headSha)
      throw new Error(t('errors.diffNotLoaded'))
    await mutate(signal => api.addComment({ target, body, mode, headSha, pendingReview: data.value.pendingReview }, signal))
  }

  async function discardPendingReview() {
    const pending = data.value.pendingReview
    if (pending)
      await mutate(() => api.discardPendingReview(pending))
  }

  const { revokeApproval, unresolveThread } = api

  async function changeResolution(threadId: string, resolved: boolean) {
    const thread = data.value.threads.find(item => item.threadId === threadId)
    const action = resolved ? api.resolveThread : unresolveThread
    if (!action || !threadId || thread?.resolved !== !resolved || thread.pending)
      throw new Error(t('gitlabReview.unavailable'))
    await mutate(signal => action(threadId, signal))
  }

  return reactive({
    auth: opts.access.auth,
    drafts,
    supports: api.supports,
    threads: computed(() => data.value.threads),
    summaries: computed(() => data.value.summaries),
    pendingReview: computed(() => data.value.pendingReview),
    pendingCommentCount,
    isLoading,
    viewerLogin: opts.access.viewerLogin,
    canWrite: opts.access.canWrite,
    writeBlockedReason: opts.access.writeBlockedReason,
    showThreads: showReviewComments,
    setShowThreads: (value: boolean) => { showReviewComments.value = value },
    load,
    addComment,
    reply: (rootCommentId: number, body: string) => mutate(signal => api.reply(rootCommentId, body, signal)),
    editComment: (commentId: number, body: string) => mutate(signal => api.editComment(commentId, body, signal)),
    deleteComment: (commentId: number) => mutate(signal => api.deleteComment(commentId, signal)),
    resolveThread: (threadId: string) => changeResolution(threadId, true),
    unresolveThread: unresolveThread && ((threadId: string) => changeResolution(threadId, false)),
    submitReview: (verdict: ReviewVerdict, body: string) => mutate(signal => api.submitReview(verdict, body, data.value.pendingReview, opts.getHeadSha(), signal)),
    discardPendingReview,
    revokeApproval: revokeApproval && (() => mutate(revokeApproval)),
  }) as DiffsStoreReviews
}

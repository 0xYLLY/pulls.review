import type { ReviewDraft, ReviewDraftsApi, ReviewDraftTarget } from '@pulls.review/core/types'
import type { ReviewsStoreOptions } from './reviews-store'
import { computed, reactive, ref, watch } from 'vue'
import { t } from '../i18n'

/** Private to this viewer. Drafts never enter the diff cache or a pending GitHub review. */
export function createReviewDraftsStore(api: ReviewDraftsApi, { access, getHeadSha }: ReviewsStoreOptions, refreshReviews: () => Promise<void>) {
  const notes = ref<ReviewDraft[]>([])
  const busy = ref(false)
  const available = ref(false)
  const error = ref<string>()
  let generation = 0

  function reset() {
    generation++
    available.value = false
    notes.value = []
    error.value = undefined
  }

  watch(access.session, () => {
    reset()
    busy.value = false
  }, { flush: 'sync' })

  async function load() {
    reset()
    const request = generation
    const viewer = access.viewerLogin.value
    const { signal } = access.session.value
    if (!viewer || signal.aborted)
      return
    try {
      const fresh = await api.list(signal)
      if (!signal.aborted && request === generation && viewer === access.viewerLogin.value) {
        notes.value = fresh
        available.value = true
      }
    }
    catch {
      if (!signal.aborted && request === generation)
        error.value = t('gitlabReview.loadDraftsFailed')
    }
  }

  function ensureReady() {
    if (!available.value || busy.value)
      throw new Error(t('gitlabReview.unavailable'))
  }

  async function create(target: ReviewDraftTarget, body: string) {
    ensureReady()
    const head = getHeadSha()
    if (!head)
      throw new Error(t('errors.diffNotLoaded'))
    const { signal } = access.session.value
    busy.value = true
    try {
      await access.write(() => api.create(target, body, head, signal))
    }
    finally {
      if (!signal.aborted)
        await load()
      if (!signal.aborted)
        busy.value = false
    }
  }

  async function refreshAfterPublish(signal: AbortSignal) {
    try {
      await refreshReviews()
    }
    catch {
      if (!signal.aborted)
        error.value = t('gitlabReview.refreshFailed')
    }
  }

  async function finish(action: 'publish' | 'discard', selection: ReviewDraft[]) {
    ensureReady()
    const head = getHeadSha()
    if (!selection.length || selection.some(draft => !notes.value.includes(draft))
      || (action === 'publish' && (!head || selection.some(draft => draft.headSha !== head)))) {
      throw new Error(t('gitlabReview.unavailable'))
    }

    busy.value = true
    const { signal } = access.session.value
    let completed = 0
    try {
      for (const draft of selection) {
        signal.throwIfAborted()
        if (action === 'publish' && head !== getHeadSha())
          break
        await access.write(() => action === 'publish' ? api.publish(draft, head!, signal) : api.discard(draft, signal))
        completed++
      }
    }
    finally {
      // The server may already have applied part of the selection. Never replay on failure.
      if (!signal.aborted)
        await load()
      if (!signal.aborted && action === 'publish')
        await refreshAfterPublish(signal)
      if (!signal.aborted) {
        busy.value = false
        if (completed < selection.length)
          error.value = t('gitlabReview.partial', { done: completed, total: selection.length })
      }
    }
  }

  return reactive({ notes, available, busy, error, headSha: computed(getHeadSha), create, finish, load })
}

export type ReviewDraftsStore = ReturnType<typeof createReviewDraftsStore>

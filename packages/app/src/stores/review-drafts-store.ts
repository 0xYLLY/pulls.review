import type { ReviewDraft, ReviewDraftsApi, ReviewDraftTarget } from '@pulls.review/core/types'
import type { ReviewsStoreOptions } from './reviews-store'
import { computed, reactive, ref } from 'vue'
import { t } from '../i18n'

/** Private to this viewer. Drafts never enter the diff cache or a pending GitHub review. */
export function createReviewDraftsStore(api: ReviewDraftsApi, { access, getHeadSha }: ReviewsStoreOptions, refreshReviews: () => Promise<void>) {
  const notes = ref<ReviewDraft[]>([])
  const busy = ref(false)
  const available = ref(false)
  const error = ref<string>()
  let generation = 0

  async function load() {
    const request = ++generation
    available.value = false
    notes.value = []
    error.value = undefined
    const viewer = access.viewerLogin.value
    if (!viewer)
      return
    try {
      const fresh = await api.list()
      if (request === generation && viewer === access.viewerLogin.value) {
        notes.value = fresh
        available.value = true
      }
    }
    catch {
      if (request === generation)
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
    busy.value = true
    try {
      await access.write(() => api.create(target, body, head))
    }
    finally {
      await load()
      busy.value = false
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
    let completed = 0
    try {
      for (const draft of selection) {
        if (action === 'publish' && head !== getHeadSha())
          break
        await access.write(() => action === 'publish' ? api.publish(draft, head!) : api.discard(draft))
        completed++
      }
    }
    finally {
      // The server may already have applied part of the selection. Never replay on failure.
      await load()
      if (action === 'publish') {
        try {
          await refreshReviews()
        }
        catch {
          error.value = t('gitlabReview.refreshFailed')
        }
      }
      busy.value = false
      if (completed < selection.length)
        error.value = t('gitlabReview.partial', { done: completed, total: selection.length })
    }
  }

  return reactive({ notes, available, busy, error, headSha: computed(getHeadSha), create, finish, load })
}

export type ReviewDraftsStore = ReturnType<typeof createReviewDraftsStore>

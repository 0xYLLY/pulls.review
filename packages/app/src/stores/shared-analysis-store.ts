import type { CacheRepositories, PrCacheEntry } from '@pulls.review/core/cache'
import type { DiffsPayload, GroupedResult, SharingApi } from '@pulls.review/core/types'
import type { DiffsStoreShared, SharedAnalysisCandidate } from './types'
import type { WriteAccess } from './write-access'
import { ACTIONS_BOT_LOGIN } from '@pulls.review/core/github'
import { computed, reactive, ref, watch } from 'vue'
import { reviewKey } from '../host-name'
import { t } from '../i18n'
import { localizeError } from '../i18n/core-messages'

export interface SharedAnalysisStoreOptions {
  cache: CacheRepositories
  access: WriteAccess
  getDiff: () => DiffsPayload | undefined
  getCacheKey: () => string | undefined
  getAiResult: () => GroupedResult | undefined
  getAnalyzedHeadSha: () => string | undefined
  /** The viewer's own comment remembered on the PR cache entry, if any. */
  cachedComment: () => PrCacheEntry['sharedComment']
  /** Installs a loaded shared result (with `sharedBy` set) into the diff store and cache. */
  applyResult: (result: GroupedResult) => Promise<void>
}

/**
 * The sub-store behind `DiffsStore.shared`, for a source that can carry shared analyses
 * (`DiffSource.sharing`). `discover` is called by `createDiffsStore` after each diff
 * load; `share`/`load`/`dismiss` by the view.
 */
export function createSharedAnalysisStore(api: SharingApi, opts: SharedAnalysisStoreOptions) {
  const { access } = opts

  const candidates = ref<SharedAnalysisCandidate[]>([])
  const notice = ref<string>()
  const isSharing = ref(false)
  const error = ref<Error>()
  const remembered = ref<PrCacheEntry['sharedComment']>()
  const ownComment = computed(() => {
    const note = remembered.value
    if (!note?.login || note.login !== access.viewerLogin.value)
      return undefined
    return { id: note.id, url: note.url }
  })

  watch(access.session, () => {
    remembered.value = undefined
    isSharing.value = false
    error.value = undefined
    dismiss()
  }, { flush: 'sync' })

  async function apply(candidate: SharedAnalysisCandidate) {
    const { signal } = access.session.value
    await opts.applyResult({ ...candidate.result, sharedBy: candidate.login })
    if (!signal.aborted)
      dismiss()
  }

  async function findShares(from?: string) {
    const { signal } = access.session.value
    try {
      await access.resolve()
    }
    catch {
      return
    }
    if (signal.aborted)
      return
    const viewer = access.viewerLogin.value
    const cached = opts.cachedComment()
    if (viewer && cached?.login === viewer)
      remembered.value ??= cached
    const current = opts.getAiResult()
    if (!from && current)
      return

    let found
    try {
      found = await api.list(signal)
    }
    catch {
      return
    }
    return { viewer, current, found, signal }
  }

  /**
   * Scan only when there is no AI result yet or the caller requested a login.
   * A shared result can replace a local one only by explicit selection.
   */
  async function discover(from?: string) {
    const scan = await findShares(from)
    if (!scan || scan.signal.aborted || scan.viewer !== access.viewerLogin.value)
      return
    const { viewer, current, found } = scan
    const own = found.find(comment => comment.login === viewer)
    if (own)
      remembered.value = { login: own.login, id: own.id, url: own.url }

    const headSha = opts.getDiff()?.head?.sha
    const toCandidate = (comment: typeof found[number]): SharedAnalysisCandidate => ({
      login: comment.login,
      url: comment.url,
      result: comment.analysis.result,
      own: comment.login === viewer,
      stale: comment.analysis.headSha !== headSha,
    })

    // Without `from`, the repo's CI analysis stands in for one the viewer has not generated.
    const target = found.find(comment => comment.login === (from ?? ACTIONS_BOT_LOGIN))
    if (target) {
      const hasLocalResult = current !== undefined && current.sharedBy === undefined
      if (hasLocalResult)
        candidates.value = [toCandidate(target)]
      else
        await apply(toCandidate(target))
      return
    }
    if (from)
      notice.value = t(reviewKey(access.auth, 'share.notShared'), { login: from })
    if (!current)
      candidates.value = found.map(toCandidate)
  }

  async function load(login: string) {
    const candidate = candidates.value.find(entry => entry.login === login)
    if (candidate)
      await apply(candidate)
    else
      await discover(login)
  }

  function dismiss() {
    candidates.value = []
    notice.value = undefined
  }

  async function share() {
    const diff = opts.getDiff()
    const result = opts.getAiResult()
    if (!diff || !result || result.sharedBy)
      return
    // Capture the result and its original revision together, before resolving write access.
    const headSha = opts.getAnalyzedHeadSha() ?? diff.head?.sha ?? ''
    const { signal } = access.session.value
    isSharing.value = true
    error.value = undefined
    try {
      const comment = await access.write(async () => {
        const login = access.viewerLogin.value
        if (!login)
          throw new Error(t('errors.noViewer', { provider: access.provider }))
        const saved = await api.upsert(login, { headSha, result }, ownComment.value, signal)
        return { ...saved, login }
      })
      if (signal.aborted || comment.login !== access.viewerLogin.value)
        return
      remembered.value = comment
      const key = opts.getCacheKey()
      if (key)
        await opts.cache.diffs.setSharedComment(key, comment)
    }
    catch (err) {
      if (!signal.aborted)
        error.value = localizeError(err)
    }
    finally {
      if (!signal.aborted)
        isSharing.value = false
    }
  }

  return {
    store: reactive({
      candidates,
      notice,
      viewerLogin: access.viewerLogin,
      canShare: access.canWrite,
      isSharing,
      error,
      ownComment,
      dismiss,
      load,
      share,
    }) as DiffsStoreShared,
    discover,
  }
}

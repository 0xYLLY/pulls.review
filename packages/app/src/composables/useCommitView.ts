import type { Commit, DiffSource } from '@pulls.review/core/types'
import type { DiffsStoreOptions } from '../stores/diffs-store'
import type { DiffsStore } from '../stores/types'
import { computed, effectScope, onScopeDispose, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { t } from '../i18n'
import { createDiffsStore } from '../stores/diffs-store'

/** The head a diff was reviewed up to, and the view of what its head added since. */
export interface ReviewBaselineNav {
  /** The head marked as reviewed up to; `undefined` until the viewer marks one. */
  sha?: string
  /** The diff's head now, which `mark` records. */
  head: string
  /** The sha `?since=` opened from, while the page shows what the head added after it. */
  viewing?: string
  /** Opens what the head added since `sha`. */
  open: () => void
  /** Marks the current head as reviewed up to. */
  mark: () => void
  clear: () => void
}

/** The commits of a diff and which one, if any, is being viewed on its own. */
export interface CommitNav {
  /** Oldest first; empty where commits can't be opened one by one. */
  commits: Commit[]
  selected?: string
  /** `undefined` returns to the whole diff. */
  select: (sha?: string) => void
  /** The host the commits' authors are named on, so an avatar is only looked up where one exists. */
  auth?: DiffSource['auth']
  /** Present where the diff can be read since a head the viewer reviewed. */
  baseline?: ReviewBaselineNav
}

/** What a diff's head added since `baseline`. */
export type ReviewDeltaSourceFactory = (baseline: string, head: string) => DiffSource

/** `store`, except that the fields `over` defines are read from `over`. A getter there stays reactive. */
function overlay(store: DiffsStore, over: Partial<DiffsStore>): DiffsStore {
  return new Proxy(store, { get: (target, key) => Reflect.get(key in over ? over : target, key) })
}

/**
 * Lets a diff with several commits be read one commit at a time: `?commit=<sha>` on the
 * diff's own route opens that commit as its own store, so the parent (and its commit
 * list) stays mounted while the page swaps what it renders. Without `sourceFor` there
 * is no commit to open, so no list either.
 *
 * With `deltaSourceFor`, the viewer can mark the parent's head as reviewed, and
 * `?since=<sha>` opens what the head added after that sha the same way. A commit wins
 * when both are in the query.
 */
export function useCommitView(parent: DiffsStore, sourceFor: ((sha: string) => DiffSource) | undefined, options: DiffsStoreOptions, deltaSourceFor?: ReviewDeltaSourceFactory) {
  const route = useRoute()
  const router = useRouter()

  const selected = computed(() => typeof route.query.commit === 'string' && sourceFor ? route.query.commit : undefined)
  const since = computed(() => typeof route.query.since === 'string' && deltaSourceFor && !selected.value ? route.query.since : undefined)
  const head = computed(() => parent.diff?.head?.sha)

  /** Which diff the page shows instead of the parent's, as a key and the source to load it from. */
  const view = computed(() => {
    if (selected.value)
      return { key: `commit:${selected.value}`, source: () => sourceFor!(selected.value!) }
    // The delta needs the parent's head, so it opens once the parent has loaded.
    if (since.value && head.value)
      return { key: `since:${since.value}..${head.value}`, source: () => deltaSourceFor!(since.value!, head.value!), followsParent: true }
    return undefined
  })

  /**
   * The delta is of the parent's head, so the parent says when it is out of date: a newer
   * head or a force push shows as stale here, and refreshing the parent rebuilds the delta
   * against the new head.
   */
  function followParent(child: DiffsStore): DiffsStore {
    return overlay(child, {
      get isStale() { return parent.isStale },
      get isLoading() { return child.isLoading || parent.isLoading },
      get error() { return parent.error ?? child.error },
      // Retry the failed request. Reloading the cached delta cannot recover a newer head.
      load: () => parent.error ? parent.refresh() : child.load(),
      canRefresh: parent.canRefresh,
      refresh: () => parent.refresh(),
    })
  }

  // Each child store lives in its own scope so swapping views disposes the previous one.
  const childStore = shallowRef<DiffsStore>()
  let scope: ReturnType<typeof effectScope> | undefined
  watch(() => view.value?.key, () => {
    scope?.stop()
    scope = undefined
    childStore.value = undefined
    const next = view.value
    if (next) {
      scope = effectScope()
      const child = scope.run(() => createDiffsStore(next.source(), options))!
      childStore.value = next.followsParent ? followParent(child) : child
      child.load()
    }
  }, { immediate: true })
  onScopeDispose(() => scope?.stop())
  // Another commit is another diff: start reading it from the top.
  watch(() => view.value?.key, () => window.scrollTo({ top: 0 }))

  /**
   * `?since=` on a parent that loaded without a head (GitLab is still preparing its diff):
   * there is nothing to compare yet. The page says so rather than showing the whole diff,
   * and its review actions, under the historical URL. Retrying refetches the parent.
   */
  const headPending = computed(() => !!since.value && !!parent.diff && !head.value)
  const pendingError = computed(() => new Error(t('gitlabHistory.preparing')))
  const pending = overlay(parent, {
    diff: undefined,
    get error() { return parent.error ?? pendingError.value },
    load: () => parent.refresh(),
  })

  const store = computed(() => childStore.value ?? (headPending.value ? pending : parent))

  function select(sha?: string) {
    router.push({ query: { ...route.query, commit: sha, since: undefined } })
  }

  function openSince(sha: string) {
    router.push({ query: { ...route.query, commit: undefined, since: sha } })
  }

  const baseline = computed<ReviewBaselineNav | undefined>(() => {
    const current = head.value
    if (!deltaSourceFor || !current)
      return undefined
    const sha = parent.reviewBaseline
    return {
      sha,
      head: current,
      viewing: since.value,
      open: () => {
        if (sha)
          openSince(sha)
      },
      mark: () => void parent.setReviewBaseline(current),
      clear: () => void parent.setReviewBaseline(undefined),
    }
  })

  const commitNav = computed<CommitNav | undefined>(() => {
    const commits = parent.diff?.commits ?? []
    const browsable = !!sourceFor && commits.length > 1
    if (!browsable && !baseline.value)
      return undefined
    return { commits: browsable ? commits : [], selected: selected.value, select, auth: parent.auth, baseline: baseline.value }
  })

  return {
    store,
    commitNav,
    selected,
    /** The sha `?since=` names, while the page shows (or waits to show) what came after it. */
    since,
    /** Leaves a commit or `?since=` for the whole diff. */
    showAll: () => select(),
    viewKey: computed(() => view.value?.key ?? (headPending.value ? `since:${since.value}` : '')),
  }
}

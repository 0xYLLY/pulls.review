import type { DiffSource, DiffsPayload } from '@pulls.review/core/types'
import { createCacheRepositories } from '@pulls.review/core/cache'
import { mount } from '@vue/test-utils'
import { createStorage } from 'unstorage'
import memoryDriver from 'unstorage/drivers/memory'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { t } from '../i18n'
import { autoRefresh } from '../state/auto-refresh'
import { createDiffsStore } from '../stores/diffs-store'
import { useCommitView } from './useCommitView'

const COMMITS = [{ sha: 'aaa', message: 'one' }, { sha: 'bbb', message: 'two' }]

function source(payload: Omit<DiffsPayload, 'files'>): DiffSource {
  return { key: async () => JSON.stringify(payload.ref), fetch: async () => ({ ...payload, files: [] }) }
}

const parentPayload: Omit<DiffsPayload, 'files'> = { ref: { kind: 'paste', hash: 'parent' }, title: 'parent', head: { sha: 'head', ref: 'feature' }, commits: COMMITS }

const scrollTo = vi.fn()
beforeEach(() => vi.stubGlobal('scrollTo', scrollTo))
afterEach(() => {
  autoRefresh.value = false
  vi.unstubAllGlobals()
  scrollTo.mockReset()
})

interface SetupOptions {
  commitSource?: boolean
  auth?: DiffSource['auth']
  /** Gives the page a review delta source; its diff is titled by the two shas. */
  delta?: boolean
  /** Seeds the parent's reviewed baseline before it loads, cached at head `head`. */
  baseline?: string
  /** The head the parent's host answers with now; `''` while GitLab is still preparing the diff. */
  remoteHead?: string
  /** Fails the full parent fetch without affecting its fingerprint. */
  fetchError?: Error
  /** Lets the parent check that head for staleness. */
  fingerprint?: boolean
}

async function setup(path: string, commits: DiffsPayload['commits'] = COMMITS, { commitSource = true, auth, delta = false, baseline, remoteHead = 'head', fetchError, fingerprint = false }: SetupOptions = {}) {
  const cache = createCacheRepositories(createStorage({ driver: memoryDriver() }))
  const fetched: string[] = []
  const remote = { head: remoteHead, fetchError }
  if (baseline) {
    await cache.diffs.putDiff(JSON.stringify(parentPayload.ref), { ...parentPayload, commits, files: [] }, 'head')
    await cache.diffs.setReviewBaseline(JSON.stringify(parentPayload.ref), baseline)
  }
  let view!: ReturnType<typeof useCommitView>
  const Page = defineComponent({
    setup() {
      const parentSource: DiffSource = {
        key: async () => JSON.stringify(parentPayload.ref),
        fetch: async () => {
          if (remote.fetchError)
            throw remote.fetchError
          return { ...parentPayload, commits, head: { sha: remote.head, ref: 'feature' }, files: [] }
        },
        ...(fingerprint ? { fingerprint: async () => remote.head } : {}),
        auth,
      }
      const parent = createDiffsStore(parentSource, { cache })
      const sourceFor = (sha: string) => {
        fetched.push(sha)
        return source({ ref: { kind: 'paste', hash: sha }, title: `commit ${sha}` })
      }
      const deltaFor = (from: string, to: string) => {
        fetched.push(`${from}..${to}`)
        return source({ ref: { kind: 'paste', hash: `${from}..${to}` }, title: `since ${from}` })
      }
      view = useCommitView(parent, commitSource ? sourceFor : undefined, { cache }, delta ? deltaFor : undefined)
      parent.load()
      return () => h('div')
    },
  })
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/diff', component: Page }] })
  await router.push(path)
  mount(Page, { global: { plugins: [router] } })
  await vi.waitFor(() => expect(view.store.value.diff ?? view.store.value.error).toBeDefined())
  return { view, router, fetched, remote }
}

describe('useCommitView', () => {
  it('shows the whole diff and lists its commits when no commit is selected', async () => {
    const { view } = await setup('/diff')

    expect(view.store.value.diff?.title).toBe('parent')
    expect(view.commitNav.value).toMatchObject({ commits: COMMITS, selected: undefined })
  })

  it('names the host its commits\' authors are on', async () => {
    const { view } = await setup('/diff', COMMITS, { auth: 'gitlab-token' })
    expect(view.commitNav.value?.auth).toBe('gitlab-token')
  })

  it('offers no navigation for a diff with a single commit', async () => {
    const { view } = await setup('/diff', [COMMITS[0]!])
    expect(view.commitNav.value).toBeUndefined()
  })

  it('offers no navigation, and opens no commit, for a diff whose host has no commit source', async () => {
    const { view, fetched } = await setup('/diff?commit=bbb', COMMITS, { commitSource: false })

    expect(view.commitNav.value).toBeUndefined()
    expect(view.store.value.diff?.title).toBe('parent')
    expect(fetched).toEqual([])
  })

  it('opens the commit named by ?commit= as its own diff and returns to the parent on back', async () => {
    const { view, router, fetched } = await setup('/diff?commit=bbb')

    await vi.waitFor(() => expect(view.store.value.diff?.title).toBe('commit bbb'))
    expect(view.commitNav.value?.selected).toBe('bbb')
    expect(fetched).toEqual(['bbb'])

    view.commitNav.value!.select()
    await nextTick()
    await vi.waitFor(() => expect(router.currentRoute.value.query.commit).toBeUndefined())
    await vi.waitFor(() => expect(view.store.value.diff?.title).toBe('parent'))
    expect(scrollTo).toHaveBeenCalledWith({ top: 0 })
  })

  it('selecting a commit pushes it onto the history as a query', async () => {
    const { view, router } = await setup('/diff')

    view.commitNav.value!.select('aaa')
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/diff?commit=aaa'))
    await vi.waitFor(() => expect(view.store.value.diff?.title).toBe('commit aaa'))

    router.back()
    await vi.waitFor(() => expect(view.store.value.diff?.title).toBe('parent'))
  })
})

describe('useCommitView review baseline', () => {
  it('offers no baseline where the diff has no delta source', async () => {
    const { view } = await setup('/diff')
    expect(view.commitNav.value?.baseline).toBeUndefined()
  })

  it('keeps the baseline controls on a diff with a single commit, without a commit list', async () => {
    const { view } = await setup('/diff', [COMMITS[0]!], { delta: true })

    expect(view.commitNav.value).toMatchObject({ commits: [], baseline: { sha: undefined, head: 'head', viewing: undefined } })
  })

  it('marks the current head as reviewed and forgets it again', async () => {
    const { view } = await setup('/diff', COMMITS, { delta: true })

    view.commitNav.value!.baseline!.mark()
    await vi.waitFor(() => expect(view.commitNav.value?.baseline?.sha).toBe('head'))
    view.commitNav.value!.baseline!.clear()
    await vi.waitFor(() => expect(view.commitNav.value?.baseline?.sha).toBeUndefined())
  })

  it('opens what the head added since the baseline, and returns to the whole diff on back', async () => {
    const { view, router, fetched } = await setup('/diff', COMMITS, { delta: true, baseline: 'reviewed' })

    expect(view.commitNav.value?.baseline?.sha).toBe('reviewed')
    view.commitNav.value!.baseline!.open()
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/diff?since=reviewed'))
    await vi.waitFor(() => expect(view.store.value.diff?.title).toBe('since reviewed'))
    expect(fetched).toEqual(['reviewed..head'])
    expect(view.commitNav.value?.baseline?.viewing).toBe('reviewed')
    expect(view.viewKey.value).toBe('since:reviewed..head')

    view.commitNav.value!.select()
    await vi.waitFor(() => expect(router.currentRoute.value.query.since).toBeUndefined())
    await vi.waitFor(() => expect(view.store.value.diff?.title).toBe('parent'))
  })

  it('lets a commit win over ?since=, and selecting a commit leaves the delta', async () => {
    const { view, router, fetched } = await setup('/diff?since=reviewed&commit=aaa', COMMITS, { delta: true })

    await vi.waitFor(() => expect(view.store.value.diff?.title).toBe('commit aaa'))
    expect(fetched).toEqual(['aaa'])

    view.commitNav.value!.select('bbb')
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/diff?commit=bbb'))
  })

  it('shows a newer head of a cached parent as stale while showing changes since review, and rebuilds the delta on refresh', async () => {
    const { view, fetched } = await setup('/diff?since=reviewed', COMMITS, { delta: true, baseline: 'reviewed', fingerprint: true, remoteHead: 'newer' })

    await vi.waitFor(() => expect(view.store.value.diff?.title).toBe('since reviewed'))
    expect(view.viewKey.value).toBe('since:reviewed..head')
    await vi.waitFor(() => expect(view.store.value.isStale).toBe(true))
    expect(view.store.value.canRefresh).toBe(true)

    await view.store.value.refresh()
    await vi.waitFor(() => expect(view.viewKey.value).toBe('since:reviewed..newer'))
    await vi.waitFor(() => expect(view.store.value.diff?.title).toBe('since reviewed'))
    expect(view.store.value.isStale).toBe(false)
    expect(fetched).toEqual(['reviewed..head', 'reviewed..newer'])
  })

  it.each([true, false])('shows a failed parent refresh and retries against the newer head (auto-refresh: %s)', async (automatic) => {
    autoRefresh.value = automatic
    const fetchError = new Error('Refresh failed')
    const { view, fetched, remote } = await setup('/diff?since=reviewed', COMMITS, {
      delta: true,
      baseline: 'reviewed',
      fingerprint: true,
      remoteHead: 'newer',
      fetchError,
    })
    if (!automatic)
      await view.store.value.refresh()

    await vi.waitFor(() => expect(view.store.value.error).toBe(fetchError))
    expect(view.viewKey.value).toBe('since:reviewed..head')

    remote.fetchError = undefined
    await view.store.value.load()
    await vi.waitFor(() => expect(view.viewKey.value).toBe('since:reviewed..newer'))
    await vi.waitFor(() => expect(view.store.value.diff?.title).toBe('since reviewed'))
    expect(view.store.value.error).toBeUndefined()
    expect(fetched).toEqual(['reviewed..head', 'reviewed..newer'])
  })

  it('waits for GitLab to prepare a head rather than showing the whole diff under ?since=, and retries the parent', async () => {
    const { view, fetched, remote } = await setup('/diff?since=reviewed', COMMITS, { delta: true, remoteHead: '' })

    expect(view.store.value.diff).toBeUndefined()
    expect(view.store.value.error?.message).toBe(t('gitlabHistory.preparing'))
    expect(view.since.value).toBe('reviewed')
    expect(fetched).toEqual([])

    remote.head = 'head'
    await view.store.value.load()
    await vi.waitFor(() => expect(view.store.value.diff?.title).toBe('since reviewed'))
    expect(fetched).toEqual(['reviewed..head'])
  })

  it('shows the whole diff of a merge request with no head yet only once the reviewer asks for it', async () => {
    const { view, router } = await setup('/diff?since=reviewed', COMMITS, { delta: true, remoteHead: '' })
    expect(view.store.value.diff).toBeUndefined()

    view.showAll()
    await vi.waitFor(() => expect(router.currentRoute.value.query.since).toBeUndefined())
    await vi.waitFor(() => expect(view.store.value.diff?.title).toBe('parent'))
  })

  it('ignores ?since= where the diff has no delta source', async () => {
    const { view, fetched } = await setup('/diff?since=reviewed')

    expect(view.store.value.diff?.title).toBe('parent')
    expect(fetched).toEqual([])
  })
})

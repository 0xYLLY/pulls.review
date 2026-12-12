import type { DiffSource, DiffsPayload } from '@pulls.review/core/types'
import { createCacheRepositories } from '@pulls.review/core/cache'
import { mount } from '@vue/test-utils'
import { createStorage } from 'unstorage'
import memoryDriver from 'unstorage/drivers/memory'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { createDiffsStore } from '../stores/diffs-store'
import { useCommitView } from './useCommitView'

const COMMITS = [{ sha: 'aaa', message: 'one' }, { sha: 'bbb', message: 'two' }]

function source(payload: Omit<DiffsPayload, 'files'>): DiffSource {
  return { key: async () => JSON.stringify(payload.ref), fetch: async () => ({ ...payload, files: [] }) }
}

const parentPayload: Omit<DiffsPayload, 'files'> = { ref: { kind: 'paste', hash: 'parent' }, title: 'parent', commits: COMMITS }

const scrollTo = vi.fn()
beforeEach(() => vi.stubGlobal('scrollTo', scrollTo))
afterEach(() => {
  vi.unstubAllGlobals()
  scrollTo.mockReset()
})

async function setup(path: string, commits: DiffsPayload['commits'] = COMMITS, { commitSource = true, auth }: { commitSource?: boolean, auth?: DiffSource['auth'] } = {}) {
  const cache = createCacheRepositories(createStorage({ driver: memoryDriver() }))
  const fetched: string[] = []
  let view!: ReturnType<typeof useCommitView>
  const Page = defineComponent({
    setup() {
      const parent = createDiffsStore({ ...source({ ...parentPayload, commits }), auth }, { cache })
      const sourceFor = (sha: string) => {
        fetched.push(sha)
        return source({ ref: { kind: 'paste', hash: sha }, title: `commit ${sha}` })
      }
      view = useCommitView(parent, commitSource ? sourceFor : undefined, { cache })
      parent.load()
      return () => h('div')
    },
  })
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/diff', component: Page }] })
  await router.push(path)
  mount(Page, { global: { plugins: [router] } })
  await vi.waitFor(() => expect(view.store.value.diff).toBeDefined())
  return { view, router, fetched }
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

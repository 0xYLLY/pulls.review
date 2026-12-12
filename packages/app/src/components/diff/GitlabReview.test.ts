import { createCacheRepositories } from '@pulls.review/core/cache'
import { parseSharedAnalysisComment } from '@pulls.review/core/github'
import { createGitlabMergeRequestSource } from '@pulls.review/core/gitlab'
import { flushPromises, mount } from '@vue/test-utils'
import { createStorage } from 'unstorage'
import memoryDriver from 'unstorage/drivers/memory'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { MERGE_REQUEST_API as api, MERGE_REQUEST_REF, MERGE_REQUEST_RESPONSES, MERGE_REQUEST_SHAS } from '../../../test/fixtures/gitlab/merge-request'
import { settingsCredentials } from '../../app-context'
import { i18n } from '../../i18n'
import { settings } from '../../state/settings'
import { createDiffsStore } from '../../stores/diffs-store'
import DiffPrMeta from './DiffPrMeta.vue'
import ReviewSummaries from './ReviewSummaries.vue'

const target = { path: 'src/upload.ts', side: 'additions', line: 2 } as const
const position = { position_type: 'text', ...MERGE_REQUEST_SHAS, new_path: target.path, old_path: target.path, new_line: 2 }
const discussionsPath = '/discussions?per_page=100&page=1'
let wrapper: ReturnType<typeof mount> | undefined

let storeScope: ReturnType<typeof effectScope>
const originalTokens = settings.value.gitlabTokens

function setToken(value: string) {
  settings.value = { ...settings.value, gitlabTokens: { [MERGE_REQUEST_REF.host]: value } }
}

afterEach(() => {
  storeScope?.stop()
  settings.value = { ...settings.value, gitlabTokens: originalTokens }
  wrapper?.unmount()
  vi.unstubAllGlobals()
})

async function setup(scope = 'api', cached?: 'base_sha' | 'start_sha' | 'legacy' | 'current') {
  const responses = structuredClone(MERGE_REQUEST_RESPONSES)
  const discussion = (responses[api + discussionsPath] as { notes: { resolved: boolean, author: { avatar_url: string | null } }[] }[])[1]!
  for (const note of discussion.notes) {
    note.resolved = true
    note.author.avatar_url = null
  }
  const drafts = [1, 2, 3].map(id => ({ id, note: `private note ${id}`, position: { ...position }, resolve_discussion: false }))
  drafts[2]!.position.head_sha = 'old'
  const writes: { path: string, method: string, body: unknown }[] = []
  const failed = new Map<string, number>()
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const path = url.slice(api.length)
    const method = init.method ?? 'GET'
    const body = init.body ? JSON.parse(String(init.body)) : undefined
    if (method !== 'GET')
      writes.push({ path, method, body })
    if (failed.has(path))
      return Response.json({ message: 'denied' }, { status: failed.get(path) })
    if (path === '/draft_notes?per_page=100&page=1')
      return Response.json(drafts)
    if (path.startsWith('/draft_notes/')) {
      const index = drafts.findIndex(note => note.id === Number(path.split('/')[2]))
      if (method === 'GET')
        return Response.json(drafts[index])
      drafts.splice(index, 1)
      return new Response(null, { status: 204 })
    }
    if (method === 'PUT' && path === '/discussions/f00d') {
      for (const note of discussion.notes)
        note.resolved = body.resolved
    }
    if (method !== 'GET')
      return Response.json({ id: writes.length })
    if (!(url in responses))
      throw new Error(`Unexpected request ${path}`)
    return Response.json(responses[url])
  })
  setToken('fixture')
  const source = createGitlabMergeRequestSource(MERGE_REQUEST_REF, settingsCredentials, {
    tokenMeta: async (_, token) => token === 'fixture'
      ? { login: 'bob', scopes: [scope] }
      : { login: 'ada', scopes: [token === 'writable' ? 'api' : 'read_api'] },
  })
  const cache = createCacheRepositories(createStorage({ driver: memoryDriver() }))
  if (cached) {
    const seed = createGitlabMergeRequestSource(MERGE_REQUEST_REF, settingsCredentials)
    const diff = await seed.fetch()
    if (cached === 'legacy')
      delete diff.startSha
    await cache.diffs.putDiff(await seed.key(), diff, diff.head!.sha)
    if (cached === 'base_sha' || cached === 'start_sha') {
      const details = responses[api] as { diff_refs: typeof MERGE_REQUEST_SHAS }
      details.diff_refs[cached] = 'retargeted'
    }
  }
  const snapshot = vi.spyOn(cache.diffs, 'setReviewData')
  storeScope = effectScope()
  const store = storeScope.run(() => createDiffsStore(source, { cache }))!
  await store.load()
  await flushPromises()
  const reviews = store.reviews!
  expect(reviews.threads).toHaveLength(1)
  wrapper = mount(DiffPrMeta, { props: { store }, global: { plugins: [i18n] }, attachTo: document.body })
  return { reviews, drafts, writes, failed, responses, snapshot, cache, store, key: await source.key() }
}

const recentNotes = '/notes?order_by=updated_at&sort=desc&per_page=100'

function advanceHead(responses: typeof MERGE_REQUEST_RESPONSES) {
  const head = 'e'.repeat(40)
  Object.assign(responses[api] as object, { sha: head, diff_refs: { ...MERGE_REQUEST_SHAS, head_sha: head } })
  return head
}

async function setupSharing() {
  const state = await setup()
  await state.cache.diffs.setAnalyzedResult(state.key, 'llm', {
    source: 'llm',
    model: 'fixture',
    generatedAt: '2026-10-02T08:00:00.000Z',
    schemaVersion: 1,
    groups: [],
  }, position.head_sha)
  await state.store.load()
  await flushPromises()
  return { ...state, shared: state.store.shared! }
}

/** Hold the first response even if the session aborts, as a late transport can. */
function pauseResponse(path: string) {
  const original = globalThis.fetch
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let paused = false
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const response = await original(url, init)
    if (!paused && url === api + path) {
      paused = true
      await gate
    }
    return response
  })
  return async () => {
    await flushPromises()
    expect(paused).toBe(true)
    return release
  }
}

function button(label: string) {
  return Array.from(document.body.querySelectorAll('button')).find(item => item.textContent?.trim() === label)
}

async function click(label: string) {
  expect(button(label), label).toBeDefined()
  button(label)!.click()
  await flushPromises()
}

async function select(index: number) {
  document.body.querySelectorAll<HTMLElement>('[role="checkbox"]')[index]!.click()
  await flushPromises()
}

describe('merge request reviews from GitLab REST to the diff header', () => {
  it('keeps a newer discussion in history until the cached diff catches up', async () => {
    const { store, reviews, responses, cache, key } = await setup()
    const head = advanceHead(responses)
    const discussions = responses[api + discussionsPath] as { notes: { position: typeof position }[] }[]
    discussions[1]!.notes[0]!.position.head_sha = head

    await store.load()
    await flushPromises()
    expect(store.isStale).toBe(true)
    expect(store.diff?.head?.sha).toBe(position.head_sha)
    expect(reviews.threads[0]).toMatchObject({ rootId: 2, outdated: true })
    expect(reviews.threads[0]!.line).toBeUndefined()
    expect((await cache.diffs.get(key))?.reviews?.threads[0]?.line).toBeUndefined()

    const delayed = pauseResponse(discussionsPath)
    await store.refresh()
    const release = await delayed()
    expect(store.diff?.head?.sha).toBe(head)
    expect(reviews.threads[0]!.line).toBeUndefined()
    release()
    await flushPromises()
    expect(reviews.threads[0]).toMatchObject({ line: 2, outdated: false })
  })

  it('discards a late discussion response after refresh even when the new request fails', async () => {
    const { store, reviews, responses, failed, cache, key } = await setup()
    const delayed = pauseResponse(discussionsPath)
    await store.load()
    const release = await delayed()
    expect(reviews.threads[0]).toMatchObject({ line: 2, outdated: false })

    const head = advanceHead(responses)
    failed.set(discussionsPath, 403)
    await store.refresh()
    expect(store.diff?.head?.sha).toBe(head)
    expect(reviews.threads[0]).toMatchObject({ rootId: 2, outdated: true })
    expect(reviews.threads[0]!.line).toBeUndefined()
    release()
    await flushPromises()
    expect(reviews.threads[0]!.line).toBeUndefined()
    expect((await cache.diffs.get(key))?.reviews?.threads[0]?.line).toBeUndefined()
    await store.load()
    await flushPromises()
    expect(reviews.threads[0]!.line).toBeUndefined()
  })

  it('clears the private preview and write access immediately on sign-out', async () => {
    const { reviews, writes } = await setup()
    await click('Private drafts (3)')
    await select(0)
    await click('Publish selected')
    expect(document.body.textContent).toContain('private note 1')
    setToken('')
    expect(reviews.viewerLogin).toBeUndefined()
    expect(reviews.canWrite).toBe(false)
    expect(reviews.drafts!.notes).toEqual([])
    await flushPromises()
    expect(document.body.textContent).not.toContain('private note')
    expect(button('Publish selected')).toBeUndefined()
    expect(writes).toEqual([])
  })

  it('ignores a late list from a previous token and rechecks the new permissions', async () => {
    const { reviews, drafts } = await setup()
    const waitForList = pauseResponse('/draft_notes?per_page=100&page=1')
    const pending = reviews.drafts!.load()
    const release = await waitForList()
    drafts.length = 0
    setToken('replacement')
    expect(reviews.drafts!.available).toBe(false)
    expect(reviews.canWrite).toBe(false)
    await flushPromises()
    expect(reviews.viewerLogin).toBe('ada')
    expect(reviews.canWrite).toBe(false)
    expect(reviews.drafts!.available).toBe(true)
    release()
    await pending
    expect(reviews.drafts!.notes).toEqual([])
  })

  it('ignores a draft list returned after the store scope stops', async () => {
    const { reviews } = await setup()
    const waitForList = pauseResponse('/draft_notes?per_page=100&page=1')
    const pending = reviews.drafts!.load()
    const release = await waitForList()
    storeScope.stop()
    release()
    await pending
    expect(reviews.drafts!.notes).toEqual([])
    expect(reviews.drafts!.available).toBe(false)
    expect(reviews.drafts!.error).toBeUndefined()
  })

  it('stops before publishing if credentials change during the draft preflight', async () => {
    const { reviews, writes } = await setup()
    const drafts = reviews.drafts!
    const pending = drafts.finish('publish', drafts.notes.slice(0, 2))
    setToken('replacement')
    await expect(pending).rejects.toThrow()
    await flushPromises()
    expect(writes).toEqual([])
    expect(drafts.busy).toBe(false)
    expect(drafts.error).toBeUndefined()
  })

  it('never posts an immediate comment as the account that replaced its author during the revision check', async () => {
    const { reviews, writes } = await setup()
    const waitForRevision = pauseResponse('')
    const pending = reviews.addComment(target, 'first viewer', 'single')
    const release = await waitForRevision()
    setToken('writable')
    release()
    await expect(pending).rejects.toThrow()
    await flushPromises()
    expect(writes).toEqual([])
    expect(reviews.viewerLogin).toBe('ada')
    expect(reviews.canWrite).toBe(true)
  })

  it('never posts a summary as another account after approval', async () => {
    const { reviews, writes } = await setup()
    const waitForApproval = pauseResponse('/approve')
    const pending = reviews.submitReview('APPROVE', 'first viewer')
    const release = await waitForApproval()
    setToken('writable')
    release()
    await expect(pending).rejects.toThrow()
    await flushPromises()
    expect(writes).toEqual([{ method: 'POST', path: '/approve', body: { sha: position.head_sha } }])
    expect(reviews.canWrite).toBe(true)
  })

  it('aborts draft creation when the view closes during the revision check', async () => {
    const { reviews, writes } = await setup()
    const waitForRevision = pauseResponse('')
    const pending = reviews.drafts!.create(target, 'private')
    const release = await waitForRevision()
    storeScope.stop()
    setToken('writable')
    release()
    await expect(pending).rejects.toThrow()
    expect(writes).toEqual([])
  })

  it('shares the analyzed commit in both the note and payload after a refresh', async () => {
    const { store, shared, responses, writes } = await setupSharing()
    const head = advanceHead(responses)
    await store.refresh()
    await flushPromises()
    expect(store.diff?.head?.sha).toBe(head)
    expect(store.analysisStale).toBe(true)
    await shared.share()
    const { body } = writes[0]!.body as { body: string }
    expect(body).toContain(`head ${position.head_sha.slice(0, 7)}`)
    expect(parseSharedAnalysisComment(body)?.headSha).toBe(position.head_sha)
  })

  it('shares as a new viewer without updating the previous viewer’s note', async () => {
    const { shared, cache, key, store, writes, reviews } = await setupSharing()
    await shared.share()
    expect(shared.ownComment?.id).toBe(1)
    expect((await cache.diffs.get(key))?.sharedComment).toMatchObject({ login: 'bob', id: 1 })
    setToken('writable')
    expect(shared.ownComment).toBeUndefined()
    await flushPromises()
    expect(shared.viewerLogin).toBe('ada')
    expect(shared.ownComment).toBeUndefined()
    await store.load()
    await flushPromises()
    expect(shared.ownComment).toBeUndefined()
    await shared.share()
    expect(writes.map(write => [write.method, write.path])).toEqual([['POST', '/notes'], ['POST', '/notes']])
    expect((await cache.diffs.get(key))?.sharedComment).toMatchObject({ login: 'ada', id: 2 })
    expect(reviews.canWrite).toBe(true)
  })

  it('ignores discovery results from the previous viewer', async () => {
    const { shared, responses, writes } = await setupSharing()
    await shared.share()
    responses[api + recentNotes] = [{
      id: 1,
      author: { username: 'bob' },
      body: (writes[0]!.body as { body: string }).body,
      updated_at: '2026-10-02T08:00:00.000Z',
    }]
    const waitForNotes = pauseResponse(recentNotes)
    const pending = shared.load('bob')
    const release = await waitForNotes()
    setToken('writable')
    release()
    await pending
    await flushPromises()
    expect(shared.ownComment).toBeUndefined()
    expect(shared.candidates).toEqual([])
    expect(shared.notice).toBeUndefined()
  })

  it('cancels a pending share before writing as a different viewer', async () => {
    const { shared, writes } = await setupSharing()
    const waitForNotes = pauseResponse(recentNotes)
    const pending = shared.share()
    const release = await waitForNotes()
    setToken('writable')
    release()
    await pending
    await flushPromises()
    expect(writes).toEqual([])
    expect(shared.error).toBeUndefined()
    expect(shared.canShare).toBe(true)
  })

  it('ignores a late share response after the next viewer has shared', async () => {
    const { shared, cache, key, writes } = await setupSharing()
    const waitForPost = pauseResponse('/notes')
    const pending = shared.share()
    const release = await waitForPost()
    setToken('writable')
    await flushPromises()
    await shared.share()
    release()
    await pending
    expect(writes.map(write => write.method)).toEqual(['POST', 'POST'])
    expect(shared.ownComment?.id).toBe(2)
    expect(shared.error).toBeUndefined()
    expect((await cache.diffs.get(key))?.sharedComment).toMatchObject({ login: 'ada', id: 2 })
  })

  it('uses initials for GitLab authors without avatars in history and summaries', async () => {
    const { reviews } = await setup()
    await click('1 resolved')
    const cards = document.body.querySelectorAll('article header [role="img"]')
    expect(Array.from(cards, card => card.textContent)).toEqual(['B', 'A'])
    expect(document.body.querySelector('article header img')).toBeNull()

    const summaries = mount(ReviewSummaries, {
      props: { summaries: reviews.summaries, auth: reviews.auth },
      global: { plugins: [i18n] },
    })
    await summaries.get('button').trigger('click')
    expect(summaries.get('[role="img"]').text()).toBe('B')
    expect(summaries.find('img').exists()).toBe(false)
    summaries.unmount()
  })

  it('reopens a resolved discussion and reloads the thread', async () => {
    const { reviews, writes } = await setup()
    await click('1 resolved')
    await click('Reopen')
    expect(writes).toEqual([{ path: '/discussions/f00d', method: 'PUT', body: { resolved: false } }])
    expect(reviews.threads[0]!.resolved).toBe(false)
    expect(button('Reopen')).toBeUndefined()
  })

  it('allows reading history but blocks writes even if called directly', async () => {
    const { reviews, writes } = await setup('read_api')
    await click('1 resolved')
    expect(button('Reopen')).toBeUndefined()
    expect(document.body.querySelector('[aria-label="Edit comment"]')).toBeNull()
    await expect(reviews.unresolveThread!('f00d')).rejects.toThrow()
    await expect(reviews.drafts!.create(target, 'private')).rejects.toThrow()
    expect(writes).toEqual([])
  })

  it('keeps drafts out of the diff cache and publishes only confirmed current notes', async () => {
    const { writes, snapshot } = await setup()
    expect(snapshot).toHaveBeenCalled()
    expect(JSON.stringify(snapshot.mock.calls)).not.toContain('private note')
    await click('Private drafts (3)')
    await select(2)
    expect(button('Publish selected')!.disabled).toBe(true)
    await select(2)
    await select(0)
    await click('Publish selected')
    expect(writes).toEqual([])
    expect(document.body.textContent).not.toContain('private note 2')
    await click('Publish selected')
    expect(writes).toEqual([{ path: '/draft_notes/1/publish', method: 'PUT', body: undefined }])
    expect(document.body.textContent).toContain('private note 2')
  })

  it('cancels discard and refuses to delete a draft edited elsewhere', async () => {
    const { drafts, writes } = await setup()
    await click('Private drafts (3)')
    await select(0)
    await click('Discard selected')
    await click('Cancel')
    expect(writes).toEqual([])
    await click('Discard selected')
    drafts[0]!.note = 'revised'
    await click('Discard selected')
    expect(writes).toEqual([])
    expect(document.body.textContent).toContain('revised')
    await select(0)
    await click('Discard selected')
    await click('Discard selected')
    expect(writes).toEqual([{ path: '/draft_notes/1', method: 'DELETE', body: undefined }])
  })

  it('stops after a refused write and reloads what remains', async () => {
    const { reviews, writes, failed } = await setup()
    failed.set('/draft_notes/2/publish', 403)
    await click('Private drafts (3)')
    await select(0)
    await select(1)
    await click('Publish selected')
    await click('Publish selected')
    expect(writes.map(write => write.path)).toEqual(['/draft_notes/1/publish', '/draft_notes/2/publish'])
    expect(document.body.textContent).toContain('Stopped after 1 of 2')
    expect(reviews.drafts!.notes.map(note => note.id)).toEqual([2, 3])
    expect(reviews.canWrite).toBe(false)
  })

  it('separates saving a draft, posting immediately and approving the loaded SHA', async () => {
    const { reviews, writes } = await setup()
    await reviews.drafts!.create(target, 'later')
    await reviews.addComment(target, 'now', 'single')
    await reviews.submitReview('APPROVE', '')
    expect(writes).toEqual([
      { method: 'POST', path: '/draft_notes', body: { note: 'later', position } },
      { method: 'POST', path: '/discussions', body: { body: 'now', position } },
      { method: 'POST', path: '/approve', body: { sha: MERGE_REQUEST_SHAS.head_sha } },
    ])
  })

  it('rechecks the live revision even when the provider has the loaded version', async () => {
    const { reviews, writes, responses } = await setup()
    Object.assign(responses[api] as object, { sha: 'pushed' })
    await expect(reviews.drafts!.create(target, 'later')).rejects.toMatchObject({ name: 'diffOutdated' })
    await expect(reviews.addComment(target, 'now', 'single')).rejects.toMatchObject({ name: 'diffOutdated' })
    await expect(reviews.drafts!.finish('publish', [reviews.drafts!.notes[0]!])).rejects.toMatchObject({ name: 'diffOutdated' })
    expect(writes).toEqual([])
  })

  it.each(['base_sha', 'start_sha', 'legacy'] as const)('rejects writes on a cache hit with unchanged head but unverified refs (%s)', async (cached) => {
    const { reviews, writes } = await setup('api', cached)
    await expect(reviews.drafts!.create(target, 'later')).rejects.toMatchObject({ name: 'diffOutdated' })
    await expect(reviews.addComment(target, 'now', 'single')).rejects.toMatchObject({ name: 'diffOutdated' })
    await expect(reviews.drafts!.finish('publish', [reviews.drafts!.notes[0]!])).rejects.toMatchObject({ name: 'diffOutdated' })
    expect(writes).toEqual([])
  })

  it('retains all three position refs through a cache round trip', async () => {
    const { reviews, writes } = await setup('api', 'current')
    await reviews.addComment(target, 'now', 'single')
    expect(writes[0]?.body).toMatchObject({ position })
  })

  it('blocks publishing an old draft even when the displayed head is current', async () => {
    const { reviews, writes } = await setup()
    await expect(reviews.drafts!.finish('publish', [reviews.drafts!.notes[2]!])).rejects.toThrow()
    expect(writes).toEqual([])
  })

  it('keeps immediate comments available if drafts are unsupported', async () => {
    const { reviews, writes, failed } = await setup()
    failed.set('/draft_notes?per_page=100&page=1', 404)
    await reviews.drafts!.load()
    expect(reviews.drafts!.available).toBe(false)
    await reviews.addComment(target, 'now', 'single')
    expect(writes.map(write => write.path)).toEqual(['/discussions'])
  })
})

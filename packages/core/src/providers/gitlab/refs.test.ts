import * as v from 'valibot'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DiffsPayloadSchema } from '../../types/diff'
import { isListed, serializeRef } from '../../types/source'
import { createGitlabSource } from './index'
import { createGitlabCommitSource, createGitlabCompareSource, createGitlabReviewDeltaSource } from './refs'

const project = { host: 'gitlab.com', project: 'group/sub/project' }
const REPO = 'https://gitlab.com/api/v4/projects/group%2Fsub%2Fproject/repository'

const PARENT = '1'.repeat(40)
const HEAD = '2'.repeat(40)
const MAIN = '3'.repeat(40)
const MERGE_BASE = '4'.repeat(40)

function commit(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    short_id: id.slice(0, 8),
    title: 'Add a thing',
    message: 'Add a thing\n\nBecause.\n',
    author_name: 'Ada Lovelace',
    authored_date: '2026-01-01T00:00:00Z',
    parent_ids: [PARENT],
    web_url: `https://gitlab.com/group/sub/project/-/commit/${id}`,
    ...overrides,
  }
}

const patched = { old_path: 'a.ts', new_path: 'a.ts', new_file: false, renamed_file: false, deleted_file: false, diff: '@@ -1 +1 @@\n-a\n+b\n' }
const binary = { old_path: 'logo.png', new_path: 'logo.png', new_file: false, renamed_file: false, deleted_file: false, diff: 'Binary files a/logo.png and b/logo.png differ\n' }
const omitted = { old_path: 'big.json', new_path: 'big.json', new_file: false, renamed_file: false, deleted_file: false, diff: '', too_large: true }

/** Answers each request by the first route its URL ends with (after pagination is stripped); records every URL. */
function stubGitlab(routes: Record<string, () => Response | unknown>) {
  const urls: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const bare = url.replace(/[?&]per_page=100&page=1$/, '')
    urls.push(bare)
    const route = Object.entries(routes).find(([key]) => bare.endsWith(key))
    if (!route)
      return new Response(JSON.stringify({ message: '404 Commit Not Found' }), { status: 404 })
    const answer = route[1]()
    return answer instanceof Response ? answer : new Response(JSON.stringify(answer))
  }))
  return urls
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('gitlab commit and compare refs', () => {
  it('have keys of their own, apart from each other and from a merge request', () => {
    const keys = [
      serializeRef({ kind: 'gitlab-commit', ...project, sha: HEAD }),
      serializeRef({ kind: 'gitlab-compare', ...project, base: 'main', head: 'feature/x' }),
      serializeRef({ kind: 'gitlab-compare', ...project, base: 'main', head: 'feature/y' }),
      serializeRef({ kind: 'gitlab-compare', host: 'gitlab.example.com', project: 'group/sub/project', base: 'main', head: 'feature/x' }),
      serializeRef({ kind: 'gitlab-mr', ...project, iid: '1' }),
      serializeRef({ kind: 'github-compare', owner: 'group', repo: 'sub', base: 'main', head: 'feature/x' }),
    ]
    expect(keys[0]).toBe(`gitlab:gitlab.com/group/sub/project@${HEAD}`)
    expect(keys[1]).toBe('gitlab:gitlab.com/group/sub/project@main...feature/x')
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('leave a commit, and a compare of two full shas, out of the recent list', () => {
    expect(isListed({ kind: 'gitlab-commit', ...project, sha: HEAD })).toBe(false)
    expect(isListed({ kind: 'gitlab-compare', ...project, base: MAIN, head: HEAD })).toBe(false)
    expect(isListed({ kind: 'gitlab-compare', ...project, base: 'main', head: HEAD })).toBe(true)
    expect(isListed({ kind: 'gitlab-compare', ...project, base: MAIN, head: HEAD.slice(0, 8) })).toBe(true)
  })
})

describe('gitlab commit source', () => {
  it('reads one commit against its first parent', async () => {
    const urls = stubGitlab({
      [`/commits/${HEAD}`]: () => commit(HEAD),
      [`/commits/${HEAD}/diff`]: () => [patched, binary, omitted],
    })
    const source = createGitlabCommitSource({ ...project, sha: HEAD })

    const diff = await source.fetch()

    expect(v.is(DiffsPayloadSchema, diff)).toBe(true)
    expect(diff).toMatchObject({
      ref: { kind: 'gitlab-commit', ...project, sha: HEAD },
      title: 'Add a thing',
      label: HEAD.slice(0, 8),
      description: 'Because.',
      author: { name: 'Ada Lovelace' },
      base: { sha: PARENT },
      head: { sha: HEAD },
      commits: [{ sha: HEAD, author: { name: 'Ada Lovelace' }, date: '2026-01-01T00:00:00Z' }],
    })
    expect(diff.pullRequest).toBeUndefined()
    expect(diff.files.map(file => file.path)).toEqual(['a.ts', 'logo.png', 'big.json'])
    expect(diff.files[0]!.sha).toMatch(/^[0-9a-f]{64}$/)
    // A file with no patch is keyed by the two commits compared, never by the head alone.
    expect(diff.files[1]!.sha).toBe(`${PARENT}..${HEAD}:logo.png`)
    expect(diff.files[2]).toMatchObject({ truncated: true, hunks: [] })
    expect(urls).toEqual([`${REPO}/commits/${HEAD}`, `${REPO}/commits/${HEAD}/diff`])
  })

  it('reads a root commit with no base', async () => {
    stubGitlab({
      [`/commits/${HEAD}`]: () => commit(HEAD, { parent_ids: [] }),
      [`/commits/${HEAD}/diff`]: () => [],
    })
    expect((await createGitlabCommitSource({ ...project, sha: HEAD }).fetch()).base).toBeUndefined()
  })

  it('never checks a full sha for staleness, but resolves any other name and reads the files of what it resolved to', async () => {
    expect(createGitlabCommitSource({ ...project, sha: HEAD }).fingerprint).toBeUndefined()

    const urls = stubGitlab({
      '/commits/feature%2Fx': () => commit(HEAD),
      [`/commits/${HEAD}/diff`]: () => [patched],
    })
    const source = createGitlabCommitSource({ ...project, sha: 'feature/x' })

    expect(await source.fingerprint!()).toBe(HEAD)
    const diff = await source.fetch()
    expect(diff.ref).toEqual({ kind: 'gitlab-commit', ...project, sha: 'feature/x' })
    expect(diff.head?.sha).toBe(HEAD)
    expect(urls.at(-1)).toBe(`${REPO}/commits/${HEAD}/diff`)
  })

  it('loads a file at a commit, and has no reviews or sharing', async () => {
    stubGitlab({ [`/files/a.ts/raw?ref=${PARENT}`]: () => new Response('old') })
    const source = createGitlabCommitSource({ ...project, sha: HEAD })

    expect(await source.loadFile!('a.ts', PARENT)).toBe('old')
    expect(source.reviews).toBeUndefined()
    expect(source.sharing).toBeUndefined()
    expect(source.auth).toBe('gitlab-token')
  })
})

describe('gitlab compare source', () => {
  const compare = (overrides: Record<string, unknown> = {}) => ({
    commit: commit(HEAD),
    commits: [commit(PARENT, { message: 'first' }), commit(HEAD, { message: 'second' })],
    diffs: [patched, binary],
    compare_timeout: false,
    compare_same_ref: false,
    web_url: `https://gitlab.com/group/sub/project/-/compare/${MERGE_BASE}...${HEAD}`,
    ...overrides,
  })

  function stubCompare(answer = compare()) {
    return stubGitlab({
      '/commits/main': () => commit(MAIN),
      '/commits/feature%2Fx': () => commit(HEAD),
      [`/merge_base?refs%5B%5D=${MAIN}&refs%5B%5D=${HEAD}`]: () => commit(MERGE_BASE),
      [`/compare?from=${MAIN}&to=${HEAD}&straight=false`]: () => answer,
    })
  }

  it('resolves both ends first, then diffs the head against their merge base', async () => {
    const urls = stubCompare()
    const diff = await createGitlabCompareSource({ ...project, base: 'main', head: 'feature/x' }).fetch()

    expect(v.is(DiffsPayloadSchema, diff)).toBe(true)
    expect(diff).toMatchObject({
      ref: { kind: 'gitlab-compare', ...project, base: 'main', head: 'feature/x' },
      title: 'main...feature/x',
      base: { sha: MERGE_BASE, ref: 'main' },
      head: { sha: HEAD, ref: 'feature/x' },
    })
    expect(diff.commits!.map(c => c.message)).toEqual(['first', 'second'])
    expect(diff.files[1]!.sha).toBe(`${MERGE_BASE}..${HEAD}:logo.png`)
    expect(diff.incomplete).toBeUndefined()
    expect(urls.slice(0, 2).sort()).toEqual([`${REPO}/commits/feature%2Fx`, `${REPO}/commits/main`])
  })

  it('says so when GitLab stopped before the end of the diff', async () => {
    stubCompare(compare({ compare_timeout: true }))
    expect((await createGitlabCompareSource({ ...project, base: 'main', head: 'feature/x' }).fetch()).incomplete).toBe(true)
  })

  it('fingerprints a branch head by the commit it names now, and a compare of two full shas not at all', async () => {
    stubCompare()
    expect(await createGitlabCompareSource({ ...project, base: 'main', head: 'feature/x' }).fingerprint!()).toBe(HEAD)
    expect(createGitlabCompareSource({ ...project, base: MAIN, head: HEAD }).fingerprint).toBeUndefined()
  })

  it('stays refreshable when only its branch base can move, and reads that base again on each fetch', async () => {
    const source = createGitlabCompareSource({ ...project, base: 'main', head: HEAD })
    expect(await source.fingerprint!()).toBe(HEAD)

    stubCompare()
    expect((await source.fetch()).base?.sha).toBe(MERGE_BASE)

    // The topic was merged into main, so main now names the head and nothing is left to show.
    stubGitlab({
      '/commits/main': () => commit(HEAD),
      [`/merge_base?refs%5B%5D=${HEAD}&refs%5B%5D=${HEAD}`]: () => commit(HEAD),
      [`/compare?from=${HEAD}&to=${HEAD}&straight=false`]: () => compare({ commits: [], diffs: [] }),
    })
    expect(await source.fetch()).toMatchObject({ base: { sha: HEAD }, commits: [], files: [] })
  })

  it('is what createGitlabSource returns for a compare or a commit ref', async () => {
    stubCompare()
    const diff = await createGitlabSource({ kind: 'gitlab-compare', ...project, base: 'main', head: 'feature/x' }).fetch()
    expect(diff.ref.kind).toBe('gitlab-compare')
    expect(await createGitlabSource({ kind: 'gitlab-commit', ...project, sha: HEAD }).key()).toBe(`gitlab:gitlab.com/group/sub/project@${HEAD}`)
  })
})

describe('gitlab review delta source', () => {
  const BASELINE = '5'.repeat(40)

  function stubDelta(mergeBase: string | (() => Response)) {
    return stubGitlab({
      [`/merge_base?refs%5B%5D=${BASELINE}&refs%5B%5D=${HEAD}`]: typeof mergeBase === 'string' ? () => commit(mergeBase) : mergeBase,
      [`/compare?from=${BASELINE}&to=${HEAD}&straight=false`]: () => ({ commit: commit(HEAD), commits: [commit(HEAD)], diffs: [patched], compare_timeout: false, compare_same_ref: false, web_url: '' }),
    })
  }

  it('shows what the head added since the reviewed baseline, without resolving either sha', async () => {
    const urls = stubDelta(BASELINE)
    const source = createGitlabReviewDeltaSource({ ...project, baseline: BASELINE, head: HEAD })

    const diff = await source.fetch()

    expect(diff.ref).toEqual({ kind: 'gitlab-compare', ...project, base: BASELINE, head: HEAD })
    expect(diff).toMatchObject({ title: '55555555...22222222', base: { sha: BASELINE, ref: '55555555' }, head: { sha: HEAD, ref: '22222222' } })
    expect(diff.files).toHaveLength(1)
    expect(source.fingerprint).toBeUndefined()
    expect(source.reviews).toBeUndefined()
    expect(urls.some(url => url.includes('/commits/'))).toBe(false)
  })

  it.each([HEAD, `${HEAD}#since-review`])('is cached apart from an unchecked comparison to %s', async (head) => {
    const plain = createGitlabCompareSource({ ...project, base: BASELINE, head })
    const delta = createGitlabReviewDeltaSource({ ...project, baseline: BASELINE, head: HEAD })
    expect(await delta.key()).not.toBe(await plain.key())
  })

  it('refuses a baseline that is no longer in the head\'s history', async () => {
    stubDelta(MERGE_BASE)
    await expect(createGitlabReviewDeltaSource({ ...project, baseline: BASELINE, head: HEAD }).fetch())
      .rejects
      .toMatchObject({ name: 'reviewBaselineRewritten', data: { sha: BASELINE } })
  })

  it('reports a baseline GitLab no longer has', async () => {
    stubDelta(() => new Response(JSON.stringify({ message: `Could not find ref: ${BASELINE}` }), { status: 400 }))
    await expect(createGitlabReviewDeltaSource({ ...project, baseline: BASELINE, head: HEAD }).fetch())
      .rejects
      .toMatchObject({ name: 'reviewBaselineUnavailable', data: { sha: BASELINE } })
  })

  it('passes on any other failure as it is', async () => {
    stubDelta(() => new Response(JSON.stringify({ message: 'boom' }), { status: 500 }))
    await expect(createGitlabReviewDeltaSource({ ...project, baseline: BASELINE, head: HEAD }).fetch())
      .rejects
      .toMatchObject({ name: 'GitlabApiError', status: 500 })
  })
})

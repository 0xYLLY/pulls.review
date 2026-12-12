import type { Env } from '@pulls.review/core/env'
import type { GroupedResult } from '@pulls.review/core/types'
import { renderSharedAnalysisNote } from '@pulls.review/core/gitlab'
import { runLlmAnalysis } from '@pulls.review/core/llm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { runGitlabCi } from './gitlab'
import { gitlabConfig } from './gitlab-config'

const host = 'gitlab.example.test:8443'
const mr = { project: 'group/sub/repo', iid: '12' }
const projectUrl = `https://${host}/${mr.project}`
const modelBaseUrl = 'https://models.example.test:9443/api/v1'
const site = 'https://review.example.test'
const pins = () => JSON.stringify({ projectUrl, modelBaseUrl })
const env: Env = {
  GITLAB_CI: 'true',
  CI_PIPELINE_SOURCE: 'web',
  CI_COMMIT_REF_PROTECTED: 'true',
  CI_COMMIT_BRANCH: 'trunk',
  CI_DEFAULT_BRANCH: 'trunk',
  CI_SERVER_PROTOCOL: 'https',
  CI_SERVER_FQDN: host,
  CI_PROJECT_PATH: mr.project,
  CI_PROJECT_URL: projectUrl,
  PR_SITE_ORIGIN: site,
  PULLS_REVIEW_GITLAB_CI: 'true',
  PULLS_REVIEW_MR_IID: mr.iid,
  PULLS_REVIEW_GITLAB_TOKEN: 'gitlab-fixture',
  PULLS_REVIEW_API_KEY: 'model-fixture',
  PULLS_REVIEW_MODEL: 'review',
  PULLS_REVIEW_BASE_URL: modelBaseUrl,
  PULLS_REVIEW_LOCALE: 'fr',
}
const api = `https://${host}/api/v4`
const target = `${api}/projects/group%2Fsub%2Frepo/merge_requests/12`
const head = 'a'.repeat(40)
const other = 'b'.repeat(40)
const result: GroupedResult = {
  source: 'llm',
  generatedAt: '2026-01-01T00:00:00.000Z',
  model: 'openai-compatible/review',
  schemaVersion: 1,
  groups: [{ key: 'feature', label: 'Feature', filePaths: ['a.ts'] }],
}
const analyze = vi.fn<typeof runLlmAnalysis>(async () => ({
  result,
  transcript: [{ role: 'user' as const, content: 'private transcript', timestamp: 1 }],
}))

function note(id: number, username: string, headSha: string) {
  return { id, author: { username }, body: renderSharedAnalysisNote(host, mr, username, { headSha, result }, site) }
}

function stubGitlab(notes: ReturnType<typeof note>[] = []) {
  const state = {
    login: 'bot',
    scopes: ['api'],
    sha: head,
    diffHead: head,
    baseSha: 'c'.repeat(40),
    startSha: 'd'.repeat(40),
    targetBranch: 'trunk',
    failWrite: 0,
    writes: [] as { url: string, method: string, body: string }[],
  }
  const request = vi.fn(async (url: string, init: RequestInit = {}) => {
    if (url === `${modelBaseUrl}/chat/completions`)
      return Response.json({ error: { message: 'private model failure' } }, { status: 400 })
    if (url === `${api}/user`)
      return Response.json({ username: state.login })
    if (url === `${api}/personal_access_tokens/self`)
      return Response.json({ scopes: state.scopes })
    if (url === target) {
      return Response.json({
        title: 'private title',
        state: 'opened',
        web_url: `${projectUrl}/-/merge_requests/12`,
        sha: state.sha,
        target_branch: state.targetBranch,
        diff_refs: { base_sha: state.baseSha, start_sha: state.startSha, head_sha: state.diffHead },
        changes_count: '1',
      })
    }
    if (url.startsWith(`${target}/diffs?`))
      return Response.json([{ old_path: 'a.ts', new_path: 'a.ts', diff: '@@ -1 +1 @@\n-old\n+private patch\n' }])
    if (url.startsWith(`${target}/commits?`))
      return Response.json([])
    if (url.startsWith(`${target}/notes?`))
      return Response.json(notes)
    if (init.method === 'PUT' || init.method === 'POST') {
      const { body } = JSON.parse(String(init.body))
      state.writes.push({ url, method: init.method, body })
      if (state.failWrite) {
        if (state.failWrite === 404) {
          notes.length = 0
          state.sha = other
        }
        return Response.json({ message: 'private failure' }, { status: state.failWrite })
      }
      notes.push({ id: 8, author: { username: state.login }, body })
      return Response.json({ id: 8 })
    }
    return new Response(null, { status: 404 })
  })
  vi.stubGlobal('fetch', request)
  return { state, request }
}

afterEach(() => {
  vi.unstubAllGlobals()
  analyze.mockClear()
})

describe('gitlabConfig', () => {
  it.each([
    { GITLAB_CI: '' },
    { PULLS_REVIEW_GITLAB_CI: '1' },
    { CI_PIPELINE_SOURCE: 'merge_request_event' },
    { CI_PIPELINE_SOURCE: 'push' },
    { CI_COMMIT_REF_PROTECTED: 'false' },
    { CI_COMMIT_BRANCH: 'feature' },
    { CI_DEFAULT_BRANCH: '', CI_COMMIT_BRANCH: '' },
    { CI_COMMIT_TAG: 'release' },
    { CI_MERGE_REQUEST_IID: '1' },
    { CI_DEBUG_TRACE: 'true' },
    { NODE_TLS_REJECT_UNAUTHORIZED: '0' },
    { CI_SERVER_PROTOCOL: 'http' },
  ])('stops before reading deployment pins for %o', async (override) => {
    const read = vi.fn(pins)
    const { request } = stubGitlab()
    expect((await runGitlabCi({ ...env, ...override }, read, analyze)).ok).toBe(false)
    expect(read).not.toHaveBeenCalled()
    expect(request).not.toHaveBeenCalled()
    expect(analyze).not.toHaveBeenCalled()
  })

  it.each([
    ...['', '0', '01', '-1', '1.5', ' 1', '12\n', '2/notes', '9007199254740992'].map(PULLS_REVIEW_MR_IID => ({ PULLS_REVIEW_MR_IID })),
    { CI_PROJECT_PATH: 'group/../repo' },
    { CI_PROJECT_PATH: 'group/other', CI_PROJECT_URL: `https://${host}/group/other` },
    { CI_SERVER_FQDN: 'elsewhere.test' },
    { PR_SITE_ORIGIN: '' },
    { PR_SITE_ORIGIN: 'https://review.example.test/path' },
    { PULLS_REVIEW_GITLAB_TOKEN: ' ' },
    { PULLS_REVIEW_API_KEY: '', OPENAI_API_KEY: 'ignored' },
    { PULLS_REVIEW_BASE_URL: '', OPENAI_BASE_URL: modelBaseUrl },
    { PULLS_REVIEW_BASE_URL: `${modelBaseUrl}/different` },
    { PULLS_REVIEW_MODEL: '' },
    { PULLS_REVIEW_PROVIDER: 'gateway' },
    { PULLS_REVIEW_OPENAI_PROTOCOL: 'unknown' },
    { PULLS_REVIEW_LOCALE: 'private failure' },
  ])('rejects invalid configuration before networking for %o', async (override) => {
    const { request } = stubGitlab()
    expect(await runGitlabCi({ ...env, ...override }, pins, analyze)).toEqual({ ok: false, message: 'GitLab analysis stopped during configuration.' })
    expect(request).not.toHaveBeenCalled()
    expect(analyze).not.toHaveBeenCalled()
  })

  it.each([
    'http://models.example.test/v1',
    'https://api.openai.com/v1',
    'https://api.anthropic.com/v1',
    'https://ai-gateway.vercel.sh/v1',
    'https://203.0.113.1/v1',
    'https://user@models.example.test/v1',
    'https://models.example.test/../v1',
    `${modelBaseUrl}?`,
    `${modelBaseUrl}#fragment`,
  ])('rejects unsafe bases even if pinned (%s)', (base) => {
    expect(() => gitlabConfig({ ...env, PULLS_REVIEW_BASE_URL: base }, () => JSON.stringify({ projectUrl, modelBaseUrl: base }))).toThrow()
  })

  it('pins the SDK request to the selected endpoint and refuses redirects', async () => {
    const { request } = stubGitlab()
    const { modelFetch } = gitlabConfig({ ...env, PULLS_REVIEW_OPENAI_PROTOCOL: 'responses' }, pins)
    expect(() => modelFetch(`${modelBaseUrl}/chat/completions`)).toThrow()
    expect(() => modelFetch('https://other.test/responses')).toThrow()
    expect(request).not.toHaveBeenCalled()
    await modelFetch(`${modelBaseUrl}/responses`, { redirect: 'follow' })
    expect(request).toHaveBeenCalledExactlyOnceWith(`${modelBaseUrl}/responses`, { redirect: 'error' })
  })

  it('requires independent runner pins before making any request', async () => {
    const { request } = stubGitlab()
    const outcome = await runGitlabCi(env, () => {
      throw new Error('private path')
    }, analyze)
    expect(outcome).toEqual({ ok: false, message: 'GitLab analysis stopped during configuration.' })
    expect(request).not.toHaveBeenCalled()
  })
})

describe('runGitlabCi', () => {
  it('publishes only the shared payload and skips the model on a repeat run', async () => {
    const { state, request } = stubGitlab([note(1, 'someone', head)])
    expect((await runGitlabCi(env, pins, analyze)).ok).toBe(true)
    expect(state.writes).toEqual([{ url: `${target}/notes`, method: 'POST', body: note(8, 'bot', head).body }])
    expect(request.mock.calls.at(-2)?.[0]).toBe(target)
    expect(request.mock.calls.every(([url, init]) => url.startsWith(api) && init?.redirect === 'error' && new Headers(init.headers).get('Authorization') === 'Bearer gitlab-fixture')).toBe(true)
    expect(analyze).toHaveBeenCalledWith(expect.objectContaining({ ref: { kind: 'gitlab-mr', host, ...mr } }), expect.objectContaining({ apiKey: 'model-fixture' }), 'fr', expect.anything())

    expect(await runGitlabCi(env, pins, analyze)).toEqual({ ok: true, message: 'Analysis already covers this head.' })
    expect(analyze).toHaveBeenCalledOnce()
    expect(state.writes).toHaveLength(1)
  })

  it('updates only the verified viewer’s stale note', async () => {
    const { state } = stubGitlab([note(1, 'other', head), note(7, 'bot', other)])
    await runGitlabCi(env, pins, analyze)
    expect(state.writes).toEqual([{ url: `${target}/notes/7`, method: 'PUT', body: note(7, 'bot', head).body }])
  })

  it('never invents a viewer when authentication fails', async () => {
    const { request } = stubGitlab()
    request.mockResolvedValueOnce(Response.json({ message: 'private failure' }, { status: 401 }))
    expect(await runGitlabCi(env, pins, analyze)).toEqual({ ok: false, message: 'GitLab analysis stopped during viewer verification.' })
    expect(request).toHaveBeenCalledOnce()
    expect(analyze).not.toHaveBeenCalled()
  })

  it.each([{ login: '' }, { scopes: ['read_api'] }, { sha: '' }, { diffHead: other }, { baseSha: '' }, { startSha: '' }])('fails closed before analysis for %o', async (override) => {
    const { state } = stubGitlab()
    Object.assign(state, override)
    expect((await runGitlabCi(env, pins, analyze)).ok).toBe(false)
    expect(analyze).not.toHaveBeenCalled()
    expect(state.writes).toEqual([])
  })

  it.each([
    { sha: other },
    { sha: other, diffHead: other },
    { baseSha: other },
    { startSha: other },
    { targetBranch: 'release' },
  ])('skips publication after a push or retarget during analysis (%o)', async (change) => {
    const { state } = stubGitlab()
    const outcome = await runGitlabCi(env, pins, async () => {
      Object.assign(state, change)
      return { result, transcript: [] }
    })
    expect(outcome).toEqual({ ok: false, message: 'GitLab analysis stopped during diff verification or note publication.' })
    expect(state.writes).toEqual([])
  })

  it('guards the fallback POST after a deleted note and a concurrent push', async () => {
    const { state } = stubGitlab([note(7, 'bot', other)])
    state.failWrite = 404
    expect((await runGitlabCi(env, pins, analyze)).ok).toBe(false)
    expect(state.writes.map(write => write.method)).toEqual(['PUT'])
  })

  it('isolates the model credentials and sanitizes SDK failures with a mocked transport', async () => {
    const { request, state } = stubGitlab()
    expect(await runGitlabCi(env, pins, runLlmAnalysis)).toEqual({ ok: false, message: 'GitLab analysis stopped during analysis.' })
    const [url, init] = request.mock.calls.at(-1)!
    expect(url).toBe(`${modelBaseUrl}/chat/completions`)
    expect(init?.redirect).toBe('error')
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer model-fixture')
    expect(state.writes).toEqual([])
  })

  it('keeps GitLab response bodies out of failure messages', async () => {
    const { state } = stubGitlab()
    state.failWrite = 403
    expect(await runGitlabCi(env, pins, analyze)).toEqual({ ok: false, message: 'GitLab analysis stopped during diff verification or note publication.' })
  })
})

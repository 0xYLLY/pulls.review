import type { Env } from '@pulls.review/core/env'
import type { GitlabClient, MergeRequestRef } from '@pulls.review/core/gitlab'
import type { runLlmAnalysis } from '@pulls.review/core/llm'
import {
  createGitlabClient,
  createGitlabSharingApi,
  fetchGitlabViewer,
  fetchMergeRequest,
  fetchMergeRequestCommits,
  fetchMergeRequestDiffs,
  fetchRawDiff,
  mergeRequestUrl,
  normalizeMergeRequest,
} from '@pulls.review/core/gitlab'
import { isFullSha } from '@pulls.review/core/types'
import { gitlabConfig } from './gitlab-config'

async function currentVersion(client: GitlabClient, mr: MergeRequestRef) {
  const details = await fetchMergeRequest(client, mr)
  const headSha = details.sha
  const refs = details.diff_refs
  if (details.web_url !== mergeRequestUrl(client.host, mr) || details.state !== 'opened'
    || !headSha || !isFullSha(headSha) || !refs || refs.head_sha !== headSha
    || !isFullSha(refs.base_sha) || !isFullSha(refs.start_sha)) {
    throw new Error('Merge request is unavailable or its diff is not current.')
  }
  return { details, headSha, refs }
}

/** Only fixed status strings cross the CI log boundary. Even SDK errors can contain the prompt. */
export async function runGitlabCi(env: Env, readPins: () => string, analyze: typeof runLlmAnalysis) {
  let stage = 'configuration'
  try {
    const { host, mr, token, siteOrigin, resolved, modelFetch, locale } = gitlabConfig(env, readPins)
    const client = createGitlabClient(host, {
      githubToken: async () => undefined,
      gitlabToken: async target => target === host ? token : undefined,
    }, 'error')

    stage = 'viewer verification'
    const { login, scopes } = await fetchGitlabViewer(client)
    if (!login?.trim() || (scopes.length && !scopes.includes('api')))
      throw new Error('Cannot verify a writer.')

    stage = 'merge request lookup'
    const { details, headSha, refs } = await currentVersion(client, mr)
    const sharing = createGitlabSharingApi({
      ...client,
      // Upsert can rescan and try a second write after a 404. Guard each write
      // after discovery so an intervening push or retarget stops that fallback too.
      async request(path, options) {
        if (options?.method && options.method !== 'GET') {
          const latest = await currentVersion(client, mr)
          if (latest.headSha !== headSha || latest.details.target_branch !== details.target_branch
            || latest.refs.base_sha !== refs.base_sha || latest.refs.start_sha !== refs.start_sha) {
            throw new Error('Merge request changed.')
          }
        }
        return client.request(path, options)
      },
    }, mr, siteOrigin)
    const own = (await sharing.list()).filter(note => note.login === login)
    if (own.some(note => note.analysis.headSha === headSha))
      return { ok: true, message: 'Analysis already covers this head.' }

    stage = 'diff loading'
    const [diffs, commits, raw] = await Promise.all([
      fetchMergeRequestDiffs(client, mr),
      fetchMergeRequestCommits(client, mr),
      fetchRawDiff(client, mr),
    ])
    const diff = await normalizeMergeRequest(host, mr, details, diffs, commits, raw)
    stage = 'analysis'
    const { result } = await analyze(diff, resolved, locale, { fetch: modelFetch })
    stage = 'diff verification or note publication'
    await sharing.upsert(login, { headSha, result }, own[0])
    return { ok: true, message: 'Analysis note saved.' }
  }
  catch {
    return { ok: false, message: `GitLab analysis stopped during ${stage}.` }
  }
}

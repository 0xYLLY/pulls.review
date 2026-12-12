import type { Env } from '@pulls.review/core/env'
import { isIPv4 } from 'node:net'
import { defaultLlmSettings, resolveModel } from '@pulls.review/core/analyze'
import { gitlabHost, gitlabSiteOrigin } from '@pulls.review/core/gitlab'
import { resolveLocale } from './config'

function required(value?: string): string {
  if (!value || /\s/.test(value))
    throw new Error('Missing or invalid CI setting.')
  return value
}

function modelBase(value: string, pin: unknown): string {
  // The runner pins the complete base, including port and path. DNS alone cannot
  // tell us whether a custom name is private. The runner also restricts egress.
  const url = new URL(value)
  const host = gitlabHost(url.host)
  const path = url.pathname === '/' ? '' : url.pathname
  if (pin !== value || value !== `https://${host}${path}`
    || !/^(?:\/[\w.-]+)*$/.test(path)
    || /(?:^|\.)(?:openai\.com|anthropic\.com|vercel\.sh|localhost)$/.test(url.hostname)
    || (isIPv4(url.hostname) && !/^(?:10\.|172\.(?:1[6-9]|2\d|3[01])\.|192\.168\.)/.test(url.hostname))) {
    throw new Error('Untrusted model endpoint.')
  }
  return value
}

export function gitlabConfig(env: Env, readPins: () => string) {
  if (env.GITLAB_CI !== 'true' || env.PULLS_REVIEW_GITLAB_CI !== 'true'
    || env.CI_PIPELINE_SOURCE !== 'web' || env.CI_COMMIT_REF_PROTECTED !== 'true'
    || !env.CI_DEFAULT_BRANCH || env.CI_COMMIT_BRANCH !== env.CI_DEFAULT_BRANCH
    || env.CI_COMMIT_TAG || env.CI_MERGE_REQUEST_IID || env.CI_DEBUG_TRACE === 'true'
    || env.CI_SERVER_PROTOCOL !== 'https' || env.NODE_TLS_REJECT_UNAUTHORIZED === '0') {
    throw new Error('Untrusted CI context.')
  }

  const host = gitlabHost(required(env.CI_SERVER_FQDN))
  const project = required(env.CI_PROJECT_PATH)
  const iid = required(env.PULLS_REVIEW_MR_IID)
  if (!/^[\w.-]+(?:\/[\w.-]+)+$/.test(project) || project.split('/').some(part => part === '.' || part === '..')
    || !/^[1-9]\d*$/.test(iid) || !Number.isSafeInteger(Number(iid))) {
    throw new Error('Invalid merge request target.')
  }

  const pins = JSON.parse(readPins())
  const siteOrigin = gitlabSiteOrigin(host, required(env.PR_SITE_ORIGIN))
  if (pins.projectUrl !== `https://${host}/${project}` || env.CI_PROJECT_URL !== pins.projectUrl
    || !siteOrigin || siteOrigin === `https://${host}`) {
    throw new Error('Invalid deployment.')
  }

  const base = modelBase(required(env.PULLS_REVIEW_BASE_URL), pins.modelBaseUrl)
  const model = required(env.PULLS_REVIEW_MODEL)
  const protocol = env.PULLS_REVIEW_OPENAI_PROTOCOL || 'chat-completions'
  if ((env.PULLS_REVIEW_PROVIDER && env.PULLS_REVIEW_PROVIDER !== 'openai-compatible')
    || (protocol !== 'chat-completions' && protocol !== 'responses') || !/^[\w.:/-]+$/.test(model)) {
    throw new Error('Unsupported model configuration.')
  }
  const resolved = resolveModel({
    ...defaultLlmSettings,
    provider: 'openai-compatible',
    openaiBaseUrl: base,
    openaiModel: model,
    openaiProtocol: protocol,
    openaiApiKey: required(env.PULLS_REVIEW_API_KEY),
  })!
  const endpoint = `${base}/${protocol === 'responses' ? 'responses' : 'chat/completions'}`
  const modelFetch: typeof fetch = (input, init) => {
    const url = input instanceof Request ? input.url : String(input)
    if (url !== endpoint)
      throw new Error('Unexpected model destination.')
    return fetch(input, { ...init, redirect: 'error' })
  }
  return {
    host,
    mr: { project, iid },
    token: required(env.PULLS_REVIEW_GITLAB_TOKEN),
    siteOrigin,
    resolved,
    modelFetch,
    locale: resolveLocale(env),
  }
}

import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { gitlabHost, gitlabSiteOrigin } from '../core/src/providers/gitlab/deployment'

/** `@pulls.review/core/*` resolves to its source entries so the app needs no core build step. */
export const coreAlias = [
  {
    find: /^@pulls\.review\/core\/(.+)$/,
    replacement: `${fileURLToPath(new URL('../core/src/', import.meta.url))}$1.ts`,
  },
]

export const alias = [
  ...coreAlias,
  {
    find: /^(?:shiki|@shikijs\/themes|@pierre\/theme)(?:\/.*)?$/,
    replacement: fileURLToPath(new URL('./src/embed/shiki-noop.ts', import.meta.url)),
  },
]

/**
 * Compile-time feature flags, read as `import.meta.env.PR_*` (typed in `src/types/env.d.ts`).
 * Each is replaced with a literal at build time, so a branch on it is dead-code-eliminated
 * before module discovery - a dynamic `import()` inside a disabled branch is never bundled.
 */
export function features(flags: { llm: boolean, embed: boolean, local?: boolean }) {
  const host = gitlabHost(process.env.PR_GITLAB_HOST || 'gitlab.com')
  const origin = process.env.PR_SITE_ORIGIN && gitlabSiteOrigin(host, process.env.PR_SITE_ORIGIN)
  return {
    // The one GitLab instance a build talks to; set `PR_GITLAB_HOST` to build for a self-managed one.
    'import.meta.env.PR_GITLAB_HOST': JSON.stringify(host),
    'import.meta.env.PR_SITE_ORIGIN': JSON.stringify(origin ?? ''),
    'import.meta.env.PR_LLM': JSON.stringify(flags.llm),
    'import.meta.env.PR_EMBED': JSON.stringify(flags.embed),
    'import.meta.env.PR_LOCAL': JSON.stringify(flags.local ?? false),
  }
}

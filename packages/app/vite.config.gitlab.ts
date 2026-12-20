import type { Plugin, Rolldown } from 'vite'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { createJiti } from 'jiti'
import { createGenerator } from 'unocss'
import { build } from 'vite'
import { PLACEHOLDERS } from './src/embed/gitlab/config'
import { coreAlias } from './vite.config.shared'

const jiti = createJiti(import.meta.url)

/** Served by a deployment, rendered, as `/pulls-review-gitlab.user.js`. */
export const GITLAB_USERSCRIPT_TEMPLATE = 'pulls-review-gitlab.user.js.template'

const ROOT = fileURLToPath(new URL('.', import.meta.url))
const ENTRY = fileURLToPath(new URL('./src/embed/gitlab/main.ts', import.meta.url))
const GLOBAL_NAME = 'PullsReviewGitlab'

/**
 * Everything the userscript may bundle: its own modules, the GitLab integration's
 * shared helpers, the locale files and core's locale list. No dependency, so no
 * model SDK or app code reaches a GitLab page.
 */
const ALLOWED_MODULES = [
  'packages/app/src/embed/gitlab/',
  'packages/app/src/embed/githubIntegration.ts',
  'packages/app/src/i18n/locales/',
  'packages/core/src/locales.ts',
]

function assertAllowedModules(moduleIds: readonly string[]): void {
  const outside = moduleIds
    .map(id => id.replaceAll('\\', '/'))
    .filter(id => !id.startsWith('\0') && !ALLOWED_MODULES.some(allowed => id.includes(`/${allowed}`)))
  if (outside.length)
    throw new Error(`the GitLab userscript must bundle only its own modules, found:\n${outside.join('\n')}`)
}

async function bundle(): Promise<string> {
  const result = await build({
    configFile: false,
    root: ROOT,
    logLevel: 'warn',
    publicDir: false,
    resolve: { alias: coreAlias },
    build: {
      write: false,
      minify: false,
      copyPublicDir: false,
      lib: { entry: ENTRY, formats: ['iife'], name: GLOBAL_NAME, fileName: () => 'gitlab.js' },
    },
  })
  const outputs = (Array.isArray(result) ? result : [result]) as Rolldown.RolldownOutput[]
  const chunk = outputs.flatMap(output => output.output).find(file => file.type === 'chunk')
  if (!chunk)
    throw new Error('the GitLab userscript build produced no script')
  assertAllowedModules(chunk.moduleIds)
  return chunk.code
}

/**
 * Builds the GitLab userscript as a template with no endpoint in it: the three
 * `PLACEHOLDERS` stand where the deployment's values go, in the metadata block and
 * in the one call that starts the script. The script checks them again when it runs.
 */
export async function buildGitlabUserscriptTemplate(): Promise<string> {
  const code = await bundle()
  if (code.includes('{{PR_'))
    throw new Error('the GitLab userscript code must not contain a placeholder')
  // Through jiti, as `vite.config.embed.ts` loads it: the design preset ships TypeScript sources.
  const { createUnoConfig } = await (jiti.import('./uno.config') as Promise<typeof import('./uno.config')>)
  const uno = await createGenerator(createUnoConfig())
  const { css } = await uno.generate(code, { preflights: true })
  const { version } = JSON.parse(await readFile(new URL('./package.json', import.meta.url), 'utf-8')) as { version: string }
  const { siteOrigin, gitlabHost, gitlabHostname } = PLACEHOLDERS

  return `// ==UserScript==
// @name         pulls.review for GitLab merge requests
// @namespace    ${siteOrigin}
// @version      ${version}
// @description  Opens the pulls.review review of a merge request in a panel on its GitLab page
// @match        https://${gitlabHostname}/*
// @include      https://${gitlabHost}/*
// @grant        none
// @noframes
// @run-at       document-idle
// @updateURL    ${siteOrigin}/pulls-review-gitlab.user.js
// @downloadURL  ${siteOrigin}/pulls-review-gitlab.user.js
// @homepageURL  ${siteOrigin}
// ==/UserScript==

;(() => {
${code}
${GLOBAL_NAME}.start({
  siteOrigin: '${siteOrigin}',
  gitlabHost: '${gitlabHost}',
  gitlabHostname: '${gitlabHostname}',
  css: ${JSON.stringify(css)},
})
})()
`
}

/** Adds the template to the site build's output. */
export function gitlabUserscript(): Plugin {
  return {
    name: 'pulls-review:gitlab-userscript',
    apply: 'build',
    async generateBundle() {
      this.emitFile({ type: 'asset', fileName: GITLAB_USERSCRIPT_TEMPLATE, source: await buildGitlabUserscriptTemplate() })
    },
  }
}

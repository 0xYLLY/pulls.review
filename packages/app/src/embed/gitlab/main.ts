import type { RawGitlabEmbedConfig } from './config'
import { watchLocation } from '../githubIntegration'
import { parseGitlabEmbedConfig } from './config'
import { parseMergeRequestPath, reviewUrl } from './merge-request'
import { gitlabMessages } from './messages'
import { HOST_ID, mountGitlabPanel } from './panel'

export interface StartOptions extends RawGitlabEmbedConfig {
  css: string
}

/**
 * The GitLab userscript's entry: checks the deployment values and the page it runs
 * on, then keeps the panel on whichever merge request the page shows. GitLab moves
 * between tabs and merge requests without reloading, so the page is watched rather
 * than read once. Returns the teardown; it does nothing (and returns a no-op) on a
 * misconfigured script, another host, or a page that already has the panel.
 */
export function start(options: StartOptions): () => void {
  const config = parseGitlabEmbedConfig(options)
  if (!config || window.location.origin !== config.gitlabOrigin)
    return () => {}
  if (window.document.getElementById(HOST_ID))
    return () => {}

  const html = window.document.documentElement
  const panel = mountGitlabPanel({
    siteOrigin: config.siteOrigin,
    messages: gitlabMessages([html.lang, ...window.navigator.languages].filter(Boolean)),
    css: options.css,
    dark: html.classList.contains('gl-dark'),
  })

  function sync(pathname: string): void {
    const mr = parseMergeRequestPath(pathname)
    panel.show(mr && reviewUrl(config!.siteOrigin, mr))
  }

  sync(window.location.pathname)
  const stopWatching = watchLocation(sync)
  return () => {
    stopWatching()
    panel.destroy()
  }
}

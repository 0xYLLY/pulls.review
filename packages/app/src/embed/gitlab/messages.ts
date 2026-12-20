import type { Locale } from '@pulls.review/core/locales'
import type en from '../../i18n/locales/en.json'
import { detectLocale } from '@pulls.review/core/locales'

export type GitlabMessages = typeof en.embed.gitlab

// Only each locale's `embed` subtree is bundled, not the whole file.
const embedMessages = import.meta.glob<typeof en.embed>('../../i18n/locales/*.json', { eager: true, import: 'embed' })

/**
 * The userscript's strings in the GitLab page's language (`<html lang>`, which GitLab
 * sets from the user's preference), then the browser's, then English.
 */
export function gitlabMessages(preferred: readonly string[]): GitlabMessages {
  const locale: Locale = detectLocale(preferred)
  return embedMessages[`../../i18n/locales/${locale}.json`]!.gitlab
}

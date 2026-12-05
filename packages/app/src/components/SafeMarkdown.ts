import { defineMarkdownComponent } from '@comark/vue'
import security from '@comark/vue/plugins/security'

/**
 * `Markdown` for text other people wrote (descriptions, comments, notes) or a model returned:
 * raw HTML keeps its tags but loses `on*` handlers and unsafe URLs, so it can't run script here.
 * Use this instead of `@comark/vue`'s `Markdown` everywhere.
 */
export default defineMarkdownComponent({ plugins: [security()] })

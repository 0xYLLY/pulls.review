import { defineMarkdownComponent } from '@comark/vue'
import security from '@comark/vue/plugins/security'

/**
 * `Markdown` for text other people wrote (descriptions, comments, notes) or a model returned:
 * raw HTML keeps ordinary tags but loses `on*` handlers and unsafe URLs, and the tags below are
 * dropped whole - Vue inserts elements through the DOM, so a `<script>` here would run.
 * Use this instead of `@comark/vue`'s `Markdown` everywhere.
 */
export default defineMarkdownComponent({
  plugins: [security({
    // ponytail: a block list, so comark's own components (mermaid, alerts) keep rendering;
    // switch to `allowedTags` if raw HTML ever needs to be locked down further.
    blockedTags: ['script', 'style', 'iframe', 'frame', 'frameset', 'object', 'embed', 'base', 'link', 'meta', 'form', 'svg', 'math'],
  })],
})

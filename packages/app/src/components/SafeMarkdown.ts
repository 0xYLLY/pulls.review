import type { ComarkPlugin } from '@comark/vue'
import { defineMarkdownComponent } from '@comark/vue'
import security from '@comark/vue/plugins/security'

type Node = string | [string | null, Record<string, unknown> | null, ...Node[]]

function unstyle(nodes: Node[]) {
  for (const node of nodes) {
    if (typeof node === 'string')
      continue
    delete node[1]?.style
    delete node[1]?.class
    delete node[1]?.className
    unstyle(node.slice(2) as Node[])
  }
}

/**
 * The author's `style` and `class` go: either can lay a fake overlay over the app
 * (`position:fixed`, or the app's own `fixed inset-0` utilities) with a phishing link on it.
 */
const noAuthorStyling: ComarkPlugin = {
  name: 'no-author-styling',
  post: state => unstyle(state.tree.nodes as Node[]),
}

/**
 * `Markdown` for text other people wrote (descriptions, comments, notes) or a model returned:
 * raw HTML keeps ordinary tags but loses `on*` handlers, unsafe URLs and styling, and the tags
 * below are dropped whole - Vue inserts elements through the DOM, so a `<script>` here would run.
 * Use this instead of `@comark/vue`'s `Markdown` everywhere.
 */
export default defineMarkdownComponent({
  plugins: [
    security({
      // ponytail: a block list, so comark's own components (mermaid, alerts) keep rendering;
      // switch to `allowedTags` if raw HTML ever needs to be locked down further.
      blockedTags: ['script', 'style', 'iframe', 'frame', 'frameset', 'object', 'embed', 'base', 'link', 'meta', 'form', 'svg', 'math'],
    }),
    noAuthorStyling,
  ],
})

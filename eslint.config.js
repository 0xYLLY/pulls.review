// @ts-check
import antfu from '@antfu/eslint-config'

export default antfu(
  {
    unocss: true,
    formatters: true,
    pnpm: true,
    antislop: true,
    ignores: [
      'packages/app/src/components/diff/pierre-diffs-core.css',
      'packages/app/test/fixtures/real/**',
      '**/__snapshots__/**',
    ],
    vue: {
      overrides: {
        'vue/no-restricted-block': ['error', { element: 'style', message: 'Style with UnoCSS utilities or a uno.config.ts shortcut instead (see AGENTS.md).' }],
      },
    },
  },
  {
    files: ['packages/app/src/**/*.{ts,vue}'],
    ignores: ['packages/app/src/components/SafeMarkdown.ts'],
    rules: {
      'no-restricted-imports': ['error', { paths: [{ name: '@comark/vue', importNames: ['Markdown'], message: 'Render Markdown through components/SafeMarkdown, which strips event handlers from raw HTML.' }] }],
    },
  },
)

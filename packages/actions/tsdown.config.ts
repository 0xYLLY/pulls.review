import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: ['src/index.ts', 'src/gitlab-ci.ts'],
  platform: 'node',
  dts: false,
})

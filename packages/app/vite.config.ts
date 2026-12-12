import Vue from '@vitejs/plugin-vue'
import UnoCSS from 'unocss/vite'
import { defineConfig } from 'vite'
import { gitlabUserscript } from './vite.config.gitlab'
import { alias, features } from './vite.config.shared'

export default defineConfig({
  plugins: [
    Vue(),
    UnoCSS(),
    gitlabUserscript(),
  ],
  resolve: {
    alias,
  },
  define: features({ llm: true, embed: false }),
})

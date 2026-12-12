<script setup lang="ts">
import type { RoutableRef } from '../source-routes'
import ActionButton from '@antfu/design/components/Action/ActionButton.vue'
import FeedbackEmptyState from '@antfu/design/components/Feedback/FeedbackEmptyState.vue'
import FeedbackLoading from '@antfu/design/components/Feedback/FeedbackLoading.vue'
import { onMounted } from 'vue'
import { useRoute } from 'vue-router'
import { useAppContext } from '../app-context'
import DiffsPage from '../components/diff/DiffsPage.vue'
import { useCommitView } from '../composables/useCommitView'
import { useDocumentTitle } from '../composables/useDocumentTitle'
import { reviewKey } from '../host-name'
import { localizeError } from '../i18n/core-messages'
import { parentForRef } from '../source-routes'
import { commitSourceForRef, createSourceForRef, reviewDeltaSourceForRef } from '../sources'
import { createDiffsStore } from '../stores/diffs-store'

const props = defineProps<{ sourceRef: RoutableRef }>()

const route = useRoute()
const { cache, credentials, llm } = useAppContext()

// Read once: `App.vue` keys the routed page by path, so another diff mounts a fresh page and store.
const ref = props.sourceRef

// `?from=<login>` deep-links a shared analysis (see plans/07); read once, never rewritten.
const from = typeof route.query.from === 'string' ? route.query.from : undefined

const parent = createDiffsStore(createSourceForRef(ref, credentials), { cache, llm, from })
const { store, commitNav, viewKey } = useCommitView(parent, commitSourceForRef(ref, credentials), { cache, llm }, reviewDeltaSourceForRef(ref, credentials))

// Matches the header's title and label; before the diff loads, the repo still
// identifies what is opening.
useDocumentTitle(() => {
  const diff = store.value.diff
  if (!diff)
    return parentForRef(ref)?.label ?? ''
  return diff.label ? `${diff.title} (${diff.label})` : diff.title
})

onMounted(() => parent.load())
</script>

<template>
  <main>
    <!-- Keyed by view: another diff starts with fresh collapse state and virtualizer. -->
    <DiffsPage
      :key="viewKey"
      :store="store"
      :commit-nav="commitNav"
    >
      <template #loading>
        <FeedbackLoading :text="$t(reviewKey(store.auth, 'pr.loading'))" />
      </template>
      <template #error="{ error: err, retry }">
        <!-- What came since a reviewed head may be impossible to show: the full diff still is. -->
        <FeedbackEmptyState
          v-if="commitNav?.baseline?.viewing"
          icon="i-ph:git-diff-duotone"
          :title="$t('gitlabHistory.unavailable')"
        >
          <template #hint>
            {{ localizeError(err).message }}
          </template>
          <template #actions>
            <ActionButton variant="primary" @click="commitNav?.select()">
              {{ $t('gitlabHistory.showAll') }}
            </ActionButton>
            <ActionButton @click="retry">
              {{ $t('common.retry') }}
            </ActionButton>
          </template>
        </FeedbackEmptyState>
        <FeedbackEmptyState
          v-else
          icon="i-ph:warning-duotone"
          :title="$t(reviewKey(store.auth, 'pr.loadFailed'))"
        >
          <template #hint>
            {{ err.message }}
          </template>
          <template #actions>
            <ActionButton variant="primary" @click="retry">
              {{ $t('common.retry') }}
            </ActionButton>
          </template>
        </FeedbackEmptyState>
      </template>
    </DiffsPage>
  </main>
</template>

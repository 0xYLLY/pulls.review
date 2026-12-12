<script setup lang="ts">
import type { ReviewDraft } from '@pulls.review/core/types'
import type { ReviewDraftsStore } from '../../stores/review-drafts-store'
import ActionButton from '@antfu/design/components/Action/ActionButton.vue'
import FormCheckbox from '@antfu/design/components/Form/FormCheckbox.vue'
import { computed, ref, watch } from 'vue'
import AppModal from '../AppModal.vue'

const props = defineProps<{
  drafts: ReviewDraftsStore
  canWrite: boolean
  document?: Document | ShadowRoot
}>()

const open = ref(false)
const selected = ref<ReviewDraft[]>([])
const confirming = ref<'publish' | 'discard'>()
const failed = ref(false)
const visible = computed(() => confirming.value ? selected.value : props.drafts.notes)
const canPublish = computed(() => !!props.drafts.headSha && selected.value.every(draft => draft.headSha === props.drafts.headSha))

function reset() {
  selected.value = []
  confirming.value = undefined
  failed.value = false
}

watch([open, () => props.drafts.notes, () => props.drafts.headSha, () => props.canWrite], reset)

function select(draft: ReviewDraft, checked: boolean) {
  selected.value = checked ? [...selected.value, draft] : selected.value.filter(item => item !== draft)
}

async function confirm() {
  if (!confirming.value || !props.canWrite || props.drafts.busy)
    return
  try {
    await props.drafts.finish(confirming.value, selected.value)
  }
  catch {
    failed.value = true
  }
}
</script>

<template>
  <ActionButton v-if="open || drafts.notes.length || drafts.error || drafts.busy" size="sm" variant="text" icon="i-ph:note-pencil" @click="open = true">
    {{ $t('gitlabReview.drafts') }} ({{ drafts.notes.length }})
  </ActionButton>
  <AppModal v-model:open="open" :title="$t('gitlabReview.drafts')" :document="document">
    <div class="flex flex-col gap-3 text-sm">
      <p v-if="drafts.error || failed" role="alert" class="color-error-500">
        {{ drafts.error ?? $t('gitlabReview.unavailable') }}
      </p>
      <p v-else-if="!canWrite">
        {{ $t('gitlabReview.readOnly') }}
      </p>
      <p v-if="confirming" class="font-semibold">
        {{ $t(confirming === 'publish' ? 'gitlabReview.confirmPublish' : 'gitlabReview.confirmDiscard', { n: selected.length }) }}
      </p>
      <p v-if="drafts.available && !drafts.notes.length">
        {{ $t('gitlabReview.drafts') }} (0)
      </p>
      <div v-for="draft in visible" :key="draft.id" class="border border-base rounded p-2">
        <FormCheckbox
          :model-value="selected.includes(draft)"
          :disabled="!canWrite || drafts.busy || !!confirming"
          @update:model-value="select(draft, $event)"
        >
          <span class="break-all font-mono">
            #{{ draft.id }}
            <template v-if="draft.target">{{ draft.target.path }} <template v-if="draft.target.startLine">{{ draft.target.startLine }}–</template> {{ draft.target.side === 'deletions' ? '-' : '+' }}{{ draft.target.line }}</template>
          </span>
        </FormCheckbox>
        <p class="whitespace-pre-wrap break-words">
          {{ draft.body }}
        </p>
        <p v-if="!draft.headSha || draft.headSha !== drafts.headSha" class="text-xs color-muted">
          {{ $t('gitlabReview.cannotPublish') }}
        </p>
      </div>
      <div class="flex flex-wrap justify-end gap-2">
        <ActionButton v-if="!confirming" :disabled="drafts.busy" @click="drafts.load()">
          {{ $t('common.refresh') }}
        </ActionButton>
        <template v-if="canWrite && selected.length">
          <template v-if="confirming">
            <ActionButton :disabled="drafts.busy" @click="confirming = undefined">
              {{ $t('common.cancel') }}
            </ActionButton>
            <ActionButton variant="primary" :loading="drafts.busy" @click="confirm">
              {{ $t(confirming === 'publish' ? 'gitlabReview.publish' : 'gitlabReview.discard') }}
            </ActionButton>
          </template>
          <template v-else>
            <ActionButton class="text-red-600 dark:text-red-400" :disabled="drafts.busy" @click="confirming = 'discard'">
              {{ $t('gitlabReview.discard') }}
            </ActionButton>
            <ActionButton variant="primary" :disabled="drafts.busy || !canPublish" @click="confirming = 'publish'">
              {{ $t('gitlabReview.publish') }}
            </ActionButton>
          </template>
        </template>
      </div>
    </div>
  </AppModal>
</template>

<script setup lang="ts">
import ActionButton from '@antfu/design/components/Action/ActionButton.vue'
import FormTextInput from '@antfu/design/components/Form/FormTextInput.vue'
import { GITLAB_COM } from '@pulls.review/core/gitlab'
import { computed, ref, useId } from 'vue'
import { GITLAB_HOST } from '../../gitlab-host'
import { routeFromUrl } from '../../source-routes'
import { settings } from '../../state/settings'

defineProps<{ hint?: string }>()
const emit = defineEmits<{ open: [route: string] }>()

const descriptionId = useId()
const url = ref('')
const route = computed(() => routeFromUrl(url.value))

const github = { provider: 'GitHub', url: 'https://github.com/owner/repo/pull/123' }
const gitlab = { provider: 'GitLab', url: `https://${GITLAB_HOST}/group/project/-/merge_requests/123` }
const examples = computed(() => {
  // A deployment can serve public projects without a saved token.
  const selfManaged = GITLAB_HOST !== GITLAB_COM
  const hasGitlab = selfManaged || !!settings.value.gitlabTokens[GITLAB_HOST]
  const hasGithub = !!settings.value.githubToken
  if (hasGitlab !== hasGithub)
    return hasGitlab ? [gitlab] : [github]
  return selfManaged ? [gitlab, github] : [github, gitlab]
})

function open() {
  if (route.value)
    emit('open', route.value)
}
</script>

<template>
  <form class="max-w-md min-w-0 flex flex-col gap-2" :aria-label="$t('landing.reviewUrl')" :aria-describedby="descriptionId" @submit.prevent="open">
    <div class="flex items-stretch gap-2">
      <FormTextInput v-model="url" icon="i-ph:link-simple-duotone" :placeholder="$t('landing.reviewUrl')" class="min-w-0 flex-1">
        <template #prefix>
          <span class="sr-only">{{ $t('landing.reviewUrl') }}</span>
        </template>
      </FormTextInput>
      <ActionButton type="submit" variant="primary" class="shrink-0 pl-3 pr-4" icon="i-ph-arrow-right-bold" :disabled="!route">
        {{ $t('landing.open') }}
      </ActionButton>
    </div>
    <div :id="descriptionId" class="flex flex-col gap-2 text-xs leading-relaxed">
      <p v-if="hint" class="op-fade">
        {{ hint }}
      </p>
      <dl class="flex flex-col gap-1">
        <div v-for="example in examples" :key="example.provider">
          <dt class="font-medium op-fade">
            {{ $t('landing.urlExample', { provider: example.provider }) }}
          </dt>
          <dd>
            <code class="[overflow-wrap:anywhere] select-all" dir="ltr">{{ example.url }}</code>
          </dd>
        </div>
      </dl>
    </div>
  </form>
</template>

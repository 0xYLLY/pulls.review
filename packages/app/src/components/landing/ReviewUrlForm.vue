<script setup lang="ts">
import ActionButton from '@antfu/design/components/Action/ActionButton.vue'
import FormTextInput from '@antfu/design/components/Form/FormTextInput.vue'
import { GITLAB_COM } from '@pulls.review/core/gitlab'
import { computed, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import { GITLAB_HOST } from '../../gitlab-host'
import { routeFromUrl } from '../../source-routes'
import { settings } from '../../state/settings'

defineProps<{ hint?: string }>()
const emit = defineEmits<{ open: [route: string] }>()

const { locale, t } = useI18n()
const providerHint = computed(() => {
  const githubName = t('settings.tabs.github')
  const gitlabName = `${t('settings.tabs.gitlab')} (${GITLAB_HOST})`
  return new Intl.ListFormat(locale.value, { type: 'disjunction' })
    .format(GITLAB_HOST === GITLAB_COM ? [githubName, gitlabName] : [gitlabName, githubName])
})

const descriptionId = useId()
// FormTextInput forwards attributes to its wrapping label. Describe the textbox itself.
const vDescribeInput = {
  mounted(label: HTMLLabelElement) {
    label.control?.setAttribute('aria-describedby', descriptionId)
  },
}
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
  <form class="max-w-md min-w-0 flex flex-col gap-2" :aria-label="$t('landing.reviewUrl')" @submit.prevent="open">
    <div class="flex items-stretch gap-2">
      <FormTextInput v-model="url" v-describe-input icon="i-ph:link-simple-duotone" :placeholder="$t('landing.reviewUrl')" class="min-w-0 flex-1">
        <template #prefix>
          <span class="sr-only">{{ $t('landing.reviewUrl') }}</span>
        </template>
      </FormTextInput>
      <ActionButton type="submit" variant="primary" class="shrink-0 pl-3 pr-4" icon="i-ph-arrow-right-bold" :disabled="!route">
        {{ $t('landing.open') }}
      </ActionButton>
    </div>
    <div class="flex flex-col gap-2 text-xs leading-relaxed">
      <p :id="descriptionId" :class="hint ? 'op-fade' : 'sr-only'">
        {{ hint || providerHint }}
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

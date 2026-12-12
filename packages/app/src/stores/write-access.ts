import type { DiffSource, Viewer } from '@pulls.review/core/types'
import { Diagnostic } from 'nostics'
import { computed, ref, shallowRef } from 'vue'
import { hostName, reviewKey } from '../host-name'
import { t } from '../i18n'

/**
 * Whether the viewer may write back to the source, shared by every sub-store that
 * posts (reviews, shared analyses). Starts from what the credentials claim
 * (`Viewer.canWrite`) and flips off for the session on the first refused write.
 */
export function createWriteAccess(viewer: () => Promise<Viewer | undefined>, auth?: DiffSource['auth']) {
  const provider = hostName(auth)
  const current = ref<Viewer>()
  const writeBlockedReason = ref<string>()
  const viewerLogin = computed(() => current.value?.login)
  const canWrite = computed(() => !!current.value?.canWrite && !writeBlockedReason.value)

  const session = shallowRef(new AbortController())

  function invalidate() {
    session.value.abort()
    current.value = undefined
    writeBlockedReason.value = undefined
    session.value = new AbortController()
  }

  async function resolve() {
    const { signal } = session.value
    const next = await viewer()
    if (!signal.aborted)
      current.value = next
  }

  async function write<T>(action: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const { signal } = session.value
    if (!current.value)
      await resolve()
    signal.throwIfAborted()
    if (!current.value)
      throw new Error(t(reviewKey(auth, 'errors.tokenRequired'), { provider }))
    if (!canWrite.value)
      throw new Error(writeBlockedReason.value ?? t('gitlabReview.readOnly'))
    try {
      const result = await action(signal)
      signal.throwIfAborted()
      return result
    }
    catch (err) {
      if (!signal.aborted && err instanceof Diagnostic && err.name === 'writeForbidden')
        writeBlockedReason.value = `This token cannot write to this repository. It needs ${err.data?.needs}.`
      throw err
    }
  }

  return { auth, provider, session, invalidate, viewerLogin, canWrite, writeBlockedReason, resolve, write }
}

export type WriteAccess = ReturnType<typeof createWriteAccess>

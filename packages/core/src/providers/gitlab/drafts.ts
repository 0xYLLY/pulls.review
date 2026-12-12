import type { ReviewDraft, ReviewDraftsApi } from '../../types/source'
import type { MergeRequestRef } from './api'
import type { GitlabClient } from './client'
import type { DiffVersion, GitlabPositionJson } from './position'
import { diagnostics } from '../../diagnostics'
import { mergeRequestPath } from './api'
import { fromGitlabPosition, toGitlabPosition } from './position'
import { asWrite } from './writes'

interface DraftNote {
  id: number
  note: string
  discussion_id?: string | null
  resolve_discussion?: boolean
  commit_id?: string | null
  position?: GitlabPositionJson | null
}

function preview(note: DraftNote): ReviewDraft {
  if (!Number.isSafeInteger(note.id) || note.id <= 0 || typeof note.note !== 'string')
    throw new TypeError('Invalid draft note')
  const { position } = note
  // GitLab also returns replies, general notes and notes with a resolve side effect.
  // Only a standalone, pinned text comment can be published from the diff.
  const draft: ReviewDraft = { id: note.id, body: note.note, revision: JSON.stringify(note) }
  if (position?.position_type === 'text' && position.head_sha && position.new_path) {
    const { path, side, line, startLine, startSide } = fromGitlabPosition(position, position.head_sha)
    if (line) {
      draft.target = { path, side, line, startLine, startSide }
      if (!note.resolve_discussion && !note.discussion_id && !note.commit_id)
        draft.headSha = position.head_sha
    }
  }
  return draft
}

export function createDraftsApi(client: GitlabClient, mr: MergeRequestRef, versionAt: (headSha: string, signal?: AbortSignal) => Promise<DiffVersion>): ReviewDraftsApi {
  const path = `${mergeRequestPath(mr)}/draft_notes`

  async function unchanged(draft: ReviewDraft, signal?: AbortSignal) {
    const result: DraftNote | DraftNote[] = await (await client.request(`${path}/${draft.id}`, { signal })).json()
    const note = Array.isArray(result) ? result[0] : result
    if (!note || note.id !== draft.id || preview(note).revision !== draft.revision)
      throw new Error('Draft changed')
    return note
  }

  return {
    list: async signal => (await client.paginate<DraftNote>(path, signal)).map(preview),
    create: (target, body, headSha, signal) => asWrite(async () => {
      const position = await toGitlabPosition(await versionAt(headSha, signal), target)
      await client.request(path, { signal, method: 'POST', body: { note: body, position } })
    }),
    publish: (draft, headSha, signal) => asWrite(async () => {
      const note = await unchanged(draft, signal)
      if (!headSha || preview(note).headSha !== headSha)
        throw diagnostics.diffOutdated()
      const version = await versionAt(headSha, signal)
      if (note.position?.base_sha !== version.baseSha || note.position.start_sha !== version.startSha)
        throw diagnostics.diffOutdated()
      // Older GitLab versions publish every draft on bulk_publish, even if given ids.
      await client.request(`${path}/${draft.id}/publish`, { signal, method: 'PUT' })
    }),
    discard: (draft, signal) => asWrite(async () => {
      await unchanged(draft, signal)
      await client.request(`${path}/${draft.id}`, { signal, method: 'DELETE' })
    }),
  }
}

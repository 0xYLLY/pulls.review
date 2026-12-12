import type { ReviewData, ReviewDraftTarget, ReviewVerdict } from './comment-threads'
import type { DiffsPayload } from './diff'
import type { SharedAnalysis, SharedAnalysisComment } from './shared-analysis'
import * as v from 'valibot'
import { parseTarget } from '../local/target'

/** Identifies one diff, whatever produced it. Persisted on `DiffsPayload.ref`. */
export const SourceRefSchema = v.variant('kind', [
  v.object({ kind: v.literal('github-pr'), owner: v.string(), repo: v.string(), number: v.string() }),
  /** What `head` adds since it forked from `base` (`base...head`); either may be a branch, tag or sha. */
  v.object({ kind: v.literal('github-compare'), owner: v.string(), repo: v.string(), base: v.string(), head: v.string() }),
  v.object({ kind: v.literal('github-commit'), owner: v.string(), repo: v.string(), sha: v.string() }),
  /** `host` is the instance (`gitlab.com`), `project` its full path with every namespace (`group/subgroup/project`). */
  v.object({ kind: v.literal('gitlab-mr'), host: v.string(), project: v.string(), iid: v.string() }),
  /** What `head` adds since it forked from `base` on a GitLab project; either may be a branch, tag or sha. */
  v.object({ kind: v.literal('gitlab-compare'), host: v.string(), project: v.string(), base: v.string(), head: v.string() }),
  /** One commit of a GitLab project; `sha` is as given, so it may also be a short sha, branch or tag. */
  v.object({ kind: v.literal('gitlab-commit'), host: v.string(), project: v.string(), sha: v.string() }),
  v.object({ kind: v.literal('paste'), hash: v.string() }),
  /** A local repository (its root path) at a target in git revision syntax; `''` is the working tree. */
  v.object({ kind: v.literal('local'), repo: v.string(), target: v.string() }),
])
export type SourceRef = v.InferOutput<typeof SourceRefSchema>

/** The cache key for a ref - the only place a key is derived. */
export function serializeRef(ref: SourceRef): string {
  switch (ref.kind) {
    case 'github-pr':
      return `github:${ref.owner}/${ref.repo}#${ref.number}`
    case 'github-compare':
      return `github:${ref.owner}/${ref.repo}@${ref.base}...${ref.head}`
    case 'github-commit':
      return `github:${ref.owner}/${ref.repo}@${ref.sha}`
    case 'gitlab-mr':
      // A host has no `/` and a project path no `!`, so the three parts can't run into each other.
      return `gitlab:${ref.host}/${ref.project}!${ref.iid}`
    case 'gitlab-compare':
      // A project path has no `@` and a ref no `..`, so a compare never reads as a commit.
      return `gitlab:${ref.host}/${ref.project}@${ref.base}...${ref.head}`
    case 'gitlab-commit':
      return `gitlab:${ref.host}/${ref.project}@${ref.sha}`
    case 'paste':
      return `paste:${ref.hash}`
    case 'local':
      // Both parts are free text (paths, `a...b`): escaped so no two refs normalize to one storage key.
      return `local:${encodeURIComponent(ref.repo)}@${encodeURIComponent(ref.target)}`
  }
}

/** A single commit is reached from the diff it belongs to, so it stays out of the recent list. */
export function isListed(ref: SourceRef): boolean {
  switch (ref.kind) {
    case 'github-commit':
    case 'gitlab-commit':
      return false
    case 'gitlab-compare':
      // Two full shas are the changes since a reviewed head, opened from the merge request itself.
      return !(isFullSha(ref.base) && isFullSha(ref.head))
    case 'local':
      return parseTarget(ref.target).kind !== 'commit'
    default:
      return true
  }
}

/** A full commit id (SHA-1 or SHA-256) names one commit for good; a branch, tag or short sha can move. */
export function isFullSha(name: string): boolean {
  return /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(name)
}

/** Secrets a source may need, read on every use so a token saved later applies at once. */
export interface Credentials {
  githubToken: () => Promise<string | undefined>
  /** The token for one GitLab instance; a token is never offered to a host it wasn't saved for. */
  gitlabToken?: (host: string) => Promise<string | undefined>
  /** Notify the active view synchronously without exposing the replacement token. */
  onGitlabTokenChange?: (host: string, invalidate: () => void) => void
}

export function staticCredentials(githubToken?: string): Credentials {
  return { githubToken: async () => githubToken }
}

/**
 * One diff's origin, bound to its target and credentials. Optional members are
 * capabilities: a source without `fingerprint` is never checked for staleness.
 */
export interface DiffSource {
  /** Cache key, known before fetching (a paste hashes its text). */
  key: () => Promise<string>
  fetch: () => Promise<DiffsPayload>
  /** Bind review positions to the diff on screen, including cache hits. */
  onDisplay?: (diff: DiffsPayload) => void
  /** Cheap probe compared against the cached diff's head sha to detect new commits. */
  fingerprint?: () => Promise<string>
  /** A file's full content at one of the diff's `base`/`head` shas; `undefined` when the file doesn't exist there. */
  loadFile?: (path: string, sha: string) => Promise<string | undefined>
  /** Who the credentials act as, and whether they may write back; `undefined` when anonymous. */
  viewer?: () => Promise<Viewer | undefined>
  onCredentialsChange?: (invalidate: () => void) => void
  reviews?: ReviewsApi
  sharing?: SharingApi
  /** The credential a failed load can be retried with, so the view can offer to enter it. */
  auth?: 'github-token' | 'gitlab-token'
}

export interface Viewer {
  login: string
  /** What the credentials claim; a write can still be refused (`writeForbidden`). */
  canWrite: boolean
}

/**
 * Review threads and review submission for a diff that has a review lifecycle.
 * Writes throw the `writeForbidden` diagnostic when the credentials may not write here.
 */
export interface ReviewsApi {
  /** Private, independently publishable comments. Never included in the shared review cache. */
  drafts?: ReviewDraftsApi
  /** What the source's review model has; the view offers only what is `true`. */
  supports: {
    /** Draft comments held back until the review is submitted. */
    pendingReview: boolean
    requestChanges: boolean
  }
  fetch: (signal?: AbortSignal) => Promise<ReviewData>
  /** `single` posts at once; `review` starts the viewer's pending review, or adds to `pendingReview` when given. */
  addComment: (input: { target: ReviewDraftTarget, body: string, mode: 'single' | 'review', headSha: string, pendingReview?: { nodeId: string } }, signal?: AbortSignal) => Promise<void>
  reply: (rootCommentId: number, body: string, signal?: AbortSignal) => Promise<void>
  editComment: (commentId: number, body: string, signal?: AbortSignal) => Promise<void>
  deleteComment: (commentId: number, signal?: AbortSignal) => Promise<void>
  resolveThread: (threadId: string, signal?: AbortSignal) => Promise<void>
  /** Reopens a resolved thread, where the source can. */
  unresolveThread?: (threadId: string, signal?: AbortSignal) => Promise<void>
  /**
   * Submits `pendingReview` when given, else a review with no draft comments.
   * `headSha` is the head of the diff on screen; a source that can pins an approval to it.
   */
  submitReview: (verdict: ReviewVerdict, body: string, pendingReview?: { id: number }, headSha?: string, signal?: AbortSignal) => Promise<void>
  discardPendingReview: (pendingReview: { id: number }) => Promise<void>
  /** Withdraws the viewer's approval, where the source can. */
  revokeApproval?: (signal?: AbortSignal) => Promise<void>
}

/** Shared AI analyses posted alongside a diff, one per user (see plans/07). */
export interface SharingApi {
  /** Newest first; best-effort, one request. */
  list: (signal?: AbortSignal) => Promise<SharedAnalysisComment[]>
  /** Posts or updates `login`'s comment; `remembered` is the comment a previous share returned. */
  upsert: (login: string, analysis: SharedAnalysis, remembered?: { id: number }, signal?: AbortSignal) => Promise<{ id: number, url: string }>
}

/** A private note as last seen by the reviewer. The revision identifies that exact preview. */
export interface ReviewDraft {
  id: number
  body: string
  revision: string
  target?: ReviewDraftTarget
  /** Only set when the provider can publish this note on the specified diff. */
  headSha?: string
}

export interface ReviewDraftsApi {
  list: (signal?: AbortSignal) => Promise<ReviewDraft[]>
  create: (target: ReviewDraftTarget, body: string, headSha: string, signal?: AbortSignal) => Promise<void>
  publish: (draft: ReviewDraft, headSha: string, signal?: AbortSignal) => Promise<void>
  discard: (draft: ReviewDraft, signal?: AbortSignal) => Promise<void>
}

# Plan 14. GitLab review interactions

This extends [Plan 12](./12-gitlab-merge-requests.md). The diff header opens
resolved discussions and the viewer's private drafts. The two lists have
different lifetimes and permissions.

## Discussions

The header's resolved count opens resolved diff discussions, including
threads that no longer have an anchor in the current diff. Top-level MR
notes remain review summaries as described in Plan 12. The file view
continues to show open, current threads inline. A reopened thread returns
there only if it still has a line in the diff.

The GitLab normalizer considers a discussion resolved when all its resolvable
notes are resolved. Without any resolvable notes the state is unknown. The
store and card require a known state, a thread ID and a submitted thread.
Reopening also requires the source's optional `unresolveThread` operation.
The store enforces write access even when an action is invoked directly.
GitLab makes the final permission decision. A forbidden write disables
further writes for that session.

## Viewer changes

Changing the token or leaving the view cancels the current session. Every
GitLab review and sharing request carries that session through to the final
write. Cancellation cannot undo a request GitLab has already accepted. For
example, an approval can succeed before the session ends, but the app
won't send the accompanying summary as the next viewer.

The cache records the login alongside a shared analysis note's ID. The
app reuses the ID only for that login. When the owner is missing or differs,
it looks for the current viewer's note before posting. Responses from an
ended session cannot replace the new viewer's draft list or note.

## Private draft notes

GitLab's [Draft Notes API](https://docs.gitlab.com/api/draft_notes/) gives
each note its own ID. The optional `ReviewsApi.drafts` exposes those notes
separately from GitHub's pending review. The viewer's draft list stays in
memory outside the diff cache. Without an authenticated viewer the store
skips this request. Clearing or replacing the token immediately clears the
viewer, drafts and selection, cancels pending draft requests and rechecks
permissions. A failed listing leaves immediate comments available.

| Intent                         | Operation relative to the merge request                       |
| ------------------------------ | ------------------------------------------------------------- |
| Save an inline draft           | `POST draft_notes` with `note` and the loaded diff's position |
| Post immediately               | `POST discussions` with `body` and the position               |
| Review private drafts          | Paginated `GET draft_notes`                                   |
| Check a selected preview       | `GET draft_notes/:id` before each write                       |
| Publish one confirmed draft    | `PUT draft_notes/:id/publish`                                 |
| Discard one confirmed draft    | `DELETE draft_notes/:id`                                      |
| Approve the displayed revision | `POST approve` with the displayed head SHA                    |

The composer keeps the immediate comment action and its keyboard shortcut.
Saving a draft requires **Save draft**. Submitting a summary, approving or
revoking approval leaves drafts alone.

The reviewer selects individual notes, reviews the selected text and count,
then confirms publish or discard. The client never calls `bulk_publish`.
Older instances can publish every pending draft through that endpoint.
Each selected note is fetched again and compared with the preview, including
the text and position. A changed draft requires another selection.

Only standalone text notes pinned to the displayed head can be published
here. General notes, replies, drafts that resolve a discussion and drafts on
older revisions remain visible for inspection or confirmed deletion. Use
GitLab to review their context before publishing them.

Before placing a comment or draft, the provider checks the live merge
request against the base, start and head SHAs of the displayed diff, even
on a cache hit. A cached diff without a start SHA must be refreshed before
placing or publishing a comment. Publication also compares
the saved position's base and start SHAs. The single-note publish endpoint
has no conditional SHA parameter. A concurrent edit or push between these
reads and the write can still race the client. Approval keeps its separate
server-side SHA check.

Writes run in selection order and stop on failure. The store reloads drafts,
refreshes discussions after a publish attempt and reports how many writes
completed. A lost response can hide a successful write. Check GitLab and
refresh before retrying. No automatic retry or rollback runs.

## Terminology

The app selects complete translated sentences with `reviewKey` in
`host-name.ts`. GitLab variants live under `gitlabReview` in each locale.
List rows use `!iid` for merge requests and `#number` for pull requests.
The views use the same store capabilities for review actions across hosts.

## Verification

The fixture suite in `packages/app/src/components/diff/GitlabReview.test.ts`
uses a mock REST transport, the GitLab source, the diff store and a mounted
header. It needs no credentials or network access.

### Optional authenticated smoke check

No target is configured, and no live requests run automatically. Use only a
disposable project and merge request you control. Before starting, record
the exact host, full project path, MR IID, source head SHA and reviewer in
your private test session. Stop if any value is missing or mismatched.
Use an isolated browser profile and a build configured for that host.
Keep tokens out of URLs, command lines, screenshots and recordings.

1. Prepare an open disposable MR with a small text change and an existing
   resolved discussion. Use a reviewer other than the author. Open the
   project list and check the `!iid` link, then open
   `/gl/<full-project-path>/-/merge_requests/<iid>`. Compare its title,
   project, head and changed line with GitLab.
2. With a `read_api` token, open the resolved count. Check that the thread
   is readable and that reopen, edit, delete, draft creation and approval
   are unavailable. Stop here for the default read-only check.
3. **Only with explicit permission to write to that exact disposable MR**,
   switch to a permitted reviewer with the `api` scope. Recheck the target
   and head. Stop if the account already has unrelated drafts or an
   approval on this MR. Reopen the resolved discussion, check it in GitLab,
   then resolve it again.
4. Save two uniquely named inline drafts. Reload and check both in
   **Private drafts**. Use a second viewer to confirm they remain private.
   Post a separate immediate comment and check that only it is visible.
5. Select the first draft, choose **Publish selected**, then cancel. Check
   both remain private. Repeat and confirm. Check only the first appeared
   in GitLab. Repeat the cancel and confirm steps with **Discard selected**
   for the second draft. Check it was deleted without posting.
6. Save another draft. With its confirmation open, edit the draft in GitLab.
   Confirm the old preview and check the app stops and reloads the new text.
   If the project permits approval, approve the displayed SHA, check the
   draft is still private, then revoke the test approval.
7. If a new commit to the disposable branch is also authorized, advance the
   MR while the old diff is open. Try publishing the old draft and verify
   no note appears. Refresh and inspect its position in GitLab, which can
   move surviving positions forward. Remove only test data you created and
   discard the isolated profile.

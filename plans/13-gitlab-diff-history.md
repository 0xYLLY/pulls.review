# Plan 13: GitLab diff history

Status: **built**. Builds on Plan 12. Covers GitLab only: GitHub pull requests,
compares and commits, local reviews and pastes behave as before.

## Why

A merge request is reviewed more than once. Between two passes the author pushes
fixes, and the reviewer wants to read what changed since their last pass, or one
commit at a time. GitHub refs could already do the second. A GitLab merge request
could not, and GitLab's own commit and compare pages had no route of their own.

## Scope

- `/gl/{namespace...}/{project}/-/commit/{sha}` opens one commit against its
  first parent.
- `/gl/{namespace...}/{project}/-/compare/{base}...{head}` opens what `head`
  adds since it forked from `base`.
- A merge request lists its commits, and `?commit=<sha>` opens one of them, as a
  pull request does.
- The viewer can mark a merge request's current head as reviewed up to. Once the
  head moves past it, `?since=<sha>` on the merge request opens only what came
  after.
- Pasted URLs: `/-/commit/{sha}` (with any page after it),
  `/-/compare/{base}...{head}`, `/-/compare?from={base}&to={head}`, and a merge
  request's `/diffs?commit_id={sha}`, which opens the merge request at that
  commit.

Every view added here is read-only. A commit, a compare and the changes since a
review have no threads, no approvals and no sharing.

## Refs and keys

| Ref                                                     | Key                                       |
| ------------------------------------------------------- | ----------------------------------------- |
| `{ kind: 'gitlab-commit', host, project, sha }`         | `gitlab:{host}/{project}@{sha}`           |
| `{ kind: 'gitlab-compare', host, project, base, head }` | `gitlab:{host}/{project}@{base}...{head}` |

A project path holds no `@`, and a git ref holds no `..`. A compare key therefore
never reads as a commit key, and neither reads as a merge request's
`gitlab:{host}/{project}!{iid}`. The host is part of every key, as in Plan 12.

`isListed` leaves out a commit, and a compare whose two ends are full shas: that
is the changes since a review, reached from its merge request.

## Routes

A ref is text a path cannot always hold: a branch may contain `#`, `?`, `%`, `+`,
spaces or non-ASCII letters. `routeForRef` escapes each ref with
`encodeURIComponent`. The router matches the escaped path and decodes the
params, so every ref round-trips. A compare's refs keep their slashes, which its
`(.+\.\.\..+)` param takes. A commit's one segment escapes them as `%2F`.

A ref on another instance formats as `/gl/@{host}/...`, which no route matches,
as for a merge request.

## Reading a commit

`GET repository/commits/:sha`, then `GET repository/commits/:id/diff` for the id
it resolved to, so both halves describe one commit. The base is the first
parent. A root commit has none. The page renders the commit message as plain
text so that opening a commit never loads images from its message.

`:sha` is the name as given. A full sha (40 or 64 hex digits) never changes, so
the source has no fingerprint. Any other name (a short sha, a branch, a tag) may
move: the source fingerprints it by the commit it resolves to now.

## Reading a compare

Both ends are resolved to commits first. Then, in parallel,
`GET repository/merge_base` for the old side and
`GET repository/compare?from=&to=&straight=false`, which diffs the head against
that merge base. The payload names its base and head by the refs as given and by
the shas they resolved to. The compare is fingerprinted by the commit its head
names now. Only a compare of two full shas has no fingerprint: a branch base can
move under a fixed head (merging the topic into it empties the diff), so that
compare keeps a Refresh button, though moving the base alone is not flagged as
stale.

Only a merge-base compare is read. A pasted `straight=true` compare, or one with
`from_project_id` (a fork's base), is a different diff, so it opens the project
instead.

## Files

Both sources reuse the merge request's file normalizer, without a raw diff:
neither endpoint offers one.

- A file with a patch is keyed by a hash of its paths and patch, as a merge
  request's is when its instance has no raw diff.
- A file without one (binary, a pure rename, left out) is keyed by the two
  commits the diff compares and its path: `{base}..{head}:{path}`. A merge
  request keys such a file by its head alone, so a commit's binary file never
  shares a reviewed mark with the merge request's file at the same head. Storage
  lists such a key with each `/` read as `:`, so pruning marks after an eviction
  compares keys in that form.
- A patch GitLab left out (`collapsed`, `too_large`) keeps its file, marked
  `truncated`.
- A compare with `compare_timeout` is marked `incomplete`, shown as a banner.

## Changes since a review

### The baseline

The commit menu marks the merge request's current head as reviewed up to, and
clears the mark. The mark is the head's sha, stored on the cached diff's
metadata as `reviewBaseline`, so it belongs to one merge request on one host.
`putDiff` keeps it across a refetch. It is set and cleared only by the viewer:
approving, commenting or marking files reviewed leaves it alone.

The menu appears on a merge request with a single commit too. There it has no
commit list, only the baseline.

### The view

`?since=<sha>` opens what the merge request's head adds after `<sha>`, as a
second store on the same page, like `?commit=`. A commit wins when both are in
the query, and choosing either clears the other. The view opens once the merge
request has loaded, because it needs the head. It is the compare of two full
shas (`createGitlabReviewDeltaSource`), titled by their short forms. It is cached
under its own key, `since-review:{compare key}`. The prefix keeps a branch name
from producing the same key. A cache hit skips the ancestry check below.

The view follows the merge request. A newer head (or a force push) shows as the
merge request's stale banner here, and Refresh refetches the merge request, which
rebuilds the view against the new head. If that refresh fails, the view shows
the error and Retry fetches the merge request again. While GitLab is preparing
the diff, the merge request may have no head. The page then offers a retry and
a link to the full diff.

That compare is only the changes since the review while the baseline is still in
the head's history. The source checks it: the merge base of the two shas must be
the baseline itself.

- **Rebased or force-pushed.** The merge base differs, and a compare would mix
  in the target branch's changes. The source fails with
  `reviewBaselineRewritten`.
- **Gone.** GitLab answers the baseline with 404 or 400. The source fails with
  `reviewBaselineUnavailable`.

Either way, the page says why and offers the full diff and a retry. The baseline
is kept until the viewer marks a new one. The merge request's reviewed marks are
keyed by blob sha (Plan 12), so files that did not change keep theirs in the full
diff.

A file marked reviewed in this view is marked under its own key (above). That key
is a hash of this view's patch, not the merge request's blob sha, so the mark
does not carry over to the merge request's file. Whether the two describe the
same content cannot be told from the API.

## Known gaps

- GitLab's commit and compare endpoints give no blob shas. A file's reviewed
  mark in a commit or compare view does not carry over to the merge request.
- GitLab stops listing a commit's or compare's files at an instance limit and
  says so only with `compare_timeout` on a compare. A commit cut at that limit
  is not marked incomplete.
- Anonymous compare requests list at most 100 commits.
- The baseline lives with the cached diff, so it goes when the cache evicts that
  entry (Plan 01's LRU budget).
- A compare is fingerprinted by its head. A base branch that moves without the
  head moving is not flagged as stale; Refresh picks it up.
- The baseline and the changes since a review exist only for a GitLab merge
  request. The same delta could serve a GitHub pull request; it is not offered.

## Verification

Response shapes were checked against GitLab's public API documentation and
anonymous reads of a public example project on gitlab.com: a commit, its diff, a
compare (commits listed oldest first, `commit` the head), a merge base, and the
404 or 400 answers for an unknown commit. Writes are not involved.

Covered by tests: keys, `isListed`, the URL parser, route round trips, the
commit, compare and delta sources against recorded shapes, the cached baseline,
and the commit view's `?commit=`/`?since=` handling.

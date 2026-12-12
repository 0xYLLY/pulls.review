# Plan 15: GitLab userscript

Status: **built**. Builds on Plan 12. A userscript opens the review of the merge
request on screen in a panel on its GitLab page.

## Why

Plan 12 reviews a merge request at `/gl/...` on the site. A reviewer still starts
on GitLab. The userscript puts the review beside the merge request without
copying a URL.

## Shape

The review stays on the site's own origin. The userscript adds an opener and a
drawer to the GitLab page, and the drawer frames
`{site}/gl/{project}/-/merge_requests/{iid}`.

- The GitLab page and the review MUST stay separate origins. The script refuses a
  configuration where they match.
- Nothing crosses between them: no `postMessage`, no token, no settings. The
  GitLab token and model keys live in the site's storage inside the frame.
  Browsers partition that storage by top-level site, so a reviewer enters them
  once in the drawer's Settings, apart from any they saved on the site itself.
- The frame exists only while the drawer is open. Closing it removes the frame.
- The script reads nothing from GitLab but its URL, `<html lang>` and the
  `gl-dark` class.

## Pages and navigation

`src/embed/gitlab/merge-request.ts` reads
`/{namespace...}/{project}/-/merge_requests/{iid}` and one tab below it
(`/diffs`, `/commits`, `/pipelines`). Subgroups nest to any depth; `-` is never
a namespace. Any other page hides the panel.

GitLab moves between tabs and merge requests without reloading. The script
reuses the GitHub embed's `watchLocation` (a DOM observer plus `popstate`). A
new tab of the same merge request keeps the frame; another merge request
reloads it. `start()` returns a teardown that disconnects the observer and
listeners and removes the panel. A second run on the same page does nothing.

## When GitLab refuses the frame

gitlab.com, and a self-managed instance with its content security policy on,
list the origins a page may frame in `frame_src`. A review site missing from
that list is blocked.

- A blocked frame raises `securitypolicyviolation` on the GitLab page. When
  the event is enforced and names exactly the site's origin, the script
  removes the frame and shows a notice. A report-only policy lets the frame
  load, so its reports leave the frame alone.
- A frame the site itself refuses (`frame-ancestors`) fails without any event.
  The drawer header therefore always shows an "Open in a new tab" link.
- gitlab.com does not list the site, so there the new tab is the way in.

## Interface

- The opener is a `<button>` with `aria-expanded` and `aria-controls`. Opening
  moves focus to the close button; Escape or the close button puts it back on
  the opener.
- The drawer is an `<aside>` with a label. Its left edge is a
  `role="separator"` that resizes by pointer, and by the arrow keys in 40px
  steps. The width is kept in the GitLab origin's `localStorage`. A drag
  ends on release, on `pointercancel`, on lost capture or when the drawer
  closes; each gives the frame its pointer input back.
- The frame has a `title` and `referrerpolicy="no-referrer"`.
- Strings are `embed.gitlab.*` in every locale. Only each locale's `embed`
  subtree is bundled. The language is GitLab's `<html lang>`, then the
  browser's.

`@antfu/design` components are Vue components. The userscript renders a few
plain DOM elements and ships no Vue, so it uses none of them. It does use the
design's UnoCSS tokens (`bg-base`, `color-base`, `border-base`, `op-fade`)
and Phosphor icons. The build generates their CSS with the site's UnoCSS
config and puts it in the panel's shadow root, so GitLab's styles and the
panel's never meet. The design preset refuses ad hoc z-index classes, so the
opener and drawer use the named `z-page-embed` layer from `uno.config.ts`.
The closed drawer keeps `display: none` through `[&[hidden]]:hidden`, since
`flex` would otherwise override the `hidden` attribute.

## Build and deployment

The site build (`vite build`, with or without the package scripts) emits
`dist/pulls-review-gitlab.user.js.template` through the `gitlabUserscript()`
plugin (`vite.config.gitlab.ts`). It bundles `src/embed/gitlab/main.ts` as one
unminified IIFE, inlined in the script: no `@require`, no `@connect`, no URL
of its own. The build fails if the bundle holds any module outside the
userscript's own, the locale files and core's locale list, so no dependency,
model SDK or app code can reach a GitLab page.

The template carries three placeholders:

| Placeholder              | Value                                | Used in                              |
| ------------------------ | ------------------------------------ | ------------------------------------ |
| `{{PR_SITE_ORIGIN}}`     | `https://host[:port]`, no path       | `@namespace`, update URLs, the frame |
| `{{PR_GITLAB_HOST}}`     | `host[:port]` of the GitLab instance | `@include`, the page origin check    |
| `{{PR_GITLAB_HOSTNAME}}` | the same host without its port       | `@match`                             |

The Docker image renders them when it starts (`docker/configure.sh`, from
`PR_GITLAB_HOST` and `PR_SITE_ORIGIN`) and serves the result at
`{site}/pulls-review-gitlab.user.js`. Without both values that path is a 404,
and the template itself is never served. The same step sends `frame-ancestors`
naming the GitLab origin and gives the site its runtime GitLab host, so the
framed site and the script agree on the instance. The image workflow
(`.github/workflows/gitlab-image.yml`) checks both cases against example
hosts.

`@match` carries the hostname because userscript managers differ on ports in
`@match`; `@include` carries the port. When the script runs it checks the
values again (`src/embed/gitlab/config.ts`) and does nothing if a placeholder
is left, a value has the wrong shape, the hostname disagrees with the host, or
the page's origin is not the GitLab origin.

`@version` is the app package's version, so a userscript manager updates the
script at a release, not at every deployment.

## Not built

- A tab in GitLab's own merge request tab bar. Its markup changes across GitLab
  versions; the fixed opener does not depend on it.
- Opening shared-analysis links inside the drawer, as the GitHub embed does.
- More than one GitLab instance per script.

## Verification

Unit tests (happy-dom): configuration checks, merge request paths, mounting,
host pinning, navigation, focus and keyboard, the CSP notice and teardown. A
build test bundles the template and checks its placeholders and that it names
no endpoint. It then runs the rendered script in a page on the configured host,
where the panel appears, and on another port, where it does not; the
unrendered template does nothing. The image workflow fetches the rendered
script from a container started with example hosts, and gets a 404 from one
started without them.

Not checked against a running GitLab instance or in a userscript manager.

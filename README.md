<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./packages/app/public/og-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="./packages/app/public/og.png">
  <img alt="pulls.review Open Graph image" src="./packages/app/public/og.png">
</picture>

# [pulls.review](https://pulls.review)

> [!WARNING]
> Heavily work in progress.

Pull request review made simple. Groups changed files, summarizes what matters, and reviews them one scope at a time.

## Use on Website

To use pulls.review on the website, simply visit [pulls.review](https://pulls.review) and follow the instructions to connect your GitHub account and start reviewing pull requests directly in your browser.

## Use with GitLab

Paste a gitlab.com merge request URL on [pulls.review](https://pulls.review), or open `pulls.review/gl/{group}/{project}/-/merge_requests/{number}` directly. A project URL lists its open merge requests.

- Public merge requests open without a token. GitLab only serves discussions to a token, so comments and shared analyses need one even there.
- For private projects, comments and approvals, add a personal access token under **Settings > GitLab**. Reading needs `read_api`. Commenting and approving need `api`. The browser sends the token only to the configured GitLab instance.
- **Add single comment** (Ctrl+Enter or ⌘+Enter) posts immediately. **Save draft** keeps an inline comment private. In **Private drafts**, select notes, review the preview and confirm publication or deletion. Approval leaves drafts private. The app doesn’t offer **Request changes** for GitLab.
- A merge request can be read one commit at a time from its commit menu. Commit and compare URLs open too: `/gl/{group}/{project}/-/commit/{sha}` and `/gl/{group}/{project}/-/compare/{base}...{head}`.
- To read only what changed since your last pass, choose **Mark reviewed up to** in the commit menu. After new pushes, **Changes since your review** shows what came after. If the merge request was rebased or force-pushed since, the page says so and offers the full diff.
- A build talks to one GitLab instance, gitlab.com by default. For a self-managed instance, build the site with `PR_GITLAB_HOST` set to its host and serve the result yourself:

  ```sh
  PR_GITLAB_HOST=gitlab.example.com:8443 PR_SITE_ORIGIN=https://review.example.com:9443 pnpm run build
  ```

  Or build it as a Docker image, which serves the site on port 80:

  ```sh
  docker build --build-arg PR_GITLAB_HOST=gitlab.example.com:8443 \
    --build-arg PR_SITE_ORIGIN=https://review.example.com:9443 -t pulls-review .
  docker run -p 127.0.0.1:8080:80 pulls-review
  ```

  The image build also takes its base images and npm registry as arguments (`NODE_IMAGE`, `NGINX_IMAGE`, `NPM_REGISTRY`), for a network that reaches them through its own mirrors.

  The instance must be reachable over HTTPS from the browser and allow cross-origin API requests, which GitLab does by default.

  Set `PR_SITE_ORIGIN` to the trusted HTTPS origin serving the review app, including any nonstandard port. Do not include credentials, a path, a query or a fragment. Private instances can read reviews without this setting, but sharing requires it. Only gitlab.com defaults to the public site. The GitLab image job takes its host and port from `CI_SERVER_FQDN` and its site from the `PR_SITE_ORIGIN` CI variable.

### Review from the merge request page

A self-managed deployment can serve a userscript that opens the review in a panel on each GitLab merge request page. The Docker image serves it when it starts with both `PR_GITLAB_HOST` and `PR_SITE_ORIGIN`; without them, it serves no script. A static build only emits `pulls-review-gitlab.user.js.template`. To serve the script from one, fill in its `{{PR_SITE_ORIGIN}}`, `{{PR_GITLAB_HOST}}` and `{{PR_GITLAB_HOSTNAME}}` placeholders as `docker/configure.sh` does. The site and GitLab must be on different origins.

1. Install a userscript manager such as Tampermonkey or Violentmonkey.
2. Open `https://<review site>/pulls-review-gitlab.user.js` and install the script.
3. Open a merge request on GitLab and select **Review changes** at the right edge of the page.

The review runs on the site, in a frame. Enter the GitLab token in the panel's **Settings**: the panel keeps its own settings, and the GitLab page never sees them.

GitLab may refuse to frame another site. A GitLab administrator allows it by adding the review site's origin to the `frame_src` directive of GitLab's content security policy (`gitlab_rails['content_security_policy']` in `gitlab.rb`), keeping the sources already listed. Until then, and on gitlab.com, use **Open in a new tab** in the panel's header.

### Analyze a merge request from GitLab CI

The optional `gitlab-analysis` job reads one merge request in the current project through the GitLab API. It sends the diff to a pinned internal model and saves the grouped result as the bot's note. It runs only in an explicitly enabled web pipeline on the protected default branch. Follow [Plan 16](./plans/16-gitlab-ci-analysis.md) to build the separate analysis image, restrict the runner's network and configure protected variables before enabling it.

### Download a Docker image for offline use

Each push to the fork's GitLab feature and integration branches builds a generic Linux amd64 image. Open **Actions → GitLab offline image**, select the run for the trusted commit, and download `pulls-review-linux-amd64-<commit>` within 14 days. Extract the ZIP and transfer both files to the offline machine.

On GitLab, set `SITE_OFFLINE_ARCHIVE=true` on a protected default branch with a trusted Docker runner. Download the generic archive from the `offline-image` job. The registry image remains specific to your installation.

From the extracted directory, set `sha` to the full commit ID from the run. Verify the transfer before loading the image.

```sh
sha='<commit>'
sha256sum -c "pulls-review-$sha.tar.gz.sha256" &&
  docker load -i "pulls-review-$sha.tar.gz" &&
  docker run --pull=never --rm -p 127.0.0.1:8080:80 \
    -e PR_GITLAB_HOST=gitlab.example.com:8443 \
    -e PR_SITE_ORIGIN=https://review.example.com:9443 "pulls-review:$sha"
```

Replace both example addresses with your internal services. Terminate TLS at the configured site origin and forward requests to `http://127.0.0.1:8080`. Loading and running this archive requires no registry access. The browser must reach the GitLab API. Keep external model providers disabled and restrict browser egress to approved internal services on isolated networks.

These public settings override image defaults at startup. Changing the host also clears the previous site's origin unless you supply a new one. Never put tokens or keys in either setting. Nginx allows framing by the site itself and the configured HTTPS GitLab origin. If a build includes the GitLab userscript template, both settings are required to serve `/pulls-review-gitlab.user.js`.

## Use in GitHub

You can optionally install userscript to enhance the GitHub interface with pulls.review features.

Go to [pulls.review](https://pulls.review/) and scroll down to the GitHub section to install the userscript.

## Analyze pull requests from CI (Experimental)

Instead of each reviewer spending their own model key, let a workflow analyze every pull request once and post the result as a PR comment. pulls.review picks the comment up automatically for everyone who opens the PR there. Re-runs on an unchanged PR skip the model call.

```yaml
# .github/workflows/pulls-review.yml
name: pulls.review
on:
  # The analysis only reads the diff through the API and never checks out PR code,
  # so `pull_request_target` is safe here and lets fork PRs get a comment too.
  pull_request_target:
    types: [opened, synchronize, reopened]

permissions:
  pull-requests: write

jobs:
  analyze:
    runs-on: ubuntu-latest
    steps:
      - uses: antfu/pulls.review@main
        with:
          api-key: ${{ secrets.VERCEL_AI_GATEWAY_API_KEY }}
```

With only the `api-key` input, the Action uses AI Gateway. Set `provider` when supplying an Anthropic or OpenAI-compatible key. Use `model` and `locale` to override their defaults.

To run GPT-6.1 Sol with Responses, use this step.

```yaml
- uses: antfu/pulls.review@main
  with:
    provider: openai-compatible
    api-key: ${{ secrets.OPENAI_API_KEY }}
    model: gpt-6.1-sol
    base-url: https://api.openai.com/v1
    openai-protocol: responses
```

Chat Completions is the default for OpenAI-compatible endpoints. On the site, choose the protocol in AI settings.

The action is a thin wrapper around the `@pulls.review/actions` CLI, which works anywhere a GitHub token and a model key are in the environment:

```sh
GITHUB_TOKEN=... ANTHROPIC_API_KEY=... npx @pulls.review/actions owner/repo#123
```

Every variable also has a `PULLS_REVIEW_*` form that takes precedence (`PULLS_REVIEW_GITHUB_TOKEN`, `PULLS_REVIEW_PROVIDER`, `PULLS_REVIEW_API_KEY`, `PULLS_REVIEW_MODEL`, `PULLS_REVIEW_BASE_URL`, `PULLS_REVIEW_LOCALE`); `npx @pulls.review/actions --help` lists everything.

Set `PULLS_REVIEW_OPENAI_PROTOCOL=responses` when running the CLI directly to use Responses with `openai-compatible`.

## Packages

| Package                                       | What it is                                                                           |
| --------------------------------------------- | ------------------------------------------------------------------------------------ |
| [`packages/app`](./packages/app)              | The site at [pulls.review](https://pulls.review) and the github.com embed.           |
| [`@pulls.review/core`](./packages/core)       | Fetching, parsing, grouping and summarizing diffs - runs in the browser and in Node. |
| [`@pulls.review/actions`](./packages/actions) | The CLI the GitHub Action runs.                                                      |
| [`pulls.review`](./packages/cli)              | The CLI for reviewing local Git changes in the browser.                              |

## Credits

Inspired heavily by [Linear's PR review guides](https://linear.app/docs/diffs#guides), thanks for the inspiration.

## Sponsors

<p align="center">
  <a href="https://cdn.jsdelivr.net/gh/antfu/static/sponsors.svg">
    <img src="https://cdn.jsdelivr.net/gh/antfu/static/sponsors.svg" alt="Sponsors"/>
  </a>
</p>

## License

MIT License

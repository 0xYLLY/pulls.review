# GitLab CI merge request analysis (Plan 16)

The optional `gitlab-analysis` job in [.gitlab-ci.yml](../.gitlab-ci.yml)
analyzes one open merge request in the project running the pipeline. The
GitLab entry in `@pulls.review/actions` reads the merge request through REST.
It never checks out the source branch, executes its files or loads its CI
configuration. It uses the existing LLM adapter and [shared note
format](./12-gitlab-merge-requests.md#sharing).

## Prepare a trusted image

Use a clean, reviewed default-branch revision on a trusted builder without
runtime secrets. The analysis image contains Node and the Actions CLI. The
offline site archive serves the web app and cannot run this job.

Set `NODE_IMAGE` to an approved Node 24 image by digest with npm, a POSIX
shell and the `node` user. Set `NPM_REGISTRY` to a trusted HTTPS mirror with
the pinned pnpm version and lockfile dependencies. Neither build argument
may contain credentials. From the repository root, build for the runner's
architecture.

```sh
docker build -f docker/analysis.Dockerfile \
  --build-arg NODE_IMAGE="$NODE_IMAGE" \
  --build-arg NPM_REGISTRY="$NPM_REGISTRY" \
  -t pulls-review-analysis .
```

Have the registry administrator provision the reviewed image in the runner's
private registry and record its immutable digest. Rebuild and review a new
digest to update the CLI. The job installs nothing and fetches no artifacts.
When using a separate project, copy just the reviewed job into that project's
protected default-branch configuration. Review the other jobs that run in
a web pipeline too. This repository's existing site build can publish an image
on the default branch independently of analysis.

## Isolate the job

- Use a dedicated, project-locked, protected runner tagged
  `pulls-review-analysis`. Disable untagged jobs, privileged mode, shared
  workspaces and access to the Docker socket. Restrict allowed images to
  the approved digest. Protect the default branch and review changes to CI
  configuration, includes, runner settings and the image before use.
- Disable pipeline variable overrides, debug tracing and access to protected
  resources from merge request pipelines. Only trusted maintainers should
  control project variables, the runner and the `pulls-review-analysis`
  environment. If other refs or jobs can access these secrets, leave this job
  disabled. The checks inside the CLI cannot protect a compromised runner.
- Restrict the job container's outbound network to trusted DNS, the GitLab
  API and the approved internal model service. Block public egress, metadata
  services and unapproved proxies. A custom DNS name cannot prove network
  isolation. Verify that the model service keeps prompts and completions
  inside the approved network and has appropriate retention controls.
- For private CAs, mount a read-only PEM bundle readable by the container
  user and set `NODE_EXTRA_CA_CERTS` to its in-container path before Node
  starts. Configure the builder, base image, registry client and runner to
  trust their respective CAs separately. Keep TLS verification enabled.

Mount a read-only file at `/etc/pulls-review/analysis.json` from runner
configuration, independent of CI variables and repository contents. Replace
the placeholders below with the exact GitLab project URL and internal
OpenAI-compatible API base. Use canonical HTTPS URLs without credentials,
query strings, fragments or trailing slashes. Include any nonstandard ports.
The model base may have a path such as `/v1`. Use an approved DNS name or
private IPv4 address.

```json
{
  "projectUrl": "https://gitlab.example.test/group/project",
  "modelBaseUrl": "https://models.example.test/v1"
}
```

Both pins must match at startup. The model transport permits only the
selected endpoint under the pinned base. Neither GitLab nor model requests
follow redirects.

## Configure and run

Use **protected** project variables. Keep the image, opt-in and IID available
when GitLab evaluates job rules. Scope the two secrets to the
`pulls-review-analysis` environment, **mask** them and disable variable
expansion. Never put them in the repository, image, commands, pipeline form,
job logs or artifacts.

| Variable                       | Value                                                                                                             |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| `PULLS_REVIEW_ANALYSIS_IMAGE`  | Full private registry image reference ending in `@sha256:` and the 64 lowercase hex digits of the approved digest |
| `PULLS_REVIEW_GITLAB_TOKEN`    | Masked, short-lived project bot token with `api` scope and minimum rights to read the MR and write its notes      |
| `PULLS_REVIEW_API_KEY`         | Masked credential for the internal model alone                                                                    |
| `PULLS_REVIEW_BASE_URL`        | Exact `modelBaseUrl` from the runner file                                                                         |
| `PULLS_REVIEW_MODEL`           | Explicit model ID safe to display in the note                                                                     |
| `PULLS_REVIEW_OPENAI_PROTOCOL` | Optional `chat-completions` (default) or `responses`                                                              |
| `PULLS_REVIEW_LOCALE`          | Optional supported summary language, default `en`                                                                 |
| `PR_SITE_ORIGIN`               | Trusted HTTPS review site configured for this GitLab instance, on a separate origin                               |
| `PULLS_REVIEW_MR_IID`          | Positive decimal MR number within this project, without the `!`                                                   |
| `PULLS_REVIEW_GITLAB_CI`       | Set to `true` only after checking all the above                                                                   |

The provider is fixed to OpenAI-compatible. No conventional provider keys,
public base URLs or model defaults are used. The model receives MR metadata,
file paths and patches. Treat its output as untrusted. It can quote source
text and is visible to everyone who can read the note.

Start a **web** pipeline from the GitLab UI on the protected default branch
without supplying variables. While enabled, every such pipeline can run the
job for the configured IID. Clear the opt-in after use. Cancel queued jobs
and revoke credentials if access needs to stop immediately.

## Publication and failure handling

The job verifies the viewer via `/user` and rejects known read-only scopes.
It scans the 100 most recently updated notes for that viewer's marked
analysis. A matching head skips the model and the write. An older analysis
is updated in place. A note outside that window may be missed. A project
resource group serializes runs.

The MR must remain open with matching live and diff head SHAs. Before each
POST or PUT, including after a deleted note, the CLI verifies that the target
branch and the base, start and head SHAs still match the original diff.
GitLab notes have no conditional SHA write, so a push or retarget after the
last read can still race the write. Only `{ headSha, result }` goes into the
shared payload. No transcript is shared.

After a push, compare the head shown in the note with the current MR head.
The app can flag an outdated result when it offers a choice of analyses.
Following the note link without a local analysis can load the shared result
directly without a warning. After a retarget, check the diff too. A change
of target can leave the head unchanged and the next run will skip that head.

The job reports only a fixed success or failure message. On failure, check
the protected settings, pins, CA trust, bot permissions, model availability
and current MR head privately. Inspect the note before retrying in case a
write succeeded but its response was lost. Keep tracing off. The regression
suite in `packages/actions/src/gitlab.test.ts` uses a mocked transport and
needs no live services or credentials.

The fork's [analysis image check](../.github/workflows/gitlab-analysis.yml)
builds a generic image with public Node and npm inputs. It starts the CLI
with networking disabled and no credentials, then checks for the exact
configuration refusal and exit code. It never publishes the analysis image
or includes it in the offline site archive.

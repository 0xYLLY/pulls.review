import type { RoutableRef } from './source-routes'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import { parentForRef, refFromRoute, repositoryRoute, repositoryRoutes, routeForRef, routeFromUrl, routes } from './source-routes'

const page = async () => ({})
const router = createRouter({ history: createMemoryHistory(), routes: [...repositoryRoutes(page), ...routes(page)] })

describe('source routes', () => {
  it.each<RoutableRef>([
    { kind: 'github-pr', owner: 'antfu', repo: 'diffs', number: '12' },
    { kind: 'github-compare', owner: 'antfu', repo: 'diffs', base: 'main', head: 'feat/nested-branch' },
    { kind: 'github-compare', owner: 'antfu', repo: 'diffs', base: 'v1.0.0', head: 'a1b2c3d' },
    { kind: 'github-commit', owner: 'antfu', repo: 'diffs', sha: 'a1b2c3d4' },
  ])('round-trips a $kind ref through its route', (ref) => {
    expect(refFromRoute(router.resolve(routeForRef(ref)))).toEqual(ref)
    expect(parentForRef(ref)).toEqual({ route: '/gh/antfu/diffs', label: 'antfu/diffs' })
  })

  it('does not take a non-numeric segment for a pull request', () => {
    expect(router.resolve('/gh/antfu/diffs/main').name).toBeUndefined()
  })

  it('gives a paste no route and no parent', () => {
    expect(routeForRef({ kind: 'paste', hash: 'abc' })).toBeUndefined()
    expect(parentForRef({ kind: 'paste', hash: 'abc' })).toBeUndefined()
  })

  it('reads PR, compare, commit, repo and PR-list URLs from github.com', () => {
    expect(routeFromUrl('https://github.com/antfu/diffs/pull/12/files')).toBe('/gh/antfu/diffs/12')
    expect(routeFromUrl('https://github.com/antfu/diffs/compare/main...feat/x')).toBe('/gh/antfu/diffs/compare/main...feat/x')
    expect(routeFromUrl('https://github.com/antfu/diffs/commit/a1b2c3d?diff=split')).toBe('/gh/antfu/diffs/commit/a1b2c3d')
    expect(routeFromUrl('github.com/antfu/diffs')).toBe('/gh/antfu/diffs')
    expect(routeFromUrl('https://github.com/antfu/diffs/pulls')).toBe('/gh/antfu/diffs')
    expect(routeFromUrl('antfu/diffs#12')).toBe('/gh/antfu/diffs/12')
    expect(routeFromUrl('https://github.com/antfu/diffs/compare/main')).toBeUndefined()
    expect(routeFromUrl('https://example.com/antfu/diffs')).toBeUndefined()
  })

  it.each<Extract<RoutableRef, { kind: 'gitlab-mr' }>>([
    { kind: 'gitlab-mr', host: 'gitlab.com', project: 'group/project', iid: '12' },
    { kind: 'gitlab-mr', host: 'gitlab.com', project: 'group/sub-group/deeper/my.project', iid: '3' },
  ])('round-trips a merge request of $project through its route', (ref) => {
    const route = routeForRef(ref)
    expect(route).toBe(`/gl/${ref.project}/-/merge_requests/${ref.iid}`)
    expect(router.resolve(route).name).toBe('gitlab-mr')
    expect(refFromRoute(router.resolve(route))).toEqual(ref)
    expect(parentForRef(ref)).toEqual({ route: `/gl/${ref.project}`, label: ref.project })
  })

  it.each<Extract<RoutableRef, { kind: 'gitlab-compare' | 'gitlab-commit' }>>([
    { kind: 'gitlab-compare', host: 'gitlab.com', project: 'group/project', base: 'main', head: 'feature/x' },
    { kind: 'gitlab-compare', host: 'gitlab.com', project: 'group/sub/deeper/my.project', base: 'release/1.0', head: 'fix/#12?a=b' },
    { kind: 'gitlab-compare', host: 'gitlab.com', project: 'group/project', base: 'v1.0+build', head: '50%/feature x/ünï' },
    { kind: 'gitlab-compare', host: 'gitlab.com', project: 'group/project', base: '-/odd', head: 'with@at!bang' },
    { kind: 'gitlab-commit', host: 'gitlab.com', project: 'group/sub/project', sha: 'a'.repeat(40) },
    { kind: 'gitlab-commit', host: 'gitlab.com', project: 'group/project', sha: 'feature/x#1' },
  ])('round-trips a $kind ref of $project through its route', (ref) => {
    const route = routeForRef(ref)
    const resolved = router.resolve(route)
    expect(resolved.name).toBe(ref.kind)
    expect(refFromRoute(resolved)).toEqual(ref)
    expect(parentForRef(ref)).toEqual({ route: `/gl/${ref.project}`, label: ref.project })
  })

  it('spells a GitLab compare with its slashes, and escapes what a path cannot hold', () => {
    expect(routeForRef({ kind: 'gitlab-compare', host: 'gitlab.com', project: 'group/project', base: 'main', head: 'feature/x' }))
      .toBe('/gl/group/project/-/compare/main...feature/x')
    expect(routeForRef({ kind: 'gitlab-compare', host: 'gitlab.com', project: 'group/project', base: 'main', head: 'fix#1' }))
      .toBe('/gl/group/project/-/compare/main...fix%231')
    expect(routeForRef({ kind: 'gitlab-commit', host: 'gitlab.com', project: 'group/project', sha: 'feature/x' }))
      .toBe('/gl/group/project/-/commit/feature%2Fx')
  })

  it('reads commit and compare URLs from gitlab.com, and a merge request at one of its commits', () => {
    const sha = 'c'.repeat(40)
    expect(routeFromUrl(`https://gitlab.com/group/sub/project/-/commit/${sha}`)).toBe(`/gl/group/sub/project/-/commit/${sha}`)
    expect(routeFromUrl('https://gitlab.com/group/sub/project/-/compare/main...feature%2Fx')).toBe('/gl/group/sub/project/-/compare/main...feature/x')
    expect(routeFromUrl('https://gitlab.com/group/project/-/compare?from=main&to=feat')).toBe('/gl/group/project/-/compare/main...feat')
    expect(routeFromUrl('https://gitlab.com/group/project/-/compare/main...feat?straight=true')).toBe('/gl/group/project')
    expect(routeFromUrl(`https://gitlab.com/group/project/-/merge_requests/4/diffs?commit_id=${sha}`)).toBe(`/gl/group/project/-/merge_requests/4?commit=${sha}`)
  })

  it('keeps another instance\'s commits and compares out of the gitlab.com routes', () => {
    const route = routeForRef({ kind: 'gitlab-commit', host: 'gitlab.example.com', project: 'group/project', sha: 'abc' })
    expect(route).toBe('/gl/@gitlab.example.com/group/project/-/commit/abc')
    expect(router.resolve(route).name).toBeUndefined()
  })

  it('routes a repository and a project of the same path to different lists', () => {
    const github = router.resolve(repositoryRoute({ kind: 'github-repo', owner: 'group', repo: 'project' }))
    const gitlab = router.resolve(repositoryRoute({ kind: 'gitlab-project', host: 'gitlab.com', project: 'group/sub/project' }))

    expect([github.name, github.path]).toEqual(['github-repo', '/gh/group/project'])
    expect([gitlab.name, gitlab.path]).toEqual(['gitlab-project', '/gl/group/sub/project'])
    expect(gitlab.params.project).toBe('group/sub/project')
  })

  it('never takes a merge request path, or another page of a project, for a project list', () => {
    expect(router.resolve('/gl/group/project/-/merge_requests/12').name).toBe('gitlab-mr')
    expect(router.resolve('/gl/group/project/-/merge_requests').name).toBeUndefined()
    expect(router.resolve('/gl/group/project/-/merge_requests/abc').name).toBeUndefined()
    expect(router.resolve('/gl/group').name).toBeUndefined()
  })

  it('keeps another instance out of the gitlab.com routes', () => {
    const route = routeForRef({ kind: 'gitlab-mr', host: 'gitlab.example.com', project: 'group/project', iid: '12' })
    expect(route).toBe('/gl/@gitlab.example.com/group/project/-/merge_requests/12')
    expect(router.resolve(route).name).toBeUndefined()
    expect(router.resolve('/gl/@gitlab.example.com/group/project').name).toBeUndefined()
  })

  it('reads merge request, project and shorthand forms from gitlab.com', () => {
    expect(routeFromUrl('https://gitlab.com/group/subgroup/project/-/merge_requests/123')).toBe('/gl/group/subgroup/project/-/merge_requests/123')
    expect(routeFromUrl('https://gitlab.com/group/subgroup/project/-/merge_requests/123/diffs#note_1')).toBe('/gl/group/subgroup/project/-/merge_requests/123')
    expect(routeFromUrl('group/subgroup/project!123')).toBe('/gl/group/subgroup/project/-/merge_requests/123')
    expect(routeFromUrl('https://gitlab.com/group/subgroup/project')).toBe('/gl/group/subgroup/project')
    expect(routeFromUrl('https://gitlab.com/group/subgroup/project/-/merge_requests')).toBe('/gl/group/subgroup/project')
    expect(routeFromUrl('https://gitlab.example.com/group/project/-/merge_requests/1')).toBeUndefined()
  })

  it('reads a GitLab project named like the GitHub host as a GitLab one', () => {
    expect(routeFromUrl('https://gitlab.com/github.com/owner/-/merge_requests/1')).toBe('/gl/github.com/owner/-/merge_requests/1')
  })
})

describe('a build for a self-managed GitLab instance', () => {
  afterEach(() => {
    document.head.querySelector('meta[name="pr-gitlab-host"]')?.remove()
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  it('reopens a deployed note on the configured host with the requested author', async () => {
    document.head.insertAdjacentHTML('beforeend', '<meta name="pr-gitlab-host" content="gitlab.example.com:8443" data-site-origin="https://review.example.com:9443">')
    const { refFromRoute, router } = await selfManaged()
    const { GITLAB_SITE_ORIGIN } = await import('./gitlab-host')
    expect(GITLAB_SITE_ORIGIN).toBe('https://review.example.com:9443')
    const route = router.resolve('/gl/group/sub/project/-/merge_requests/5?from=ada%2Bbot')
    expect(route.query.from).toBe('ada+bot')
    expect(refFromRoute(route)).toEqual({ kind: 'gitlab-mr', host: 'gitlab.example.com:8443', project: 'group/sub/project', iid: '5' })
  })

  async function selfManaged(host = 'gitlab.example.com') {
    vi.stubEnv('PR_GITLAB_HOST', host)
    vi.resetModules()
    const built = await import('./source-routes')
    return { ...built, router: createRouter({ history: createMemoryHistory(), routes: [...built.repositoryRoutes(page), ...built.routes(page)] }) }
  }

  it('accepts equivalent HTTPS authorities but keeps other ports separate', async () => {
    const { routeFromUrl } = await selfManaged('GitLab.example.com:443')
    const path = '/Group/Project/-/merge_requests/5'
    expect(routeFromUrl(`https://gitlab.example.com${path}`)).toBe(`/gl${path}`)
    expect(routeFromUrl(`https://GITLAB.example.com:443${path}`)).toBe(`/gl${path}`)
    expect(routeFromUrl(`https://gitlab.example.com:8443${path}`)).toBeUndefined()
  })

  it('opens that instance under /gl/, and reads its URLs', async () => {
    const { refFromRoute, routeFromUrl, router } = await selfManaged()

    expect(routeFromUrl('https://gitlab.example.com/group/sub/project/-/merge_requests/5')).toBe('/gl/group/sub/project/-/merge_requests/5')
    expect(routeFromUrl('https://gitlab.example.com/group/sub/project')).toBe('/gl/group/sub/project')
    expect(refFromRoute(router.resolve('/gl/group/sub/project/-/merge_requests/5')))
      .toEqual({ kind: 'gitlab-mr', host: 'gitlab.example.com', project: 'group/sub/project', iid: '5' })
  })

  it('leaves gitlab.com to a build made for it', async () => {
    const { routeForRef, routeFromUrl, router } = await selfManaged()

    expect(routeFromUrl('https://gitlab.com/group/project/-/merge_requests/5')).toBeUndefined()
    const route = routeForRef({ kind: 'gitlab-mr', host: 'gitlab.com', project: 'group/project', iid: '5' })
    expect(route).toBe('/gl/@gitlab.com/group/project/-/merge_requests/5')
    expect(router.resolve(route).name).toBeUndefined()
  })
})

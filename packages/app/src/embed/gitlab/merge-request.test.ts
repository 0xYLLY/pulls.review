import { describe, expect, it } from 'vitest'
import { parseMergeRequestPath, reviewUrl } from './merge-request'

describe('parseMergeRequestPath', () => {
  it.each([
    ['/group/project/-/merge_requests/12', 'group/project', '12'],
    ['/group/sub/deeper/project/-/merge_requests/3', 'group/sub/deeper/project', '3'],
    ['/group/project/-/merge_requests/12/', 'group/project', '12'],
    ['/group/project/-/merge_requests/12/diffs', 'group/project', '12'],
    ['/group/project/-/merge_requests/12/commits', 'group/project', '12'],
    ['/group/project/-/merge_requests/12/pipelines', 'group/project', '12'],
    ['/my.group/my-project_1/-/merge_requests/7', 'my.group/my-project_1', '7'],
  ])('reads %s', (pathname, project, iid) => {
    expect(parseMergeRequestPath(pathname)).toEqual({ project, iid })
  })

  it.each([
    '/group/project',
    '/group/project/-/merge_requests',
    '/group/project/-/merge_requests/new',
    '/group/project/-/merge_requests/12/diffs/extra',
    '/project/-/merge_requests/12',
    '/group/-/project/-/merge_requests/12',
    '/group/project/-/issues/12',
    '/-/merge_requests/12',
  ])('ignores %s', (pathname) => {
    expect(parseMergeRequestPath(pathname)).toBeUndefined()
  })
})

describe('reviewUrl', () => {
  it('opens the site\'s GitLab route for the merge request', () => {
    expect(reviewUrl('https://review.example.com:8443', { project: 'group/sub/project', iid: '3' }))
      .toBe('https://review.example.com:8443/gl/group/sub/project/-/merge_requests/3')
  })
})

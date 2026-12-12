import { mount, RouterLinkStub } from '@vue/test-utils'
import { expect, it } from 'vitest'
import { GITLAB_HOST } from '../../gitlab-host'
import { i18n } from '../../i18n'
import PullRequestRow from './PullRequestRow.vue'

it('keeps the MR author and assignees on the configured GitLab instance', () => {
  const row = mount(PullRequestRow, {
    props: {
      repository: { kind: 'gitlab-project', host: GITLAB_HOST, project: 'group/project' },
      pr: {
        number: 1,
        title: 'Review',
        url: '',
        state: 'open',
        labels: [],
        author: { login: 'author', avatarUrl: '' },
        assignees: [
          { login: 'reviewer' },
          { login: 'external', avatarUrl: 'https://avatars.example.org/avatar.png' },
          { login: 'local', avatarUrl: '/uploads/avatar.png' },
        ],
        createdAt: '2025-01-01T00:00:00Z',
        updatedAt: '2025-01-01T00:00:00Z',
        comments: 0,
      },
    },
    global: { plugins: [i18n], stubs: { RouterLink: RouterLinkStub } },
  })
  expect(row.findAll('[role="img"]').map(avatar => avatar.text())).toEqual(['A', 'R', 'E', ''])
  expect(row.findAll('img').map(image => image.attributes('src'))).toEqual([`https://${GITLAB_HOST}/uploads/avatar.png`])
})

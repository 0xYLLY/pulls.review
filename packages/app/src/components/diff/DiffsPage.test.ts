import type { DiffsPayload, GroupedResult } from '@pulls.review/core/types'
import { mount, shallowMount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import partiallyReviewed from '../../../test/fixtures/synthetic/partially-reviewed.json'
import { i18n, t } from '../../i18n'
import { createMockDiffsStore } from '../../stores/mock-diffs-store'
import DiffsPage from './DiffsPage.vue'

const setup = vi.fn()

// happy-dom's `document` is not an `instanceof Document`, unlike a browser's.
vi.stubGlobal('Document', document.constructor)

vi.mock('../../state/group-nav', async (importOriginal) => {
  const { ref } = await import('vue')
  return { ...await importOriginal<typeof import('../../state/group-nav')>(), isWide: ref(false), showGroupSidebar: ref(false) }
})

vi.mock('@pierre/diffs', async importOriginal => ({
  ...await importOriginal<typeof import('@pierre/diffs')>(),
  Virtualizer: class {
    setup = setup
    cleanUp() {}
  },
}))

const wrappers: ReturnType<typeof shallowMount>[] = []

afterEach(() => {
  wrappers.splice(0).forEach(wrapper => wrapper.unmount())
  vi.restoreAllMocks()
  document.body.innerHTML = ''
  setup.mockClear()
})

function mountPage(embedded: boolean, windowScroll?: boolean) {
  const store = createMockDiffsStore({ diff: partiallyReviewed.diff as DiffsPayload, grouped: partiallyReviewed.grouped as GroupedResult })
  const host = document.createElement('div')
  document.body.append(host)
  const container = document.createElement('div')
  ;(embedded ? host.attachShadow({ mode: 'open' }) : host).append(container)
  // The embed passes `document` from a template ref that is still unset when this mounts,
  // so the prop is the window's document in both cases.
  wrappers.push(shallowMount(DiffsPage, { props: { store, document, windowScroll }, global: { plugins: [i18n] }, attachTo: container }))
}

describe('diffsPage virtualizer root', () => {
  it('watches its own scroller inside a shadow root', () => {
    mountPage(true)
    const root = setup.mock.calls[0]![0] as HTMLElement
    expect(root).toBeInstanceOf(HTMLElement)
    expect(root.getRootNode()).toBeInstanceOf(ShadowRoot)
  })

  it('watches the window inside a shadow root when windowScroll is enabled', () => {
    mountPage(true, true)
    expect(setup).toHaveBeenCalledWith(document)
  })

  it('watches the window on the site', () => {
    mountPage(false)
    expect(setup).toHaveBeenCalledWith(document)
  })
})

it('shows GitLab commit messages as text without loading Markdown or HTML images', () => {
  const description = '![badge](https://example.com/badge.png)\n<img src="https://example.com/image.png">'
  const store = createMockDiffsStore({
    diff: {
      ...partiallyReviewed.diff as DiffsPayload,
      ref: { kind: 'gitlab-commit', host: 'gitlab.com', project: 'group/project', sha: 'abc123' },
      description,
    },
    grouped: partiallyReviewed.grouped as GroupedResult,
  })
  const wrapper = shallowMount(DiffsPage, { props: { store, document }, global: { plugins: [i18n] }, attachTo: document.body })
  wrappers.push(wrapper)

  expect(wrapper.text()).toContain(description)
  expect(wrapper.find('img').exists()).toBe(false)
})

describe('diffsPage drawer navigation', () => {
  const paths = ['a/index.ts', 'b/"index".ts']

  function mountDrawerPage() {
    const diff = partiallyReviewed.diff as DiffsPayload
    const store = createMockDiffsStore({
      diff: { ...diff, files: paths.map(path => ({ ...diff.files[0]!, path })) },
      grouped: {
        ...(partiallyReviewed.grouped as GroupedResult),
        groups: [{
          key: 'chapter',
          label: 'Chapter',
          filePaths: [],
          children: [{ key: 'child', label: 'Subgroup', filePaths: paths }],
        }],
      },
    })
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(700)
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(336)
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {})
    const wrapper = mount(DiffsPage, {
      props: { store, document },
      global: { plugins: [i18n], stubs: { DiffsHeader: true, FileDiff: true, FileTree: true, ChatWidget: true } },
      attachTo: document.body,
    })
    wrappers.push(wrapper)

    async function selectRow(matches: (button: HTMLButtonElement) => boolean) {
      await wrapper.get(`button[aria-label="${t('file.openFileTree')}"]`).trigger('click')
      await nextTick()
      const buttons = document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')
      const button = [...buttons].find(matches)
      expect(button, document.querySelector('[role="dialog"]')?.textContent ?? 'Drawer missing').toBeDefined()
      button!.click()
      await nextTick()
      await nextTick()
      expect(document.querySelector('[role="dialog"]')).toBeNull()
    }
    return { wrapper, scroll, selectRow }
  }

  it('scrolls to the selected path within its group when two files share a blob', async () => {
    const { scroll, selectRow } = mountDrawerPage()
    const markers = document.querySelectorAll<HTMLElement>('#group-child [data-file-start]')
    const target = markers[1]!
    // A matching marker outside the selected group must not win either.
    document.body.prepend(target.cloneNode())
    target.style.scrollMarginTop = '0px'
    target.getBoundingClientRect = () => new DOMRect(0, 500, 100, 0)

    await selectRow(button => button.title === paths[1])

    expect(scroll.mock.contexts.at(-1)).toBe(target)
    target.getBoundingClientRect = () => new DOMRect()
    document.dispatchEvent(new Event('scrollend'))
  })

  it('reopens a collapsed chapter and subgroup before scrolling to the subgroup', async () => {
    const { wrapper, scroll, selectRow } = mountDrawerPage()
    await wrapper.get('#group-child button[aria-expanded]').trigger('click')
    await wrapper.get('#group-chapter > header button[aria-expanded]').trigger('click')
    expect(document.getElementById('group-child')).toBeNull()

    await selectRow(button => button.textContent?.includes('Subgroup') ?? false)

    const child = document.getElementById('group-child')!
    expect(child.querySelector('[data-file-start]')).not.toBeNull()
    expect(scroll.mock.contexts.at(-1)).toBe(child)
    child.style.scrollMarginTop = '0px'
    document.dispatchEvent(new Event('scrollend'))
  })
})

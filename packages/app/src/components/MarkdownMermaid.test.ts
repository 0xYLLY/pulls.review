import { mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import MarkdownMermaid from './MarkdownMermaid.vue'

it('renders a diagram as SVG', () => {
  const wrapper = mount(MarkdownMermaid, { props: { content: 'graph LR\n  A --> B' } })

  expect(wrapper.find('svg').exists()).toBe(true)
  expect(wrapper.find('pre').exists()).toBe(false)
})

it('keeps the source as a code block when the diagram cannot be rendered', () => {
  const content = 'not a diagram'
  const wrapper = mount(MarkdownMermaid, { props: { content } })

  expect(wrapper.find('svg').exists()).toBe(false)
  expect(wrapper.find('pre').text()).toBe(content)
})

it('reads its palette from CSS variables so the SVG survives a theme flip', () => {
  const wrapper = mount(MarkdownMermaid, { props: { content: 'graph LR\n  A --> B' } })

  expect(wrapper.html()).toContain('--bg:var(--mermaid-background)')
  expect(wrapper.html()).toContain('--fg:var(--mermaid-foreground)')
})

it('does not turn markup in labels into elements', () => {
  const wrapper = mount(MarkdownMermaid, {
    props: { content: 'graph LR\n  A["<img src=x onerror=alert(1)><script>alert(1)</script>"] --> B' },
  })

  expect(wrapper.find('svg').exists()).toBe(true)
  expect(wrapper.find('img, script, foreignObject').exists()).toBe(false)
  expect(wrapper.html()).not.toContain('onerror=alert(1)>')
})

// The diagram source comes from whoever wrote the description, and the SVG is inlined with v-html.
// happy-dom drops most of an inline SVG, so this reads the markup v-html is given.
it('fetches no fonts from Google', () => {
  const setInnerHTML = vi.spyOn(Element.prototype, 'innerHTML', 'set')
  mount(MarkdownMermaid, { props: { content: 'graph TD\n  A["<img src=x onerror=alert(1)>"] --> B' } })
  const svg = String(setInnerHTML.mock.calls.at(-1)?.[0])
  setInnerHTML.mockRestore()

  expect(svg).toContain('<svg')
  expect(svg).toContain('&lt;img')
  expect(svg).not.toContain('<img')
  expect(svg).not.toContain('@import')
})

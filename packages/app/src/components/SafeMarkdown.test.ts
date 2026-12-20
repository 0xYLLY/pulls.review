import { flushPromises, mount } from '@vue/test-utils'
import { expect, it } from 'vitest'
import { defineComponent, h, Suspense } from 'vue'
import SafeMarkdown from './SafeMarkdown'

/** `Markdown` renders from an async setup, so it needs a Suspense boundary. */
async function render(value: string) {
  const wrapper = mount(defineComponent(() => () => h(Suspense, null, { default: () => h(SafeMarkdown, { value }) })))
  await flushPromises()
  return wrapper
}

// Notes, descriptions and comments come from other people: their markup must not run in this origin.
it('drops event handlers from raw HTML', async () => {
  const wrapper = await render('hi <img src="x" onerror="alert(1)"> there')

  expect(wrapper.text()).toContain('hi')
  expect(wrapper.html()).not.toContain('onerror')
})

it('drops javascript: links', async () => {
  const wrapper = await render('[click](javascript:alert%281%29)')

  expect(wrapper.text()).toContain('click')
  expect(wrapper.find('a[href^="javascript"]').exists()).toBe(false)
})

it('drops tags that run script, restyle the page or post a form', async () => {
  const wrapper = await render([
    '<script src="https://evil.example/a.js"></script>',
    '<script>alert(1)</script>',
    '<iframe src="https://evil.example"></iframe>',
    '<style>body{display:none}</style>',
    '<base href="https://evil.example/">',
    '<form action="https://evil.example"><input name="t"></form>',
    '<svg><a><animate attributeName="href" values="javascript:alert(1)" /></a></svg>',
    'still here',
  ].join('\n\n'))

  expect(wrapper.text()).toContain('still here')
  for (const tag of ['script', 'iframe', 'style', 'base', 'form', 'svg'])
    expect(wrapper.find(tag).exists(), tag).toBe(false)
})

it('drops the author\'s style and class, so nothing can be laid over the app', async () => {
  const wrapper = await render([
    '<div style="position:fixed;inset:0;z-index:9999"><a href="https://evil.example">Sign in again</a></div>',
    '<p class="fixed inset-0 z-50">overlay</p>',
    '**bold**{style="position:fixed" class="fixed"}',
  ].join('\n\n'))

  expect(wrapper.text()).toContain('Sign in again')
  expect(wrapper.find('.comark-content [style]').exists()).toBe(false)
  expect(wrapper.find('.comark-content [class]').exists()).toBe(false)
})

it('still renders ordinary Markdown', async () => {
  const wrapper = await render('**bold** and [a link](https://gitlab.example.com/x)')

  expect(wrapper.find('strong').text()).toBe('bold')
  expect(wrapper.find('a').attributes('href')).toBe('https://gitlab.example.com/x')
})

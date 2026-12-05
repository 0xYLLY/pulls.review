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

it('still renders ordinary Markdown', async () => {
  const wrapper = await render('**bold** and [a link](https://gitlab.example.com/x)')

  expect(wrapper.find('strong').text()).toBe('bold')
  expect(wrapper.find('a').attributes('href')).toBe('https://gitlab.example.com/x')
})

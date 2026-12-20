import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { i18n } from '../../i18n'
import CommentComposer from './CommentComposer.vue'

function mountComposer(props: { hasPendingReview: boolean, reviewMode?: boolean, canDraft?: boolean }) {
  const wrapper = mount(CommentComposer, { props, global: { plugins: [i18n] } })
  const labels = () => wrapper.findAll('button').map(button => button.text())
  return { wrapper, labels }
}

describe('commentComposer', () => {
  it('offers a single comment or a review by default', () => {
    expect(mountComposer({ hasPendingReview: false }).labels()).toEqual(['Cancel', 'Add single comment', 'Start a review'])
    expect(mountComposer({ hasPendingReview: true }).labels()).toEqual(['Cancel', 'Add review comment'])
  })

  it('saves a private draft only on explicit selection and keeps the immediate shortcut', async () => {
    const { wrapper, labels } = mountComposer({ hasPendingReview: false, reviewMode: false, canDraft: true })
    expect(labels()).toEqual(['Cancel', 'Add single comment', 'Save draft'])
    await wrapper.find('textarea').setValue('check this')
    await wrapper.findAll('button')[2]!.trigger('click')
    await wrapper.find('textarea').trigger('keydown.enter', { ctrlKey: true })
    expect(wrapper.emitted('submit')).toEqual([['check this', 'draft'], ['check this', 'single']])
  })

  it('keeps the text and Cancel available after a refused write', async () => {
    const { wrapper } = mountComposer({ hasPendingReview: false, reviewMode: false, canDraft: true })
    await wrapper.get('textarea').setValue('keep this')
    await wrapper.setProps({ readOnly: true, error: 'Forbidden' })
    expect(wrapper.get('textarea').element.value).toBe('keep this')
    await wrapper.get('textarea').trigger('keydown.enter', { ctrlKey: true })
    await wrapper.get('textarea').trigger('keydown.enter', { metaKey: true })
    const buttons = wrapper.findAll('button')
    expect(buttons.map(button => button.element.disabled)).toEqual([false, true, true])
    expect(wrapper.emitted('submit')).toBeUndefined()
    await buttons[0]!.trigger('click')
    expect(wrapper.emitted('cancel')).toHaveLength(1)
  })

  it('posts at once, by button or shortcut, where the source has no pending reviews', async () => {
    const { wrapper, labels } = mountComposer({ hasPendingReview: false, reviewMode: false })
    expect(labels()).toEqual(['Cancel', 'Add single comment'])

    await wrapper.find('textarea').setValue('looks off')
    await wrapper.find('textarea').trigger('keydown.enter', { ctrlKey: true })
    await wrapper.findAll('button')[1]!.trigger('click')

    expect(wrapper.emitted('submit')).toEqual([['looks off', 'single'], ['looks off', 'single']])
  })
})

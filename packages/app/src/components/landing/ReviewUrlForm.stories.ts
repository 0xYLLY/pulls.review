import type { Meta, StoryObj } from '@storybook/vue3-vite'
import ReviewUrlForm from './ReviewUrlForm.vue'

const meta: Meta<typeof ReviewUrlForm> = {
  title: 'Landing/ReviewUrlForm',
  component: ReviewUrlForm,
}
export default meta

type Story = StoryObj<typeof ReviewUrlForm>

export const Default: Story = {}

export const Narrow: Story = {
  decorators: [() => ({ template: '<div class="w-72"><story /></div>' })],
}

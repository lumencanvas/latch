import { describe, it, expect, vi, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useAssetsStore } from '@/stores/assets'
import { flushPromises, mount } from '@vue/test-utils'
import AssetBrowser from '@/components/assets/AssetBrowser.vue'

vi.mock('@/services/database', () => ({
  assetStorage: { getAll: async () => [], getById: async () => undefined, save: async () => {} },
}))
vi.mock('@/services/assets/AssetStorage', () => ({
  assetStorageManager: {
    getThumbnailUrl: async () => null,
    uploadAsset: async (file: File) => {
      if (file.name === 'huge.mov') throw new Error('The quota has been exceeded.')
      const now = new Date()
      return {
        id: file.name,
        name: file.name,
        type: 'image',
        mimeType: 'image/png',
        size: 1,
        tags: [],
        createdAt: now,
        updatedAt: now,
      }
    },
  },
}))

beforeEach(() => {
  setActivePinia(createPinia())
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('asset browser errors', () => {
  it('says which dropped files could not be added and why, until dismissed', async () => {
    const store = useAssetsStore()
    const w = mount(AssetBrowser)
    await flushPromises()
    expect(w.find('[role="alert"]').exists()).toBe(false)

    const files = [new File(['1'], 'huge.mov'), new File(['2'], 'ok.png')]
    await w.find('.drop-zone').trigger('drop', { dataTransfer: { files } })
    await flushPromises()
    expect(store.assets.map((a) => a.id)).toEqual(['ok.png'])
    const alert = w.find('[role="alert"]')
    expect(alert.text()).toContain("Couldn't add huge.mov: The quota has been exceeded.")

    await w.find('button[aria-label="Dismiss"]').trigger('click')
    expect(w.find('[role="alert"]').exists()).toBe(false)
  })
})

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useAssetsStore } from '@/stores/assets'
import { mount } from '@vue/test-utils'
import AssetPickerControl from '@/components/controls/AssetPickerControl.vue'

vi.mock('@/services/database', () => ({
  assetStorage: { getAll: async () => [], getById: async () => undefined, save: async () => {} },
}))

beforeEach(() => {
  setActivePinia(createPinia())
})

describe('asset picker samples', () => {
  it('lists the samples that fit under the library, and picking one uses it at once and keeps it', async () => {
    const store = useAssetsStore()
    store.assets = [{ id: 'asset_1', name: 'mine.glb', type: 'rom', mimeType: '', size: 1, createdAt: new Date(), updatedAt: new Date(), tags: [] }]
    const add = vi.spyOn(store, 'addSample').mockResolvedValue(null)
    const w = mount(AssetPickerControl, { props: { modelValue: null, assetType: 'all', samples: 'avatar' } })
    await w.find('.asset-open').trigger('click')
    const group = w.find('[aria-label="Samples"]')
    expect(group.exists()).toBe(true)
    const names = group.findAll('.item-name').map((n) => n.text())
    expect(names).toEqual(expect.arrayContaining(['Robot (pink and black)', 'Moheeb', 'Boxy (VRM)']))
    expect(names).not.toContain('Dog') // a model, not an avatar
    expect(group.text()).toMatch(/CC0/)
    await group.findAll('.picker-item').find((b) => b.text().includes('Robot'))!.trigger('click')
    expect(w.emitted('update:modelValue')![0]).toEqual(['sample:robot'])
    expect(add).toHaveBeenCalledWith('sample:robot')
    // Its name shows before it's kept.
    await w.setProps({ modelValue: 'sample:robot' })
    expect(w.find('.preview-name').text()).toBe('Robot (pink and black)')
  })

  it('offers no samples to a picker that does not ask, and hides ones already kept', async () => {
    const store = useAssetsStore()
    const w = mount(AssetPickerControl, { props: { modelValue: null, assetType: 'all' } })
    await w.find('.asset-open').trigger('click')
    expect(w.find('[aria-label="Samples"]').exists()).toBe(false)
    store.assets = [{ id: 'sample:robot', name: 'robot.glb', type: 'rom', mimeType: '', size: 1, createdAt: new Date(), updatedAt: new Date(), tags: ['sample'] }]
    await w.setProps({ samples: 'avatar' })
    const names = w.find('[aria-label="Samples"]').findAll('.item-name').map((n) => n.text())
    expect(names).not.toContain('Robot (pink and black)')
    expect(w.find('.picker-list').text()).toContain('robot.glb') // listed with the library instead
  })
})

/** Bellows Workstation strips: a wired band is read-only; keyboard reset of macros; focus after removal. */
import { describe, it, expect, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { mount } from '@vue/test-utils'
import '@/stores/runtime'
import TrackListEditor from '@/components/controls/tracks/TrackListEditor.vue'
import { newTrack, type Track } from '@/services/audio/workstation/tracks'

const band = (): Track[] => [newTrack('bass', 't1'), { ...newTrack('lead', 't2'), sound: 'va', macros: { cutoff: 900 } }, newTrack('arp', 't3')]
const mountEd = (props: Record<string, unknown> = {}) =>
  mount(TrackListEditor, { props: { modelValue: band(), nodeId: 'n', styleId: 'lofi', ...props }, attachTo: document.body })
const last = (w: ReturnType<typeof mountEd>) => w.emitted('update:modelValue')?.at(-1)?.[0] as Track[] | undefined

beforeEach(() => setActivePinia(createPinia()))

describe('TrackListEditor', () => {
  it('is read-only, with a note, while the Tracks input is wired', () => {
    const w = mountEd({ wired: true })
    expect(w.get('fieldset').attributes('disabled')).toBeDefined()
    expect(w.text()).toContain('Tracks input')
    expect(w.find('.add-row').exists()).toBe(false)
    w.unmount()
  })

  it('Delete on a macro slider puts the instrument\'s own value back', async () => {
    const w = mountEd()
    await w.get('button[aria-label="More for Lead"]').trigger('click') // details fold in the panel too
    const cutoff = w.get('input[aria-label="Lead Cutoff"]')
    await cutoff.trigger('keydown', { key: 'Delete' })
    expect(last(w)?.find((t) => t.id === 't2')?.macros).toEqual({})
    w.unmount()
  })

  it('Delete puts Pan back in the center, and leaves a setting with nothing to go back to alone', async () => {
    const w = mountEd({ modelValue: [{ ...newTrack('bass', 't1'), pan: 0.4, reverb: 0.7 }] })
    await w.get('button[aria-label="More for Bass"]').trigger('click')
    await w.get('input[aria-label="Bass reverb send"]').trigger('keydown', { key: 'Delete' })
    expect(last(w)).toBeUndefined()
    await w.get('input[aria-label="Bass pan"]').trigger('keydown', { key: 'Delete' })
    expect(last(w)?.[0]).toMatchObject({ pan: 0, reverb: 0.7 })
    w.unmount()
  })

  it('a new role takes that role\'s sends, and drops a sound it can\'t play', async () => {
    const w = mountEd()
    await w.get('select[aria-label="Lead: role"]').setValue('drums')
    expect(last(w)?.[1]).toMatchObject({ role: 'drums', sound: '', reverb: 0.1, delay: 0.06, macros: {} })
    await w.get('select[aria-label="Lead: role"]').setValue('pad')
    expect(last(w)?.[1]).toMatchObject({ role: 'pad', sound: 'va', reverb: 0.5, macros: { cutoff: 900 } })
    w.unmount()
  })

  it('removing a strip moves focus to the strip that took its place', async () => {
    // Like the app: the parent takes the new list in the same tick as the emit.
    const w: ReturnType<typeof mountEd> = mountEd({ 'onUpdate:modelValue': (v: Track[]) => { void w.setProps({ modelValue: v }) } })
    await w.get('button[aria-label="Remove Lead"]').trigger('click')
    await new Promise((r) => setTimeout(r, 0))
    expect((document.activeElement as HTMLSelectElement | null)?.getAttribute('aria-label')).toBe('Arpeggio: role')
    w.unmount()
  })

  it('folds each strip\'s details in the panel, one by one or all at once', async () => {
    const w = mountEd()
    expect(w.find('input[aria-label="Lead Cutoff"]').exists()).toBe(false)
    await w.get('button.toggle-all').trigger('click')
    expect(w.find('input[aria-label="Lead Cutoff"]').exists()).toBe(true)
    expect(w.get('button.toggle-all').text()).toBe('Hide all details')
    await w.get('button.toggle-all').trigger('click')
    expect(w.find('input[aria-label="Lead Cutoff"]').exists()).toBe(false)
    w.unmount()
  })
})

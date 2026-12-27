import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import { addFolder, setPickedFolder } from '@/services/files/pickedFolders'

const definition: NodeDefinition = {
  id: 'sfz-instrument',
  name: 'SFZ Instrument',
  version: '1.0.0',
  category: 'audio',
  description: 'Plays an SFZ sample instrument from a folder or a URL.',
  icon: 'piano',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'note', type: 'number', label: 'Note' },
    { id: 'notes', type: 'array', label: 'Notes (chord)' },
    { id: 'velocity', type: 'number', label: 'Velocity' },
    { id: 'gate', type: 'boolean', label: 'Gate' },
    { id: 'trigger', type: 'trigger', label: 'Trigger' },
  ],
  outputs: [
    { id: 'audio', type: 'audio', label: 'Audio' },
    { id: 'regions', type: 'number', label: 'Regions', description: 'Sample regions loaded' },
    { id: 'loading', type: 'boolean', label: 'Loading' },
    { id: 'error', type: 'string', label: 'Error' },
  ],
  controls: [
    { id: 'url', type: 'text', label: '.sfz URL', default: '', description: 'Its samples load from next to it. Leave empty to use a picked folder.', props: { placeholder: 'https://…/instrument.sfz' } },
    { id: 'file', type: 'text', label: '.sfz in folder', default: '', description: 'Which .sfz in the picked folder (the first when empty)' },
    { id: 'gain', type: 'slider', label: 'Level', default: 0.8, props: { min: 0, max: 2, step: 0.01 } },
    { id: 'pan', type: 'slider', label: 'Pan', default: 0, props: { min: -1, max: 1, step: 0.01 } },
  ],
  ui: {
    rows: [
      { widgets: [{ type: 'button', bind: 'pickFolder', label: 'Choose folder' }] },
      { widgets: [{ type: 'text', bind: 'url', label: 'URL' }] },
      { widgets: [{ type: 'slider', bind: 'gain', label: 'Level' }] },
      { surfaces: ['panel'], widgets: [{ type: 'text', bind: 'file', label: '.sfz in folder' }] },
      { surfaces: ['panel'], widgets: [{ type: 'slider', bind: 'pan', label: 'Pan' }] },
      { widgets: [{ type: 'readout', bind: 'error', source: 'output', label: 'Status' }] },
    ],
  },
  tags: ['sfz', 'sampler', 'instrument', 'samples', 'piano', 'multisample', 'sforzando', 'sample library', 'bellows'],
  info: {
    overview:
      'Plays a sample instrument in the open SFZ format: a text file mapping recordings to keys and velocities, with its sample files beside it. Choose its folder (it stays loaded for this session; pick it again after reopening the flow) or give a URL to the .sfz, then play it from Note + Trigger, hold notes with Gate, or send a chord to Notes. Free SFZ instruments include the Salamander piano and VCSL orchestra.',
    tips: [
      'A folder with several .sfz files: type which one into ".sfz in folder".',
      'Wire Audio into an Audio Output, or through Reverb and the Mixer first.',
      'Big instruments take a moment to decode; Loading is high meanwhile.',
    ],
    pairsWith: ['keyboard', 'midi-input', 'note-pattern', 'bellows-reverb'],
  },
}

/** Ask for a folder (a hidden folder input clicked inside the button's click). */
function chooseFolder(): Promise<FileList | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    ;(input as HTMLInputElement & { webkitdirectory: boolean }).webkitdirectory = true
    input.addEventListener('change', () => resolve(input.files), { once: true })
    input.addEventListener('cancel', () => resolve(null), { once: true })
    input.click()
  })
}

export default defineNode({
  definition,
  actions: {
    pickFolder: async (nodeId) => {
      const files = await chooseFolder()
      if (!files?.length) return 'No folder chosen'
      const folder = addFolder(files)
      if (!folder.sfz.length) return 'No .sfz file in that folder'
      setPickedFolder(nodeId, folder)
      return `Loaded folder: ${folder.sfz.length === 1 ? folder.sfz[0] : `${folder.sfz.length} .sfz files, playing ${folder.sfz[0]}`}`
    },
  },
})

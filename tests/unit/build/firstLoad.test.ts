/** What a page downloads before it does anything stays small: the heavy libraries come when used. */
import { describe, expect, it } from 'vitest'
import { packagesOf } from '../../helpers/importGraph'

const bringing = (entry: string, names: string[]) =>
  Object.fromEntries([...packagesOf(entry)].filter(([name]) => names.includes(name)))

describe('the first load', () => {
  it('is read as the bundler reads it', () => {
    const vr = packagesOf('services/visual/xrSession.ts')
    expect(vr.get('three')).toEqual(['services/visual/xrSession.ts'])
    expect(packagesOf('components/editors/ShaderPreview.vue').get('three')).toBeDefined()
  })

  it('of the editor leaves the drawing, the models and the code editor for when they are used', () => {
    expect(packagesOf('appMain.ts').has('vue')).toBe(true)
    expect(bringing('appMain.ts', [
      'three', 'monaco-editor', 'typescript', 'meyda', '@huggingface/transformers', 'onnxruntime-web', '@mediapipe/tasks-vision', '@mlc-ai/web-llm', 'opentype.js', 'yaml',
    ])).toEqual({})
  })

  it('of the phone remote brings no engine, no library and no database', () => {
    const phone = packagesOf('remote/RemoteApp.vue')
    expect(phone.has('vue')).toBe(true)
    expect(bringing('remote/RemoteApp.vue', ['three', 'tone', 'dexie', 'monaco-editor', 'vue-router', '@vue-flow/core'])).toEqual({})
  })
})

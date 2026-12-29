import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
// Components before '@/registry' (circular-init hazard, see nodeRegistry.test.ts).
import '@/registry/components'
import { allNodes } from '@/registry'
import { nodeSpecs } from '@/registry/nodeRegistry'
import type { ControlDefinition, PortDefinition } from '@/stores/nodes'
import { encodeValue } from '../../helpers/vectorRecorder'
import { isPresettable } from '@/utils/presets'
import { safeDynamicControls } from '@/services/security/flowTrust'
import { docToFlowState } from '@/services/flowDoc'
import { migrateToExport } from '@/services/fileFormat'
import { forgetAllPrunedWires, syncSubflowInstances } from '@/stores/flows/subflowOps'
import { hostsSubflow } from '@/engine/expandGraph'
import { monochrome } from '@/services/ble/escpos/escpos'
import { buildJob, catFlowControl, feedJob, protocolFromName, type PrintStep, type PrinterProtocol } from '@/services/ble/escpos/printerProtocols'
import { SHADER_PRESETS, getPresetById, injectUniformDeclarations, parseUniformsFromCode } from '@/services/visual/ShaderPresets'
import { FX_PRESETS } from '@/services/visual/fx'
import { glslUniformDefs } from '@/services/visual/fxUniforms'
import { ThreeShaderRenderer, hasOwnMain } from '@/services/visual/ThreeShaderRenderer'
import { PICK, PICK_UNIFORMS } from '@latch/engine-ts/nodes/visual/pixel-at'
import { DOWNSAMPLE } from '@latch/engine-ts/nodes/visual/analyze-image'
import { PASS as STREAM_DECK_PASS } from '@latch/engine-ts/nodes/inputs/stream-deck'
import { FACE_CONTOURS, HAND_CONNECTIONS, POSE_CONNECTIONS } from '@/registry/ai/utils/mediapipe-drawing'
import { DETECTION_PALETTE } from '@latch/engine-ts/shared/ai/shared'
import { COCO_LABELS } from '@/services/ai/yolo'
import { AI_MODELS } from '@/services/ai/AIInference'
import { modelSpecs } from '@/services/ai/modelRegistry'
import { ladderOf } from '@/services/ai/modelRecords'
import { withSessionKeys } from '@/services/ai/sessionKeys'
import { FRAGMENT as CORNER_PIN_FRAGMENT, UNIFORMS as CORNER_PIN_UNIFORMS } from '@latch/engine-ts/nodes/projection/corner-pin'
import { FRAGMENT as MESH_WARP_FRAGMENT, UNIFORMS as MESH_WARP_UNIFORMS } from '@latch/engine-ts/nodes/projection/mesh-warp'
import {
  BLEND_FRAGMENT_THREE,
  BLUR_FRAGMENT_THREE,
  COLOR_CORRECT_FRAGMENT_THREE,
  DISPLACEMENT_FRAGMENT_THREE,
  TRANSFORM_FRAGMENT_THREE,
} from '@latch/engine-ts/shared/visual/shared'

/**
 * Node definitions as data for the native core (docs/agents/plans/RUST_REWORK_PLAN_2026-12.md
 * §3.3): ids, port types, controls with defaults, ranges and options, and data versions.
 * `native/crates/latch-defs` embeds the file, so definitions stay written once, in TypeScript.
 * A failure here means a definition changed without it: run `npm run docs:native` and commit.
 * One node per line, sorted by id, so a diff shows which nodes changed.
 */
const ROOT = resolve(__dirname, '../../..')

/** The vectors' tagged JSON; a default JSON can't hold (a function, a class instance) is marked. */
function tagged(v: unknown): unknown {
  try {
    return encodeValue(v)
  } catch (e) {
    return { $opaque: (e as Error).message }
  }
}

/** A port's id and type, plus `multiple` (collects every wire) and `feedback` (read a frame late). */
function port(p: PortDefinition): Record<string, unknown> {
  return { id: p.id, type: p.type, ...(p.multiple ? { multiple: true } : {}), ...(p.feedback ? { feedback: true } : {}) }
}

function control(c: ControlDefinition): Record<string, unknown> {
  const props = (c.props ?? {}) as Record<string, unknown>
  const out: Record<string, unknown> = { id: c.id, type: c.type }
  // A password field holds a secret, which no preset or scene takes (`isSecretControl`).
  if (props.type === 'password') out.password = true
  if (c.default !== undefined) out.default = tagged(c.default)
  for (const k of ['min', 'max', 'step']) if (typeof props[k] === 'number') out[k] = tagged(props[k])
  if (Array.isArray(props.options)) {
    out.options = props.options.map((o: unknown) =>
      tagged(o !== null && typeof o === 'object' && 'value' in o ? (o as { value: unknown }).value : o))
  }
  return out
}

const nodes = [...allNodes]
  .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  .map((d) => {
    const spec = nodeSpecs[d.id]
    return {
      id: d.id,
      name: d.name,
      category: d.category,
      dataVersion: spec?.version ?? 1,
      ...(spec?.requires?.length ? { requires: spec.requires } : {}),
      inputs: d.inputs.map(port),
      outputs: d.outputs.map(port),
      controls: d.controls.map(control),
    }
  })

/**
 * Keep the committed number wherever a fresh one differs only in its last bits. Wavetable's default
 * is a table of `Math.sin` values, and V8's `sin` changed between Node 22 and Node 24 in the last
 * bit, so the file would otherwise depend on which Node wrote it. Real changes still differ.
 */
function settle(fresh: unknown, committed: unknown): unknown {
  if (typeof fresh === 'number' && typeof committed === 'number') {
    return Math.abs(fresh - committed) <= 1e-12 * Math.max(1, Math.abs(fresh)) ? committed : fresh
  }
  if (Array.isArray(fresh)) return Array.isArray(committed) ? fresh.map((v, i) => settle(v, committed[i])) : fresh
  if (fresh !== null && typeof fresh === 'object' && committed !== null && typeof committed === 'object' && !Array.isArray(committed)) {
    const c = committed as Record<string, unknown>
    return Object.fromEntries(Object.entries(fresh).map(([k, v]) => [k, settle(v, c[k])]))
  }
  return fresh
}

describe('native node definitions (npm run docs:native)', () => {
  it('native/defs/nodes.json', async () => {
    const file = resolve(ROOT, 'native/defs/nodes.json')
    const committed = new Map<string, unknown>(
      existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Array<{ id: string }>).map((n) => [n.id, n]) : [],
    )
    const text = `[\n${nodes.map((n) => JSON.stringify(settle(n, committed.get(n.id)))).join(',\n')}\n]\n`
    await expect(text).toMatchFileSnapshot(file)
  })

  // What a scene may set (utils/presets.ts, `isPresettable`; services/security/flowTrust.ts,
  // `safeDynamicControls`), for Scene Morph: every definition's controls, then controls a node
  // carries itself (a Shader's uniforms, a Subflow node's parameters) under ids and types chosen
  // to cross each rule. latch-core's `trust` is checked against it.
  it('native/defs/scene-trust.json', async () => {
    const lines: unknown[] = []
    for (const d of [...allNodes].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
      for (const c of d.controls) {
        // What the rules read: the id, the type, and the props' type.
        const propsType = (c.props as { type?: unknown } | undefined)?.type
        const read = { id: c.id, type: c.type, ...(propsType === undefined ? {} : { props: { type: tagged(propsType) } }) }
        lines.push({ node: d.id, control: read, presettable: isPresettable(c, d.id) })
      }
    }
    const ids = [
      'x', 'code', 'expression', 'goal', 'nodeType', 'label', 'definition', '_codeDisabled', '_dynamicControls',
      '_dynamicInputs', '_dynamicOutputs', '_unknownType', '_savedVersion', '_x', '_V1StGXR8',
      'password', 'Passphrase', 'pass', 'token', 'Token', 'tokens', 'tokenizer', 'my_token', 'token2', 'token_x',
      'tokenToken', 'TOKENS', 'secret', 'Secretary', 'apikey', 'api_key', 'API-Key', 'api key', 'privateKey',
      'private_key', 'private-key', 'privatekey2', 'tok\u0131en', 'ſecret', 'paſsword', '',
    ]
    for (const node of ['shader', 'subflow', 'function', 'expression', 'audio-code', 'agent', 'constant']) {
      for (const id of ids) {
        for (const type of ['number', 'code', 7]) {
          for (const props of [undefined, { type: 'password' }, 'password', { type: 'text' }]) {
            const c = { id, type, ...(props === undefined ? {} : { props }) }
            lines.push({ node, own: true, control: tagged(c), presettable: isPresettable(c as never, node) })
          }
        }
      }
    }
    // Lists a node's data may hold, odd entries included: only records with a string id that
    // isn't internal or the type's code key are kept.
    const lists: unknown[] = [
      undefined, null, 'x', {}, [],
      [{ id: 'a' }, { id: 'code' }, { id: 'expression' }, { id: 'goal' }, { id: 'label' }, { id: '_codeDisabled' }],
      [null, 5, 'id', { id: 3 }, { id: null }, { name: 'a' }, [{ id: 'b' }], { id: '' }, { id: 'a' }, { id: 'a', type: 'number' }],
    ]
    for (const node of ['shader', 'function', 'expression', 'agent', 'audio-code', 'constant', 7]) {
      for (const list of lists) {
        const kept = safeDynamicControls<{ id: string }>(node, list).map((c) => c.id)
        lines.push({ dynamicNode: tagged(node), list: tagged(list), kept })
      }
    }
    const text = `[\n${lines.map((l) => JSON.stringify(l)).join(',\n')}\n]\n`
    await expect(text).toMatchFileSnapshot(resolve(ROOT, 'native/defs/scene-trust.json'))
  })

  // What a load leaves of each recorded flow file with subflows (stores/flows/subflowOps.ts,
  // `syncSubflowInstances`, which App.vue runs on every load): port records rebuilt from the port
  // nodes, Subflow and Replicator nodes given their subflow's ports, wires to ports they lack
  // removed. The running flow and its subflows, as the native store holds them. A port id the load
  // had to make (a port node with a taken id and no record) is random, so it is written `(new)`.
  // latch-core's `subflow_sync` is checked against it.
  it('native/defs/subflow-sync.json', async () => {
    const getDef = (t: string) => allNodes.find((d) => d.id === t)
    const dir = resolve(ROOT, 'native/flows')
    const lines: string[] = []
    for (const file of readdirSync(dir).filter((f) => f.endsWith('.latch')).sort()) {
      const doc = JSON.parse(readFileSync(resolve(dir, file), 'utf8'))
      if (!Array.isArray(doc.exportedFlows)) continue
      const all = migrateToExport(doc).exportedFlows.map((d) => docToFlowState(d, getDef).flow)
      const main = all.find((f) => f.id === doc.activeFlowId) ?? all[0]
      const flows = [main, ...all.filter((f) => f !== main && f.isSubflow)]
      // The port ids the file has, in its port nodes and records.
      const known = new Set<string>()
      for (const d of doc.exportedFlows as Array<{ flow: { nodes?: Array<{ controls?: { portId?: unknown } } | null>; ports?: Record<string, Array<{ id?: unknown } | null>> } }>) {
        for (const n of d.flow.nodes ?? []) if (typeof n?.controls?.portId === 'string') known.add(n.controls.portId)
        for (const r of [...(d.flow.ports?.inputs ?? []), ...(d.flow.ports?.outputs ?? [])]) if (typeof r?.id === 'string') known.add(r.id)
      }
      forgetAllPrunedWires()
      const { pruned } = syncSubflowInstances(flows, getDef)
      const made = flows.flatMap((f) => [...f.subflowInputs, ...f.subflowOutputs]).map((p) => p.id).filter((id) => !known.has(id))
      const line = JSON.stringify({
        file,
        pruned,
        flows: flows.map((f) => ({
          id: f.id,
          ...(f.isSubflow ? { inputs: f.subflowInputs, outputs: f.subflowOutputs } : {}),
          portIds: Object.fromEntries(f.nodes.filter((n) => n.data?.nodeType === 'subflow-input' || n.data?.nodeType === 'subflow-output').map((n) => [n.id, n.data.portId ?? null])),
          hosts: Object.fromEntries(f.nodes.filter((n) => hostsSubflow(n.data?.nodeType)).map((n) => [n.id, {
            _dynamicInputs: n.data._dynamicInputs ?? null,
            _dynamicOutputs: n.data._dynamicOutputs ?? null,
            _dynamicControls: n.data._dynamicControls ?? null,
          }])),
          edges: f.edges.map((e) => e.id),
        })),
      })
      lines.push(made.reduce((text, id) => text.replaceAll(JSON.stringify(id), '"(new)"'), line))
    }
    forgetAllPrunedWires()
    const text = `[\n${lines.join(',\n')}\n]\n`
    await expect(text).toMatchFileSnapshot(resolve(ROOT, 'native/defs/subflow-sync.json'))
  })

  // Thermal printers' bytes (services/ble/escpos): pictures dithered every way, each protocol's
  // print and feed over the options' edges (a Darkness that isn't a number, feeds out of range),
  // cat printers' pause and resume, and the names that give a protocol away. latch-net's
  // `ble::printer` is checked against it.
  it('native/defs/printer-jobs.json', async () => {
    let seed = 7
    const rand = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed / 2147483648
    }
    const hex = (b: ArrayLike<number>) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
    const pictures = ([[13, 5, true], [8, 3, false], [1, 1, true], [0, 0, false], [20, 2, true]] as const).map(([width, height, alpha]) => {
      const rgba = new Uint8Array(width * height * 4)
      for (let i = 0; i < rgba.length; i++) rgba[i] = alpha || i % 4 !== 3 ? Math.floor(rand() * 256) : 255
      return { width, height, rgba }
    })
    // Pictures single precision matters to: every grey (luma puts some a hair off in double
    // precision), and flat greys whose diffused error comes a hair from the threshold. Then a
    // column taller than Phomemo's 255-row blocks.
    const flat = (width: number, height: number, v: number) => ({ width, height, rgba: Uint8Array.from({ length: width * height * 4 }, (_, i) => (i % 4 === 3 ? 255 : v)) })
    pictures.push({ width: 16, height: 16, rgba: Uint8Array.from({ length: 1024 }, (_, i) => (i % 4 === 3 ? 255 : i >> 2)) }, flat(24, 6, 36), flat(24, 6, 64), flat(1, 300, 0))
    const steps = (job: PrintStep[]) => job.map((p) => ({ bytes: hex(p.bytes), ...(p.waitMs ? { waitMs: p.waitMs } : {}), ...(p.target ? { target: p.target } : {}) }))
    const lines: unknown[] = pictures.map((p) => ({ picture: { width: p.width, height: p.height, rgba: hex(p.rgba) } }))
    pictures.forEach((p, picture) => {
      for (const mode of ['threshold', 'ordered', 'floyd', 'atkinson', 'other']) {
        for (const threshold of [128, 0, 255, 100.5, NaN]) {
          const mono = monochrome(p.rgba, p.width, p.height, mode as never, threshold)
          lines.push({ monochrome: { picture, mode, threshold: tagged(threshold) }, out: Array.from(mono).join('') })
        }
      }
    })
    const protocols = ['escpos', 'phomemo', 'cat', 'mxw', 'yhk', 'luck', 'other']
    const levels: Array<[number, number]> = [[50, 3], [1, 0], [100, -2], [0, 2.5], [150, 11], [NaN, NaN], [33.5, 0.5], [66.9, 1]]
    for (const protocol of protocols) {
      for (const picture of [0, 3, 4]) {
        const p = pictures[picture]
        for (const [darkness, feedLines] of levels) {
          for (const [density, flip] of [[false, false], [true, false], [false, true], [true, true]]) {
            const mode = picture === 4 ? 'ordered' : 'floyd'
            const o = { mode, threshold: 128, darkness, feedLines, density, flip } as const
            lines.push({ job: { protocol, picture, mode, threshold: 128, darkness: tagged(darkness), feedLines: tagged(feedLines), density, flip }, steps: steps(buildJob(protocol as PrinterProtocol, p.rgba, p.width, p.height, o)) })
          }
        }
      }
      for (const lines_ of [0, 1, 3, 2.5, -1, 41, NaN, 0.5, -0.5]) {
        for (const width of [16, 20, 0]) {
          lines.push({ feed: { protocol, lines: tagged(lines_), width }, steps: steps(feedJob(protocol as PrinterProtocol, lines_, width)) })
        }
      }
    }
    // Feeds past what the byte fields hold: the cat printer's dot count stops at 65535, ESC/POS's
    // `ESC d` at 255 lines.
    // And the tall column, in blocks.
    for (const [protocol, feedLines, picture] of [['cat', 3000, 0], ['escpos', 300, 0], ['phomemo', 1, 8], ['escpos', 1, 8]] as const) {
      const p = pictures[picture]
      const o = { mode: 'floyd', threshold: 128, darkness: 50, feedLines } as const
      lines.push({ job: { protocol, picture, mode: 'floyd', threshold: 128, darkness: 50, feedLines, density: false, flip: false }, steps: steps(buildJob(protocol, p.rgba, p.width, p.height, o)) })
    }
    const notifications = [
      [], [0x51, 0x78, 0xae, 0x00, 0x01, 0x00, 0x10, 0x00, 0xff], [0x51, 0x78, 0xae, 0x00, 0x01, 0x00, 0x00, 0x00, 0xff],
      [0x00, 0x51, 0x78, 0xae, 0x00, 0x01, 0x00, 0x30, 0x00, 0xff, 0x51, 0x78, 0xae, 0x00, 0x01, 0x00, 0x01, 0x00, 0xff],
      [0x51, 0x78, 0xa3, 0x00, 0x01, 0x00, 0x10, 0x00, 0xff], [0x51, 0x78, 0xae, 0x00, 0x00, 0x00], [0x51, 0x78, 0xae, 0x00, 0x05],
      [0x51, 0x78, 0xa1, 0x00, 0x02, 0x00, 0x51, 0x78, 0xae, 0x00, 0x01, 0x00, 0x10],
    ]
    for (const v of notifications) lines.push({ notification: hex(v), paused: catFlowControl(new Uint8Array(v)) })
    for (const name of ['YHK D346', '  yhk-1', 'MXW01', 'mxw', 'GB01', 'gt02', 'Cat', 'CAT-1', 'cAt', 'YUE x', 'MX10', 'MX2', 'X3', 'Phomemo', '', ' ', 'ſ', 'GB2', 'YT01']) {
      lines.push({ name, protocol: protocolFromName(name) })
    }
    const text = `[\n${lines.map((l) => JSON.stringify(l)).join(',\n')}\n]\n`
    await expect(text).toMatchFileSnapshot(resolve(ROOT, 'native/defs/printer-jobs.json'))
  })

  // The effect presets (docs/agents/plans/N4_GRAPHICS_2026-12.md): each stage's GLSL as
  // `compileFxMaterial` hands it to the renderer (its uniforms declared), with the pass scale, and
  // the uniforms both as the node reads them and as the renderer declares them.
  // The bellows nodes' tables (N6): LATCH's engine and effect surfaces (engineParams.ts,
  // fxParams.ts) and bellowsjs's presets and engine catalog, as the manager reads them.
  it('native/defs/bellows.json', async () => {
    const ep = await import('@/registry/audio/bellows-instrument/engineParams')
    const fp = await import('@/registry/audio/bellows-fx/fxParams')
    const bellows = await import('bellowsjs')
    const spec = (stepped: (name: string) => boolean) => (p: { name: string; min: number; max: number; default: number }) =>
      [p.name, tagged(p.min), tagged(p.max), tagged(p.default), stepped(p.name)]
    const preset = (id: string) => {
      try {
        const p = bellows.getPreset(id)
        return { engineId: p.engineId, params: tagged(p.params ?? {}), fx: (p.fx ?? []).map((f) => ({ effectId: f.effectId, ...(f.params ? { params: tagged(f.params) } : {}) })), ...(p.gain === undefined ? {} : { gain: tagged(p.gain) }) }
      } catch {
        return null
      }
    }
    const lines = [
      ['engines', ep.ENGINES],
      ['params', Object.fromEntries(Object.entries(ep.PARAM_SPECS).map(([e, ps]) => [e, ps.map(spec((n) => ep.isSteppedParam(e, n)))]))],
      ['presets', ep.PRESETS.map((p) => ({ id: p.id, engineId: p.engineId, bellows: preset(p.id) }))],
      ['insertFx', ep.INSERT_FX_OPTIONS.map((o) => o.value).filter(Boolean)],
      ['macros', ep.MACROS],
      ['macroMap', tagged(ep.MACRO_MAP)],
      ['effects', Object.fromEntries(Object.entries(fp.EFFECT_SPECS).map(([e, ps]) => [e, ps.map(spec((n) => fp.isSteppedFxParam(e, n)))]))],
      ['catalog', Object.fromEntries(bellows.listEngines().map((e) => [e.id, e.params.map((p) => [p.name, tagged(p.default)])]))],
    ] as const
    const text = `{\n${lines.map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n')}\n}\n`
    await expect(text).toMatchFileSnapshot(resolve(ROOT, 'native/defs/bellows.json'))
  })

  it('native/defs/presets.json', async () => {
    // By id as `getPresetById` finds them (the built-ins first, then `services/visual/fx/`).
    const ids = [...new Set([...SHADER_PRESETS, ...FX_PRESETS].map((p) => p.id))].sort()
    const presets = ids
      .map((id) => getPresetById(id)!)
      .map((p) => ({
        id: p.id,
        ...(p.generator ? { generator: true } : {}),
        // `preset.passes ? 'Pass n: ' : ''` on a compile error: set (an array, even empty) or not.
        ...(p.passes ? { passes: true } : {}),
        uniforms: p.uniforms.map((u) => tagged(u)),
        defs: glslUniformDefs(p.uniforms).map((d) => tagged(d)),
        stages: [...(p.passes ?? []), { fragmentCode: p.fragmentCode, scale: 1 }].map((st) => ({
          code: injectUniformDeclarations(st.fragmentCode, p.uniforms),
          scale: st.scale ?? 1,
        })),
      }))
    const text = `[\n${presets.map((p) => JSON.stringify(p)).join(',\n')}\n]\n`
    await expect(text).toMatchFileSnapshot(resolve(ROOT, 'native/defs/presets.json'))
  })

  // The shaders nodes compile for themselves through `compileFxMaterial`, as presets.json holds
  // a preset: what the pixel-reading nodes draw their source into before reading it back
  // (`probeTexture`), and the projection warps.
  it('native/defs/node-shaders.json', async () => {
    const probes = [
      { id: 'pixel-at', code: PICK, uniforms: PICK_UNIFORMS },
      { id: 'analyze-image', code: DOWNSAMPLE, uniforms: [] },
      { id: 'corner-pin', code: CORNER_PIN_FRAGMENT, uniforms: CORNER_PIN_UNIFORMS },
      { id: 'mesh-warp', code: MESH_WARP_FRAGMENT, uniforms: MESH_WARP_UNIFORMS },
      { id: 'stream-deck', code: STREAM_DECK_PASS, uniforms: [] },
    ].map((p) => ({
      id: p.id,
      uniforms: p.uniforms.map((u) => tagged(u)),
      defs: glslUniformDefs(p.uniforms).map((d) => tagged(d)),
      stages: [{ code: injectUniformDeclarations(p.code, p.uniforms), scale: 1 }],
    }))
    const text = `[\n${probes.map((p) => JSON.stringify(p)).join(',\n')}\n]\n`
    await expect(text).toMatchFileSnapshot(resolve(ROOT, 'native/defs/node-shaders.json'))
  })

  // Tracking Overlay's skeletons (`registry/ai/utils/mediapipe-drawing.ts`): which points a hand's
  // and a pose's lines join, and the face's contours, in the order it draws them.
  it('native/defs/landmarks.json', async () => {
    const rows = [
      `"hand": ${JSON.stringify(HAND_CONNECTIONS)}`,
      `"pose": ${JSON.stringify(POSE_CONNECTIONS)}`,
      `"face": ${JSON.stringify(Object.entries(FACE_CONTOURS))}`,
    ]
    await expect(`{\n${rows.join(',\n')}\n}\n`).toMatchFileSnapshot(resolve(ROOT, 'native/defs/landmarks.json'))
  })

  // The live detectors' box colours (`registry/ai/shared.ts`): a COCO class's by its index, any
  // other label's by its hash, into the palette.
  it('native/defs/detection.json', async () => {
    const rows = [`"coco": ${JSON.stringify(COCO_LABELS)}`, `"palette": ${JSON.stringify(DETECTION_PALETTE)}`]
    await expect(`{\n${rows.join(',\n')}\n}\n`).toMatchFileSnapshot(resolve(ROOT, 'native/defs/detection.json'))
  })

  // The AI service's models (services/ai/): each task's default (`getDefaultModel`, the first
  // entry for the task), and each transformers.js model's task, ladder of devices and precisions
  // (`ladderOf`, per-file precisions under their session keys as the worker passes them) and load
  // hints. A native host runs the ladder's CPU ('wasm') rungs.
  it('native/defs/ai-models.json', async () => {
    const defaults: Record<string, string> = {}
    for (const m of AI_MODELS) defaults[m.task] ??= m.defaultModel
    const models = Object.values(modelSpecs)
      .filter((s) => s.family === 'transformers')
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((s) =>
        JSON.stringify({
          id: s.id,
          task: s.task,
          ladder: ladderOf(s).map((r) => ({ device: r.device, dtype: withSessionKeys(r.dtype) })),
          ...(s.load ? { load: s.load } : {}),
        }),
      )
    const rows = [`"defaults": ${JSON.stringify(defaults)}`, `"models": [\n${models.join(',\n')}\n]`]
    await expect(`{\n${rows.join(',\n')}\n}\n`).toMatchFileSnapshot(resolve(ROOT, 'native/defs/ai-models.json'))
  })

  // Each `migrate` a native node runs, over saved data that takes every branch: each case's data
  // and version, and what the app's own migrate makes of them (keys in order).
  it('native/defs/migrations.json', async () => {
    const shader = nodeSpecs.shader
    const code = (id: string) => {
      const p = getPresetById(id)!
      return injectUniformDeclarations(p.fragmentCode, p.uniforms)
    }
    const starting = shader.definition.controls!.find((c) => c.id === 'code')!.default as string
    const edited = `${code('plasma')}\n// mine`
    const shaderCases: Array<[Record<string, unknown>, number]> = [
      [{ preset: 'plasma', code: edited }, 2],
      [{ preset: 'plasma', code: edited }, 1],
      [{ code: edited, preset: 'plasma', shadertoy: true, u_speed: 2 }, 1],
      [{ preset: 'plasma', code: code('plasma') }, 1],
      [{ preset: 'plasma', code: code('noise') }, 1],
      [{ preset: 'plasma', code: code('crt') }, 1],
      [{ preset: 'no-such-preset', code: edited }, 1],
      [{ preset: 'custom', code: edited }, 1],
      [{ preset: '--- Generators ---', code: edited }, 1],
      [{ preset: 5, code: edited }, 1],
      [{ code: edited }, 1],
      [{ preset: 'plasma', code: edited, _presetLoaded: 'noise' }, 1],
      [{ preset: 'plasma', code: edited, _presetLoaded: undefined }, 1],
      [{ preset: 'plasma' }, 1],
      [{ preset: 'plasma', code: 7 }, 1],
      [{ preset: 'plasma', code: ' \n ' }, 1],
      [{ preset: 'plasma', code: starting }, 1],
      [{ preset: 'plasma', code: ` ${starting}` }, 1],
    ]
    // Bellows Workstation's 1.0 part switches (only `false` mutes a part).
    const workstationCases: Array<[Record<string, unknown>, number]> = [
      [{ seed: 'rain', drums: false, bassOn: true, chordsOn: false, leadOn: true, arpOn: false, style: 'lofi' }, 1],
      [{ seed: 'rain' }, 1],
      [{ drums: 0, bassOn: 'no', chordsOn: null, leadOn: false, tracks: 'old', level: 0.5, _dynamicInputs: 5 }, 1],
      [{ drums: false, seed: 'rain' }, 2],
    ]
    // The Emulator's EmulatorJS path: one on its CDN (any case, padded) becomes the pinned one.
    const emulatorCases: Array<[Record<string, unknown>, number]> = [
      [{ pathToData: 'https://cdn.emulatorjs.org/stable/data/', core: 'snes' }, 1],
      [{ pathToData: '  HTTPS://CDN.EmulatorJS.org/latest/data/ ' }, 1],
      [{ pathToData: 'https://cdn.emulatorjs.org/stable/data/' }, 2],
      [{ pathToData: '/emulatorjs/data/' }, 1],
      [{ pathToData: 'https://cdn.emulatorjs.org' }, 1],
      [{ pathToData: 'http://cdn.emulatorjs.org/stable/data/' }, 1],
      [{ pathToData: 5 }, 1],
      [{ core: 'nes' }, 1],
    ]
    // Graph's points, when none were set: the three its view drew.
    const graphCases: Array<[Record<string, unknown>, number]> = [
      [{ displayMode: 'scatter' }, 1],
      [{ pointCount: undefined, showGrid: false }, 1],
      [{ pointCount: 2 }, 1],
      [{ pointCount: null }, 1],
      [{ displayMode: 'scatter' }, 2],
    ]
    const cases = [
      ...shaderCases.map(([data, from]) => ['shader', data, from] as const),
      ...workstationCases.map(([data, from]) => ['bellows-workstation', data, from] as const),
      ...emulatorCases.map(([data, from]) => ['emulator', data, from] as const),
      ...graphCases.map(([data, from]) => ['graph', data, from] as const),
    ].map(([type, data, from]) => ({
      type,
      from,
      data: encodeValue(data),
      out: encodeValue(nodeSpecs[type].migrate!({ ...data }, from)),
      keys: Object.keys(nodeSpecs[type].migrate!({ ...data }, from)),
    }))
    const text = `[\n${cases.map((c) => JSON.stringify(c)).join(',\n')}\n]\n`
    await expect(text).toMatchFileSnapshot(resolve(ROOT, 'native/defs/migrations.json'))
  })

  // A compiled shader's output size would come from a `u_texture` on its material, if it had
  // one: tests/helpers/fakeGfx.ts and the native renderer leave that out, since no definition a
  // node compiles with has the name (Shader's parsed uniforms skip it as a built-in).
  it('no preset defines u_texture', () => {
    const named = [...SHADER_PRESETS, ...FX_PRESETS].filter((p) => p.uniforms.some((u) => u.name === 'u_texture'))
    expect(named.map((p) => p.id)).toEqual([])
    expect(parseUniformsFromCode('uniform sampler2D u_texture;')).toEqual([])
  })

  // How `compileShader` wraps a fragment: whether the source has its own `main` (`hasOwnMain`)
  // and the declarations it adds for definitions the source doesn't declare (its private
  // `generateUniformDeclarations`, which reads nothing of the renderer). Over every preset's
  // code, bare and as Shader compiles it, and edge cases of both regular expressions.
  it('native/defs/glsl.json', async () => {
    type Def = { name: string; type: string; count?: number }
    const declarations = (
      ThreeShaderRenderer.prototype as unknown as { generateUniformDeclarations(d: Def[], s: string): string }
    ).generateUniformDeclarations
    const extra: Def[] = [
      { name: 'u_x', type: 'float' },
      { name: 'u_y', type: 'vec3', count: 3 },
      { name: 'u_zero', type: 'float', count: 0 },
      { name: 'u_odd', type: 'select' },
      { name: 'u_list', type: 'vec4', count: 2.5 },
    ]
    const edges = [
      '// c\rvoid main() {}',
      '// c\u2028void main() {}',
      '// c\u2029void main() {}',
      '// c\r\nvoid main() {}',
      'void\uFEFFmain() {}',
      'void\u0085main() {}',
      'void\u00a0main\u3000() {}',
      'void\u2028main() {}',
      '/* unclosed void main() {}',
      '/*/ void main() {} */',
      '// a /* b\nvoid main() {} */',
      '/* a // b */ void main() {}',
      'void/**/main() {}',
      'void main//c\n() {}',
      'xvoid main() {}',
      '\u00e9void main() {}',
      '_void main() {}',
      '1void main() {}',
      'void mainx() {}',
      'void main\t() {}',
      'void\nmain\n(\n) {}',
      'VOID MAIN() {}',
      'uniform highp u_x;',
      'uniform float u_x\uFEFF;',
      'uniform float\u0085u_x;',
      'uniform float\u2028u_x;',
      'uniform float u_x\u00a0;',
      'uniformfloat u_x;',
      'uniform vec3 u_x [ 4 ] ;',
      'uniform vec3 u_y[N];',
      'uniform vec3 u_y[3];',
      'uniform float u_xy;',
      'uniform float u_x',
      'myuniform float u_x;',
      'uniform lowp float u_x;',
      'uniform highpfloat u_x;',
      'uniform  mediump  vec2  u_x ;',
      'uniform float u_x[];',
      'uniform float u_x[ ];',
      'uniform float u_x[4][2];',
      'uniform float u_a, u_x;',
      'uniform float u_x = 1.0;',
      '// uniform float u_x;\nvoid mainImage(out vec4 c, in vec2 f) {}',
      'uniform float u_x;uniform float u_x;',
      'UNIFORM float u_x;',
      'uniform float u_x\n;',
      'uniform float u_X;',
      'uniform float u_x;\nuniform vec3 u_y[3];\nuniform float u_zero;\nuniform select u_odd;',
      '',
    ]
    const presets = [...SHADER_PRESETS, ...FX_PRESETS]
    const sources: [string, Def[]][] = [
      ...edges.map((e): [string, Def[]] => [e, extra]),
      ...presets.flatMap((p): [string, Def[]][] => {
        const defs: Def[] = [...p.uniforms.map((u) => ({ name: u.name, type: u.type })), ...extra]
        return [p.fragmentCode, injectUniformDeclarations(p.fragmentCode, p.uniforms), ...(p.passes ?? []).map((q) => q.fragmentCode)].map(
          (code): [string, Def[]] => [code, [...parseUniformsFromCode(code), ...defs]]
        )
      }),
    ]
    const cases = sources.map(([source, defs]) => ({
      source,
      ownMain: hasOwnMain(source),
      defs: defs.map((d) => [d.name, d.type, d.count ?? null]),
      declarations: declarations.call(null, defs, source),
    }))
    const text = `[\n${cases.map((c) => JSON.stringify(c)).join(',\n')}\n]\n`
    await expect(text).toMatchFileSnapshot(resolve(ROOT, 'native/defs/glsl.json'))
  })

  it('native/defs/effects.json', async () => {
    // The effect materials, under the keys their nodes compile them with (`compileEffectShader`).
    const effects: [string, string][] = [
      ['_blend', BLEND_FRAGMENT_THREE],
      ['_blur', BLUR_FRAGMENT_THREE],
      ['_color_correct', COLOR_CORRECT_FRAGMENT_THREE],
      ['_displacement', DISPLACEMENT_FRAGMENT_THREE],
      ['_transform2d', TRANSFORM_FRAGMENT_THREE],
    ]
    const text = `[\n${effects.map(([key, code]) => JSON.stringify({ key, code })).join(',\n')}\n]\n`
    await expect(text).toMatchFileSnapshot(resolve(ROOT, 'native/defs/effects.json'))
  })

  // What V8 resolves a locale to, for Format Number and Array Sort (`latch-intl`): the languages
  // its ICU has data for (Intl falls back to the default locale for any other) and the locales
  // whose "not a number" or infinity isn't NaN or ∞. Written by the ICU the file names, since
  // another Node's ICU may know other languages: under a different one this is skipped.
  const intlFile = resolve(ROOT, 'native/defs/intl.json')
  const intlIcu = existsSync(intlFile) ? (JSON.parse(readFileSync(intlFile, 'utf8')) as { icu?: string }).icu : undefined
  it.skipIf(intlIcu !== undefined && intlIcu !== process.versions.icu)('native/defs/intl.json', async () => {
    const letters = 'abcdefghijklmnopqrstuvwxyz'
    const probes: string[] = []
    for (const a of letters) for (const b of letters) {
      probes.push(a + b)
      for (const c of letters) probes.push(a + b + c)
    }
    const languages = Intl.NumberFormat.supportedLocalesOf(probes).sort()
    const show = (tag: string, x: number) => new Intl.NumberFormat(tag).format(x)
    const scripts = ['Hant', 'Hans', 'Latn', 'Cyrl', 'Arab', 'Deva', 'Beng', 'Guru', 'Adlm', 'Olck', 'Mtei', 'Tfng', 'Vaii', 'Shaw']
    const tags = [...languages]
    for (const l of languages) {
      for (const s of scripts) {
        const t = `${l}-${s}`
        try {
          if (show(t, NaN) !== show(l, NaN) || show(t, Infinity) !== show(l, Infinity)) tags.push(t)
        } catch {
          // Not a tag this language takes.
        }
      }
    }
    // Regions too, where one differs from its language (fa-AF).
    for (const t of ['fa-AF', 'zh-TW', 'zh-HK', 'uz-AF', 'pa-PK', 'sr-ME']) if (!tags.includes(t)) tags.push(t)
    const differing = (x: number, plain: string) =>
      Object.fromEntries(tags.map((t) => [t, show(t, x)] as const).filter(([t, s]) => s !== plain && (!t.includes('-') || s !== show(t.split('-')[0], x))))
    const doc = { icu: process.versions.icu, cldr: process.versions.cldr, languages, nan: differing(NaN, 'NaN'), infinity: differing(Infinity, '∞') }
    await expect(`${JSON.stringify(doc, null, 1)}\n`).toMatchFileSnapshot(intlFile)
  })
})

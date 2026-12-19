import type { FlowSnippet } from './flow-snippets'
import lib from './holiday/lib.js?raw'
import cast from './holiday/cast.js?raw'
import hands from './holiday/hands.js?raw'
import camera from './holiday/camera.js?raw'
import mainStreet from './holiday/main-street.js?raw'
import village from './holiday/village.js?raw'
import cookieClash from './holiday/cookie-clash.js?raw'
import crowd from './holiday/crowd.js?raw'
import glowPeople from './holiday/glow-people.js?raw'
import bubbles from './holiday/bubbles.js?raw'
import snowAngels from './holiday/snow-angels.js?raw'
import pondGlsl from './holiday/pond.glsl?raw'
import snowGlsl from './holiday/snow.glsl?raw'

/**
 * The holiday flows: a projector, a camera facing the room, and everyone in it playing at once.
 * Two put people on a gingerbread street in 3D, two draw them flat. Each Function node's code is
 * put together here from the files in ./holiday, which are function bodies, not modules.
 */

type Data = Record<string, unknown>

/** A Function node's code: its settings on top, then the files it is made of. */
const script = (settings: Data, ...files: string[]) =>
  ['// Press Stop then Play after editing this.', ...Object.entries(settings).map(([k, v]) => `const ${k} = ${JSON.stringify(v)}`), ...files].join('\n')

/** Roughly how tall each node is drawn, for stacking a column without overlaps. */
const HEIGHT: Record<string, number> = { 'object-get': 170, 'mediapipe-pose': 560, 'mediapipe-audio': 380, function: 320, mixer: 620, synth: 420, avatar: 440, 'avatar-pose': 360, 'avatar-presence': 440, 'output-window': 300, 'main-output': 420 }
const COLUMN = 480

class FlowBuilder {
  private nodes: Array<FlowSnippet['nodes'][number] & { col: number; row: number }> = []
  private edges: FlowSnippet['edges'] = []

  node(id: string, type: string, col: number, row: number, data: Data = {}, label?: string) {
    this.nodes.push({ id, type, position: { x: 0, y: 0 }, data: label ? { ...data, label } : data, col, row })
  }

  /** `'node.port > node.port'` */
  wire(...specs: string[]) {
    for (const spec of specs) {
      const [[source, sourceHandle], [target, targetHandle]] = spec.split('>').map((end) => end.trim().split('.'))
      this.edges.push({ id: `se-${this.edges.length + 1}`, source, sourceHandle, target, targetHandle })
    }
  }

  /** Reads one field of a Function's result; gives back the port to wire on. */
  get(id: string, from: string, path: string, col: number, row: number, fallback = '0') {
    this.node(id, 'object-get', col, row, { defaultPath: path, default: fallback }, path)
    this.wire(`${from}.result > ${id}.object`)
    return `${id}.value`
  }

  build(about: Pick<FlowSnippet, 'id' | 'name' | 'description' | 'setup' | 'steps' | 'category' | 'relatedNodes'>): FlowSnippet {
    const floor = new Map<number, number>()
    for (const n of [...this.nodes].sort((a, b) => a.col - b.col || a.row - b.row)) {
      const y = Math.max(n.row * 320, floor.get(n.col) ?? 0)
      n.position = { x: n.col * COLUMN, y }
      floor.set(n.col, y + (HEIGHT[n.type] ?? 300) + 40)
    }
    return {
      ...about,
      persona: 'Camera & tracking',
      requires: ['camera', 'microphone', 'model'],
      nodes: this.nodes.map(({ id, type, position, data }) => ({ id, type, position, data })),
      edges: this.edges,
    }
  }
}

/** The camera's skeletons and the room's sounds. */
function senses(f: FlowBuilder, maxPeople: number) {
  f.node('cam', 'webcam', 0, 0, {}, 'Camera facing the room')
  f.node('pose', 'mediapipe-pose', 1, 0, { maxPeople }, 'Who is there')
  f.node('mic', 'audio-input', 0, 2, {}, 'Room microphone')
  f.node('ears', 'mediapipe-audio', 1, 2, { classifyInterval: 300, scoreThreshold: 0.1 }, 'Clap, whistle, cheer, laugh, sing')
  f.node('paper', 'shader', 1, 3.2, { code: 'void mainImage(out vec4 c, in vec2 p) { c = vec4(0.0); }' }, 'Blank sheet for the scripts')
  f.wire('cam.video > pose.video', 'mic.audio > ears.audio')
}

/** Four instruments, a fifth for the game itself, soft chords underneath, one reverb. */
function band(f: FlowBuilder, col: number, row: number, instruments: string[]) {
  f.node('mixA', 'mixer', col + 2, row, { level_a: 0.8, pan_a: -0.5, level_b: 0.8, pan_b: 0.5, level_c: 0.8, pan_c: -0.2, level_d: 0.8, pan_d: 0.2 }, 'Everyone')
  f.node('mixB', 'mixer', col + 3, row + 1, { level_a: 0.9, level_b: 0.7, level_c: 0.5 }, 'Mix')
  instruments.forEach((instrument, v) => {
    const lead = v === 4
    f.node(`voice${v}`, 'synth', col + 1, row + v, { instrument, volume: lead ? -12 : -10 }, lead ? 'Celebration bells' : `Player ${v + 1}: ${instrument}`)
    f.wire(
      `${f.get(`note${v}`, 'game', `n${v}`, col, row + v, '60')} > voice${v}.note`,
      `${f.get(`ring${v}`, 'game', `t${v}`, col, row + v + 0.5)} > voice${v}.trigger`,
      `voice${v}.audio > ${lead ? 'mixB.b' : `mixA.${'abcd'[v]}`}`,
    )
  })
  f.node('pad', 'poly-voice', col + 1, row + 5, { engine: 'additive', p_additive_attack: 1.4, p_additive_decay: 7, p_additive_release: 2, gain: 0.22 }, 'Soft chords')
  f.node('hall', 'bellows-reverb', col + 4, row + 1, { fx_fdn_mix: 0.32, fx_fdn_decay: 3 }, 'Snowy street echo')
  f.node('speakers', 'audio-output', col + 5, row + 1, { volume: -4 }, 'Speakers')
  f.wire(
    `${f.get('chord', 'game', 'chord', col, row + 5, '[60]')} > pad.notes`,
    `${f.get('chordOn', 'game', 'chordOn', col, row + 5.5)} > pad.trigger`,
    'mixA.audio > mixB.a', 'pad.audio > mixB.c', 'mixB.audio > hall.audio', 'hall.audio > speakers.audio',
  )
}

function screens(f: FlowBuilder, from: string, col: number) {
  f.node('main', 'main-output', col, 0, { keepAwake: true }, 'Preview')
  f.node('projector', 'output-window', col, 2, { display: 'other', fullscreen: true, keepAwake: true }, 'Projector: click Open window')
  f.wire(`${from} > main.texture`, `${from} > projector.texture`)
}

type Flavour = 'classic' | 'cocoa' | 'mint' | 'berry'
interface Street { game: string; flavours: Flavour[]; x: number; z: number; aimY: number; settings: Data }

/** The gingerbread street, with one cookie for each person. */
function street(f: FlowBuilder, { game, flavours, x, z, aimY, settings }: Street) {
  const view = { x, y: 2.1, z, tx: x, ty: aimY, tz: 0, fov: 46 }
  f.node('cast', 'function', 2, 0, { code: script({ SLOTS: flavours.length, CENTER: x, FLOOR: 0.1, ...settings }, lib, cast) }, 'Cast: people become cookies')
  f.node('hands', 'function', 7, 0, { code: script({}, hands) }, 'Hands: where the mittens are')
  f.node('game', 'function', 8, 0, { code: script({ CAM: view }, lib, camera, game) }, 'Game: edit the rules here')
  f.wire('pose.people > cast.a', 'pose.landmarks > cast.b', 'pose.worldLandmarks > cast.c')
  f.wire('cast.result > game.a', 'hands.result > game.b', 'ears.scores > game.c', 'paper.texture > game.d')
  f.node('scene', 'scene-3d', 11, 0, { backgroundColor: '#16224a' }, 'Main Street')
  flavours.forEach((flavour, i) => {
    const row = i * 2.4
    f.node(`cookie${i}`, 'avatar', 4, row, { url: `/samples/holiday/cookie-${flavour}.vrm` }, `Cookie ${i + 1}: ${flavour}`)
    f.node(`body${i}`, 'avatar-pose', 5, row, { smoothing: 0.45, minVisibility: 0.5 })
    f.node(`place${i}`, 'transform-3d', 6, row)
    f.node(`alive${i}`, 'avatar-presence', 9, row, { armsDown: false, look: false, amount: 1 })
    const man = (field: string, n: number, fallback?: string) => f.get(`${field}${i}`, 'cast', `men[${i}].${field}`, 3, row + n * 0.4, fallback)
    const wide = man('sx', 4, '0.001')
    f.wire(
      `cookie${i}.object > body${i}.object`, `${man('lm', 0, '[]')} > body${i}.worldLandmarks`, `body${i}.object > place${i}.object`,
      `${man('x', 1)} > place${i}.posX`, `${man('y', 2)} > place${i}.posY`, `${man('z', 3)} > place${i}.posZ`,
      `${wide} > place${i}.scaleX`, `${wide} > place${i}.scaleZ`, `${man('sy', 5, '0.001')} > place${i}.scaleY`,
      `place${i}.object > hands.${'abcd'[i]}`, `place${i}.object > alive${i}.object`,
      `${f.get(`mood${i}`, 'game', `mood[${i}]`, 8, row + 1.3, 'neutral')} > alive${i}.mood`, `alive${i}.object > scene.objects`,
    )
  })
  f.node('street', 'gltf-loader', 10, 2, { url: '/samples/holiday/main-street.glb' }, 'Merry Main Street')
  f.node('fill', 'ambient-light-3d', 10, 4, { color: '#b9c6ff', intensity: 1.1 }, 'Sky light')
  f.node('key', 'directional-light-3d', 10, 5, { color: '#ffe2b8', intensity: 2, posX: x - 6, posY: 9, posZ: 22, castShadow: false }, 'Warm front light')
  f.node('village', 'function', 12, 0, { code: script({}, village) }, 'Village: lights, train, snowmen, sky')
  f.node('camera', 'camera-3d', 12, 2, { fov: view.fov, posX: x, posY: view.y, posZ: z, targetX: x, targetY: aimY, targetZ: 0 }, 'View')
  f.node('render', 'render-3d', 13, 0, { width: 1600, height: 900 })
  f.node('mix', 'blend', 14, 0, { mode: 'over', mix: 1 }, 'Game over street')
  f.wire(
    'street.object > scene.objects', 'fill.object > scene.objects', 'key.object > scene.objects',
    'scene.scene > village.a', 'game.result > village.b', 'village.result > render.scene', 'camera.camera > render.camera',
    'render.texture > mix.a', `${f.get('overlay', 'game', 'overlay', 13, 2, 'null')} > mix.b`,
  )
  screens(f, 'mix.texture', 15)
}

/** People as glowing figures over a shader, drawn from the skeletons alone. */
function flat(f: FlowBuilder, game: string, look: string, uniform: [id: string, label: string, field: string], lookLabel: string) {
  f.node('crowd', 'function', 2, 0, { code: script({}, lib, crowd) }, 'Crowd: who is where')
  f.node('game', 'function', 3, 0, { code: script({}, lib, glowPeople, game) }, 'Game: edit the rules here')
  f.node('look', 'shader', 5, 0, { code: look, _dynamicInputs: [{ id: uniform[0], type: 'number', label: uniform[1] }] }, lookLabel)
  const overlay = f.get('overlay', 'game', 'overlay', 4, 0, 'null')
  f.node('wide', 'blend', 6, 0, { mode: 'normal', mix: 1 }, 'Stretch to 16:9')
  f.node('mix', 'blend', 7, 0, { mode: 'over', mix: 1 }, 'Game on top')
  f.wire(
    'pose.people > crowd.a', 'pose.landmarks > crowd.b', 'pose.worldLandmarks > crowd.c',
    'crowd.result > game.a', 'ears.scores > game.c', 'paper.texture > game.d',
    `${f.get('tint', 'game', uniform[2], 4, 0.5)} > look.${uniform[0]}`,
    `${overlay} > wide.a`, 'look.texture > wide.b', 'wide.texture > mix.a', `${overlay} > mix.b`,
  )
  screens(f, 'mix.texture', 8)
}

const SETUP = 'Point a camera at people standing 2 to 4 metres away, whole bodies in view. For a projector, click Open window on the Projector node; the flow runs fastest from a player link.'

function merryMainStreet() {
  const f = new FlowBuilder()
  senses(f, 4)
  street(f, {
    game: mainStreet, flavours: ['classic', 'cocoa', 'mint', 'berry'], x: -22.5, z: 17.5, aimY: 2.5,
    settings: { SPAN: 8.6, FRONT: 11.5, SCALE_UP: 1.2, GAP: 1.75, DEMO: [{ slot: 0, below: 1, x: -22.5, roam: 1.2, style: 'wave' }] },
  })
  band(f, 9, 14, ['bell', 'kalimba', 'harp', 'marimba', 'bell'])
  return f.build({
    id: 'merry-main-street',
    name: 'Merry Main Street',
    description: 'Up to four people each become a gingerbread man on a snowy Main Street. Hands ring bells that always sound in tune, and catching snowflakes, candy and stars lights the tree. Clap, whistle, cheer, laugh or sing and the street answers',
    category: 'ai',
    setup: SETUP,
    relatedNodes: ['mediapipe-pose', 'mediapipe-audio', 'avatar', 'avatar-pose', 'avatar-presence', 'gltf-loader', 'function', 'output-window'],
  })
}

function cookieClashFlow() {
  const f = new FlowBuilder()
  senses(f, 2)
  street(f, {
    game: cookieClash, flavours: ['classic', 'cocoa'], x: -38, z: 16.5, aimY: 2.45,
    settings: { SPAN: 8, FRONT: 11, SCALE_UP: 1.35, GAP: 2.4, DEMO: [{ slot: 0, below: 1, x: -40, roam: 0.9, style: 'grab' }, { slot: 1, below: 2, x: -36, roam: 1.1, style: 'grab' }] },
  })
  band(f, 9, 9, ['marimba', 'kalimba', 'bell', 'harp', 'bell'])
  return f.build({
    id: 'cookie-clash',
    name: 'Cookie Clash (a two-player game)',
    description: 'Two gingerbread people race to grab falling gumdrops for a minute, with their whole bodies. Stars are worth five, coal costs two, and a present throws a snowball that freezes the other cookie. Play alone and a robot joins in. Both hands up to start',
    category: 'ai',
    setup: SETUP,
    relatedNodes: ['mediapipe-pose', 'avatar', 'avatar-pose', 'function', 'mediapipe-audio', 'output-window'],
  })
}

function bubbleGarden() {
  const f = new FlowBuilder()
  senses(f, 6)
  flat(f, bubbles, pondGlsl, ['u_mood', 'Mood', 'mood'], 'Night pond')
  band(f, 4, 3, ['marimba', 'kalimba', 'harp', 'bell', 'bell'])
  return f.build({
    id: 'bubble-garden',
    name: 'Bubble Garden',
    description: 'A night pond full of bubbles for up to six people. Quick hands pop them, slow hands bounce them, and every pop is a note. Hold your hands together and pull them apart to blow a new one; some have a fish or a butterfly inside',
    category: 'ai',
    setup: SETUP,
    relatedNodes: ['mediapipe-pose', 'mediapipe-audio', 'function', 'shader', 'blend', 'synth', 'output-window'],
  })
}

function snowAngelsFlow() {
  const f = new FlowBuilder()
  senses(f, 4)
  flat(f, snowAngels, snowGlsl, ['u_hue', 'Light', 'hue'], 'Moonlit snow')
  f.wire(`${f.get('snow', 'game', 'snow', 4, 1, 'null')} > look.iChannel0`)
  band(f, 4, 3, ['harp', 'bell', 'kalimba', 'marimba', 'choir'])
  return f.build({
    id: 'snow-angels',
    name: 'Snow Angels',
    description: 'The screen is a field of fresh snow and your body presses into it. Sweep your arms and legs to make an angel: it lights up, sings and flies away. Clap for fresh snow',
    category: 'ai',
    setup: SETUP,
    relatedNodes: ['mediapipe-pose', 'mediapipe-audio', 'function', 'shader', 'blend', 'synth', 'output-window'],
  })
}

export const holidaySnippets: FlowSnippet[] = [merryMainStreet(), cookieClashFlow(), bubbleGarden(), snowAngelsFlow()]

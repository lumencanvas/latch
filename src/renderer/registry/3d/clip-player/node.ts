import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { THREE } from '@/services/visual/ThreeRenderer'
import { defineNodeState } from '@/engine/nodeState'
import { TRIGGER } from '@/engine/trigger'
import { clipsOf, pickClip } from '@/services/visual/animation'
import { avatarOf } from '@/services/visual/avatars'

/**
 * Clip Player (parity plan 5.4): plays a model's animation clips (a 3D Model's walk, wave or
 * idle). One AnimationMixer per node, bound to the model it is given; a new clip crossfades from
 * the last. Stop, a new model and deleting the node all stop the mixer and free its cache.
 */
interface ClipRig {
  root: THREE.Object3D
  mixer: THREE.AnimationMixer
  action: THREE.AnimationAction | null
  clip: THREE.AnimationClip | null
  playing: boolean
  done: boolean
  started: boolean
}

function release(rig: ClipRig): void {
  rig.mixer.stopAllAction()
  rig.mixer.uncacheRoot(rig.root)
}

export const clipRigs = defineNodeState<ClipRig>({ label: 'clip-player', dispose: release })

const definition: NodeDefinition = {
  id: 'clip-player',
  name: 'Clip Player',
  version: '1.0.0',
  category: '3d',
  description: 'Plays a 3D model\'s animations (a walk, a wave, an idle), with speed, looping and crossfades.',
  icon: 'clapperboard',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'object', type: 'object3d', label: 'Object', description: 'A model with animations (from 3D Model)' },
    { id: 'play', type: 'trigger', label: 'Play', description: 'From the start' },
    { id: 'stop', type: 'trigger', label: 'Stop' },
    { id: 'speed', type: 'number', label: 'Speed', description: 'Overrides the Speed control' },
    { id: 'clip', type: 'any', label: 'Clip', description: 'A clip\'s name or number; overrides the Clip control' },
  ],
  outputs: [
    { id: 'object', type: 'object3d', label: 'Object', description: 'The model, animated: on to Scene 3D' },
    { id: 'time', type: 'number', label: 'Time', description: 'Seconds into the clip' },
    { id: 'done', type: 'trigger', label: 'Done', description: 'Fires when a clip that doesn\'t loop reaches its end' },
    { id: 'playing', type: 'boolean', label: 'Playing' },
    { id: 'clipName', type: 'string', label: 'Clip name' },
    { id: 'clips', type: 'array', label: 'Clips', description: 'Every clip the model has' },
  ],
  controls: [
    { id: 'clip', type: 'text', label: 'Clip', default: '', description: 'A clip\'s name or number (0 is the first); empty plays the first' },
    { id: 'speed', type: 'number', label: 'Speed', default: 1, description: '1 is as made; negative plays backwards', props: { min: -10, max: 10, step: 0.05 } },
    { id: 'loop', type: 'toggle', label: 'Loop', default: true },
    { id: 'autoPlay', type: 'toggle', label: 'Play on start', default: true },
    { id: 'fade', type: 'number', label: 'Crossfade (s)', default: 0.3, description: 'Blend time when the clip changes', props: { min: 0, max: 5, step: 0.05 } },
  ],
  tags: ['animation', 'clip', 'gltf', 'fbx', 'skeletal', 'skinning', 'walk', 'idle', 'character', 'mixer', 'animate', '3d'],
  info: {
    overview: 'Plays the animations that come with a 3D model, such as a character\'s walk, run or wave. Wire a 3D Model into Object and its Object output on to Scene 3D. Clip picks an animation by name or number (the 3D Model\'s Clips output lists them); changing it crossfades. Play and Stop control it, Speed changes the pace (negative plays backwards), and Done fires when a clip that doesn\'t loop finishes.',
    tips: [
      'A Switch or a Cue List into Clip changes a character from idle to walk on a cue, blended by Crossfade.',
      'Turn Loop off and chain Done into the next Play for one-shot moves.',
      'Speed from an audio level makes a character dance faster with the music.',
    ],
    pairsWith: ['gltf-loader', 'scene-3d', 'transform-3d', 'switch', 'cue-list'],
  },
}

const executor: NodeExecutorFn = (ctx: ExecutionContext) => {
  const obj = ctx.inputs.get('object')
  const out = new Map<string, unknown>([['object', null], ['time', 0], ['done', 0], ['playing', false], ['clipName', ''], ['clips', []]])
  if (avatarOf(obj)) {
    // An avatar's bones follow its normalized skeleton every frame, which would undo a mixer's work.
    out.set('object', obj)
    out.set('_error', 'This is an avatar: play its clips (or any motion file) with a Motion node')
    return out
  }
  let rig = clipRigs.get(ctx.nodeId)
  if (!(obj instanceof THREE.Object3D)) {
    if (rig) clipRigs.delete(ctx.nodeId)
    return out
  }
  if (!rig || rig.root !== obj) {
    if (rig) clipRigs.delete(ctx.nodeId)
    const mixer = new THREE.AnimationMixer(obj)
    const fresh: ClipRig = { root: obj, mixer, action: null, clip: null, playing: false, done: false, started: false }
    mixer.addEventListener('finished', () => { fresh.done = true; fresh.playing = false })
    clipRigs.set(ctx.nodeId, fresh)
    rig = fresh
  }

  const clips = clipsOf(obj)
  const clip = pickClip(clips, ctx.inputs.get('clip') ?? ctx.controls.get('clip'))
  const loop = ctx.bool('loop', true)
  if (clip && clip !== rig.clip) {
    const next = rig.mixer.clipAction(clip)
    next.reset()
    if (rig.action && rig.playing) {
      next.play()
      rig.action.crossFadeTo(next, Math.max(0, ctx.num('fade', 0.3)), false)
    } else {
      // Not playing: the old clip may still be held at its end (a one-shot): let it go, or it
      // would blend into the new one.
      rig.action?.stop()
    }
    rig.action = next
    rig.clip = clip
  }
  const action = rig.action
  if (action) {
    action.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity)
    action.clampWhenFinished = !loop
    const start = ctx.trig('play') || (!rig.started && ctx.bool('autoPlay', true))
    rig.started = true
    if (start) {
      // Play starts this clip alone: anything still held or fading out stops.
      for (const c of clips) if (c !== rig.clip) rig.mixer.existingAction(c)?.stop()
      action.reset().play()
      rig.playing = true
    }
    if (ctx.trig('stop') && rig.playing) {
      rig.mixer.stopAllAction()
      rig.playing = false
    }
    rig.mixer.timeScale = ctx.num('speed', 1)
    if (rig.playing) rig.mixer.update(Math.max(0, ctx.deltaTime))
  }

  out.set('object', obj)
  out.set('time', action?.time ?? 0)
  out.set('done', rig.done ? TRIGGER : 0)
  rig.done = false
  out.set('playing', rig.playing)
  out.set('clipName', clip?.name ?? '')
  out.set('clips', clips.map((c) => c.name))
  if (obj && !clips.length) out.set('_error', 'This model has no animations')
  return out
}

export default defineNode({ definition, executor })

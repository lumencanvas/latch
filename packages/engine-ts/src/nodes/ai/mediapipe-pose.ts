import { defineNode } from '@/engine/defineNode'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import { mediaPipeService, type PoseResult } from '@/services/ai/MediaPipeService'
import { getCached, setCached, clearCached, POSE_LANDMARKS } from '../../shared/ai/shared'
import { defineNodeState } from '@/engine/nodeState'
import { PeopleTracker } from './mediapipe-pose/people'
import declaration from '@/registry/ai/mediapipe-pose/node'

/** Most looks a second when following several people; fewer where a look takes long (see below). */
const GROUP_RATE = 15

interface PoseNodeState {
  tracker: PeopleTracker
  maxPeople: number
  last?: PoseResult | null
  lookedAt?: number
  /** How long a look takes here, in seconds. */
  cost?: number
  videoTime?: number
}

export const poseNodeStates = defineNodeState<PoseNodeState>({ label: 'mediapipe-pose' })

export const mediapipePoseExecutor: NodeExecutorFn = async (ctx: ExecutionContext) => {
  const outputs = new Map<string, unknown>()
  const videoInput = ctx.inputs.get('video') as HTMLVideoElement | null
  const enabled = (ctx.controls.get('enabled') as boolean) ?? true
  const asked = Number(ctx.controls.get('maxPeople') ?? 1)
  const maxPeople = Number.isFinite(asked) ? Math.min(6, Math.max(1, Math.round(asked))) : 1
  outputs.set('people', [])
  outputs.set('count', 0)

  if (!enabled || !videoInput) {
    poseNodeStates.delete(ctx.nodeId)
    outputs.set('landmarks', getCached(`${ctx.nodeId}:landmarks`, []))
    outputs.set('worldLandmarks', getCached(`${ctx.nodeId}:worldLandmarks`, []))
    outputs.set('visibility', getCached(`${ctx.nodeId}:visibility`, {}))
    outputs.set('nose', null)
    outputs.set('leftShoulder', null)
    outputs.set('rightShoulder', null)
    outputs.set('leftElbow', null)
    outputs.set('rightElbow', null)
    outputs.set('leftWrist', null)
    outputs.set('rightWrist', null)
    outputs.set('leftHip', null)
    outputs.set('rightHip', null)
    outputs.set('detected', false)
    outputs.set('loading', mediaPipeService.isLoading('pose'))
    return outputs
  }

  // Check if loading
  if (mediaPipeService.isLoading('pose')) {
    outputs.set('landmarks', [])
    outputs.set('worldLandmarks', [])
    outputs.set('visibility', {})
    outputs.set('nose', null)
    outputs.set('leftShoulder', null)
    outputs.set('rightShoulder', null)
    outputs.set('leftElbow', null)
    outputs.set('rightElbow', null)
    outputs.set('leftWrist', null)
    outputs.set('rightWrist', null)
    outputs.set('leftHip', null)
    outputs.set('rightHip', null)
    outputs.set('detected', false)
    outputs.set('loading', true)
    return outputs
  }

  try {
    let state = poseNodeStates.get(ctx.nodeId)
    if (!state) {
      state = { tracker: new PeopleTracker(), maxPeople }
      poseNodeStates.set(ctx.nodeId, state)
    }
    state.maxPeople = maxPeople
    // The Pose nodes share one landmarker: it looks for as many as the node that wants the most.
    const most = Math.max(...Array.from(poseNodeStates.entries(), ([, s]) => s.maxPeople))
    // Looking for several people costs far more than one, so it waits for a new camera frame, runs at
    // most GROUP_RATE times a second, and takes at most half the time: a slow machine would look on
    // every frame and draw nothing else. One person is looked for on every frame, as before. A service
    // that looks beside the frame keeps that pace itself, and what it saw last is had by asking.
    const since = ctx.totalTime - (state.lookedAt ?? -1)
    const wait = most > 1 && !mediaPipeService.pacesItself('pose') && state.last && since >= 0 && (since < Math.max(1 / GROUP_RATE, 2 * (state.cost ?? 0)) || videoInput.currentTime === state.videoTime)
    const began = performance.now()
    const result = wait ? state.last : await mediaPipeService.detectPose(videoInput, ctx.totalTime * 1000, most)
    if (!wait) {
      // Loading the model is no look, and one slow look shouldn't hold back the next for long.
      state.cost = Math.min(0.1, (performance.now() - began) / 1000)
      state.last = result
      state.lookedAt = ctx.totalTime
      state.videoTime = videoInput.currentTime
    }
    const people = state.tracker.update(result?.landmarks ?? [], result?.worldLandmarks ?? [], maxPeople, ctx.totalTime)
    outputs.set('people', people)
    outputs.set('count', people.length)

    if (!result || result.landmarks.length === 0) {
      clearCached(ctx.nodeId, 'landmarks', 'worldLandmarks', 'visibility')
      outputs.set('landmarks', [])
      outputs.set('worldLandmarks', [])
      outputs.set('visibility', {})
      outputs.set('nose', null)
      outputs.set('leftShoulder', null)
      outputs.set('rightShoulder', null)
      outputs.set('leftElbow', null)
      outputs.set('rightElbow', null)
      outputs.set('leftWrist', null)
      outputs.set('rightWrist', null)
      outputs.set('leftHip', null)
      outputs.set('rightHip', null)
      outputs.set('detected', false)
      outputs.set('loading', false)
      return outputs
    }

    // The person listed first, not the body: MediaPipe's order changes from frame to frame.
    const landmarks = people[0]?.landmarks ?? result.landmarks[0] ?? []
    const worldLandmarks = people[0]?.worldLandmarks ?? result.worldLandmarks[0] ?? []

    // Build visibility map
    const visibility: Record<string, number> = {}
    landmarks.forEach((lm, i) => {
      visibility[`landmark_${i}`] = (lm as { visibility?: number }).visibility ?? 1
    })

    // Extract key body points
    const getPoint = (idx: number) => landmarks[idx] || null

    setCached(`${ctx.nodeId}:landmarks`, landmarks)
    setCached(`${ctx.nodeId}:worldLandmarks`, worldLandmarks)
    setCached(`${ctx.nodeId}:visibility`, visibility)

    outputs.set('landmarks', landmarks)
    outputs.set('worldLandmarks', worldLandmarks)
    outputs.set('visibility', visibility)
    outputs.set('nose', getPoint(POSE_LANDMARKS.NOSE))
    outputs.set('leftShoulder', getPoint(POSE_LANDMARKS.LEFT_SHOULDER))
    outputs.set('rightShoulder', getPoint(POSE_LANDMARKS.RIGHT_SHOULDER))
    outputs.set('leftElbow', getPoint(POSE_LANDMARKS.LEFT_ELBOW))
    outputs.set('rightElbow', getPoint(POSE_LANDMARKS.RIGHT_ELBOW))
    outputs.set('leftWrist', getPoint(POSE_LANDMARKS.LEFT_WRIST))
    outputs.set('rightWrist', getPoint(POSE_LANDMARKS.RIGHT_WRIST))
    outputs.set('leftHip', getPoint(POSE_LANDMARKS.LEFT_HIP))
    outputs.set('rightHip', getPoint(POSE_LANDMARKS.RIGHT_HIP))
    outputs.set('detected', true)
    outputs.set('loading', false)
  } catch (error) {
    console.error('[MediaPipe Pose] Detection error:', error)
    outputs.set('landmarks', getCached(`${ctx.nodeId}:landmarks`, []))
    outputs.set('worldLandmarks', [])
    outputs.set('visibility', {})
    outputs.set('nose', null)
    outputs.set('leftShoulder', null)
    outputs.set('rightShoulder', null)
    outputs.set('leftElbow', null)
    outputs.set('rightElbow', null)
    outputs.set('leftWrist', null)
    outputs.set('rightWrist', null)
    outputs.set('leftHip', null)
    outputs.set('rightHip', null)
    outputs.set('detected', false)
    outputs.set('loading', false)
    outputs.set('_error', error instanceof Error ? error.message : 'Detection failed')
  }

  return outputs
}

export default defineNode({ ...declaration, executor: mediapipePoseExecutor })

/**
 * CLASP video: Video Receive (decode a peer's chunked frames into a texture) and Video Send
 * (encode a texture or camera and send it in chunks), with their teardown. Out of
 * executors/clasp.ts (refactor 3.6).
 */

import { Clasp, ClaspBuilder, type Value } from '@clasp-to/core'
import * as THREE from 'three'
import type { ExecutionContext, NodeExecutorFn } from '@/engine/ExecutionEngine'
import {
  chunkFrame,
  decodeChunkFromTransport,
  ChunkAssembler,
  createSequenceGenerator,
  type AssembledFrame,
} from '../../services/clasp/videoChunker'
import { getThreeShaderRenderer } from '@/services/visual/ThreeShaderRenderer'
import { drawableOf } from '@/registry/visual/overlayCanvas'
import { type ClaspConnection, getConnection, getOrConnectConnection } from './connections'

// ============================================================================
// CLASP Video Receive Node Executor
// ============================================================================

interface VideoReceiveNodeState {
  canvas: HTMLCanvasElement
  ctx: CanvasRenderingContext2D
  texture: THREE.Texture
  videoElement: HTMLVideoElement | null
  decoder: VideoDecoder | null
  decoderConfigured: boolean
  waitingForKeyframe: boolean
  codecDescription: Uint8Array | null
  assembler: ChunkAssembler
  presenceUnsub: (() => void) | null
  streamUnsub: (() => void) | null
  peers: Map<string, unknown>
  /** The broadcaster last heard from while no picture was coming: that one is there, others may only be listed. */
  announced: string
  currentRoom: string
  currentPeerId: string
  currentConnectionId: string
  /** Client the subscriptions were registered on — a reconnect replaces it (subs go dead). */
  currentClient: Clasp | null
  videoMode: string
  currentAddress: string
  fpsCounter: { frames: number; lastReset: number; fps: number }
  receiving: boolean
  frameDirty: boolean
}

export const videoReceiveState = new Map<string, VideoReceiveNodeState>()

function isBroadcaster(presence: unknown): boolean {
  return !!presence && typeof presence === 'object' && !!(presence as Record<string, unknown>).isBroadcaster
}

/** Who to watch when no peer is chosen: the broadcaster last heard from, else the first listed, else ''. */
function broadcasterOf(state: VideoReceiveNodeState): string {
  if (isBroadcaster(state.peers.get(state.announced))) return state.announced
  for (const [peerId, presence] of state.peers) if (isBroadcaster(presence)) return peerId
  return ''
}

function createReceiveCanvas(): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas')
  canvas.width = 2
  canvas.height = 2
  const ctx = canvas.getContext('2d')!
  return { canvas, ctx }
}

/**
 * Create a VideoDecoder for a receive node.
 * Matches the CLASP playground pattern: create once, reset() on error, configure on first keyframe.
 */
function createReceiveDecoder(nodeId: string): VideoDecoder {
  return new VideoDecoder({
    output: (frame: VideoFrame) => {
      const s = videoReceiveState.get(nodeId)
      if (!s) { frame.close(); return }

      if (s.canvas.width !== frame.displayWidth || s.canvas.height !== frame.displayHeight) {
        s.canvas.width = frame.displayWidth
        s.canvas.height = frame.displayHeight
      }
      s.ctx.drawImage(frame as unknown as CanvasImageSource, 0, 0)
      frame.close()
      s.fpsCounter.frames++
      s.receiving = true
      s.frameDirty = true
    },
    error: (e: DOMException) => {
      console.error('[CLASP Video Receive] Decoder error:', e)
      const s = videoReceiveState.get(nodeId)
      if (!s || !s.decoder) return
      // Reset decoder and wait for next keyframe (playground pattern)
      s.decoderConfigured = false
      s.waitingForKeyframe = true
      try { s.decoder.reset() } catch { /* ignore */ }
      // Request keyframe to recover
      const conn = getConnection(s.currentConnectionId)
      if (conn?.client && s.currentRoom) {
        conn.client.emit(`/video/relay/${s.currentRoom}/request-keyframe/${s.currentPeerId}`)
      }
    },
  })
}

export const claspVideoReceiveExecutor: NodeExecutorFn = async (ctx: ExecutionContext) => {
  const connectionId = (ctx.inputs.get('connectionId') as string) ?? (ctx.controls.get('connectionId') as string) ?? ''
  const room = (ctx.inputs.get('room') as string) ?? (ctx.controls.get('room') as string) ?? 'default'
  const peerIdInput = (ctx.inputs.get('peerId') as string) ?? (ctx.controls.get('peerId') as string) ?? ''
  const videoMode = (ctx.controls.get('videoMode') as string) ?? 'room'
  const directAddress = (ctx.inputs.get('address') as string) ?? (ctx.controls.get('address') as string) ?? ''
  const enabled = (ctx.controls.get('enabled') as boolean) ?? true

  const outputs = new Map<string, unknown>()

  if (!connectionId || !enabled) {
    outputs.set('texture', null)
    outputs.set('width', 0)
    outputs.set('height', 0)
    outputs.set('fps', 0)
    outputs.set('receiving', false)
    outputs.set('peers', [])
    return outputs
  }

  // Check WebCodecs support
  if (typeof VideoDecoder === 'undefined') {
    outputs.set('texture', null)
    outputs.set('width', 0)
    outputs.set('height', 0)
    outputs.set('fps', 0)
    outputs.set('receiving', false)
    outputs.set('peers', [])
    outputs.set('_error', 'WebCodecs (VideoDecoder) not available in this browser')
    return outputs
  }

  const connection = await getOrConnectConnection(connectionId, ctx.nodeId)

  if (!connection || connection.status !== 'connected' || !connection.client) {
    outputs.set('texture', null)
    outputs.set('width', 0)
    outputs.set('height', 0)
    outputs.set('fps', 0)
    outputs.set('receiving', false)
    outputs.set('peers', [])
    return outputs
  }

  // Initialize state
  let state = videoReceiveState.get(ctx.nodeId)
  if (!state) {
    const { canvas, ctx: canvasCtx } = createReceiveCanvas()
    const renderer = getThreeShaderRenderer()
    const texture = renderer.createTexture(canvas)

    state = {
      canvas,
      ctx: canvasCtx,
      texture,
      videoElement: null,
      decoder: null,
      decoderConfigured: false,
      waitingForKeyframe: false,
      codecDescription: null,
      assembler: new ChunkAssembler(),
      presenceUnsub: null,
      streamUnsub: null,
      peers: new Map(),
      announced: '',
      currentRoom: '',
      currentPeerId: '',
      currentConnectionId: '',
      currentClient: null,
      videoMode: '',
      currentAddress: '',
      fpsCounter: { frames: 0, lastReset: Date.now(), fps: 0 },
      receiving: false,
      frameDirty: false,
    }
    videoReceiveState.set(ctx.nodeId, state)
  }

  const needsResubscribe =
    state.currentRoom !== room ||
    state.currentConnectionId !== connectionId ||
    state.currentClient !== connection.client ||
    state.videoMode !== videoMode ||
    (videoMode === 'direct' && state.currentAddress !== directAddress)

  if (needsResubscribe) {
    // Cleanup old subscriptions
    if (state.presenceUnsub) { state.presenceUnsub(); state.presenceUnsub = null }
    if (state.streamUnsub) { state.streamUnsub(); state.streamUnsub = null }
    if (state.decoder && state.decoder.state !== 'closed') {
      try { state.decoder.close() } catch { /* ignore */ }
    }
    state.decoder = null
    state.decoderConfigured = false
    state.waitingForKeyframe = false
    state.codecDescription = null
    state.assembler.clear()
    state.peers.clear()
    state.announced = ''
    state.receiving = false
    state.currentRoom = room
    state.currentConnectionId = connectionId
    state.currentClient = connection.client
    state.currentPeerId = ''
    state.videoMode = videoMode
    state.currentAddress = ''

    // In room mode, subscribe to presence for peer discovery
    if (videoMode === 'room') {
      const presencePattern = `/video/relay/${room}/presence/*`
      state.presenceUnsub = connection.client.on(presencePattern, (value: Value, address: string) => {
        const peerId = address.split('/').pop()!
        const s = videoReceiveState.get(ctx.nodeId)
        if (!s) return
        if (value === null) {
          s.peers.delete(peerId)
          // If the disconnected peer is the one we're subscribed to, tear down
          // the stream so auto-selection picks a new broadcaster on the next tick
          if (peerId === s.currentPeerId) {
            if (s.streamUnsub) { s.streamUnsub(); s.streamUnsub = null }
            if (s.decoder && s.decoder.state !== 'closed') {
              try { s.decoder.close() } catch { /* ignore */ }
            }
            s.decoder = null
            s.decoderConfigured = false
            s.waitingForKeyframe = false
            s.codecDescription = null
            s.assembler.clear()
            s.currentPeerId = ''
            s.currentAddress = ''
            s.receiving = false
          }
        } else {
          s.peers.set(peerId, value)
          // A sender announces itself every few seconds. One that was closed can't take its name
          // off the relay, so a name that gives no picture is left for one that speaks up.
          if (!s.receiving && isBroadcaster(value)) s.announced = peerId
        }
      })
    }
  }

  const nodeId = ctx.nodeId

  /**
   * Setup assembler + decoder + stream subscription for a given address.
   * Used by both room mode (peer-selected address) and direct address mode.
   */
  const setupStreamSubscription = (streamAddress: string) => {
    if (state!.streamUnsub) { state!.streamUnsub(); state!.streamUnsub = null }
    if (state!.decoder && state!.decoder.state !== 'closed') {
      try { state!.decoder.close() } catch { /* ignore */ }
    }
    state!.decoder = null
    state!.decoderConfigured = false
    state!.waitingForKeyframe = true
    state!.codecDescription = null
    state!.assembler.clear()

    // Create decoder once per subscription (playground pattern)
    state!.decoder = createReceiveDecoder(nodeId)

    // Setup assembler — configure decoder once on first keyframe
    state!.assembler = new ChunkAssembler({
      onFrame: (frame: AssembledFrame) => {
        const s = videoReceiveState.get(nodeId)
        if (!s || !s.decoder) return

        try {
          // Store codec description if present
          if (frame.description) {
            s.codecDescription = frame.description
          }

          // Configure decoder on first keyframe (playground pattern)
          if (!s.decoderConfigured && frame.frameType === 'key') {
            const config: VideoDecoderConfig = {
              codec: 'avc1.42001e',
              optimizeForLatency: true,
              hardwareAcceleration: 'prefer-software',
            }
            if (s.codecDescription) {
              config.description = s.codecDescription
            }
            s.decoder.configure(config)
            s.decoderConfigured = true
            s.waitingForKeyframe = false
          }

          // Skip delta frames when waiting for keyframe
          if (s.waitingForKeyframe && frame.frameType !== 'key') {
            return
          }

          if (s.decoderConfigured) {
            s.decoder.decode(new EncodedVideoChunk({
              type: frame.frameType as EncodedVideoChunkType,
              timestamp: frame.timestamp,
              data: frame.data,
            }))
          }
        } catch (e) {
          console.error('[CLASP Video Receive] Decode error:', e)
          // Reset decoder and wait for keyframe (playground pattern)
          s.decoderConfigured = false
          s.waitingForKeyframe = true
          try { s.decoder.reset() } catch { /* ignore */ }
          const conn = getConnection(s.currentConnectionId)
          if (conn?.client && s.currentRoom) {
            conn.client.emit(`/video/relay/${s.currentRoom}/request-keyframe/${s.currentPeerId}`)
          }
        }
      },
      onError: (e: Error) => {
        console.error('[CLASP Video Receive] Assembly error:', e)
        const s = videoReceiveState.get(nodeId)
        if (!s) return
        const conn = getConnection(s.currentConnectionId)
        if (conn?.client && s.currentRoom && s.currentPeerId) {
          conn.client.emit(`/video/relay/${s.currentRoom}/request-keyframe/${s.currentPeerId}`)
        }
      },
    })

    // Subscribe to stream chunks at the address
    state!.streamUnsub = connection!.client!.on(streamAddress, (data: Value) => {
      const s = videoReceiveState.get(nodeId)
      if (!s) return
      try {
        if (data && typeof data === 'object' && (data as Record<string, unknown>).data) {
          const chunk = decodeChunkFromTransport(data)
          s.assembler.addChunk(chunk)
        }
      } catch (e) {
        console.error('[CLASP Video Receive] Chunk processing error:', e)
      }
    })

    state!.currentAddress = streamAddress

    // Request a keyframe immediately to start decoding
    // In room mode, currentPeerId and currentRoom are set before calling this function.
    // In direct mode, try to extract room/peerId from the address pattern:
    //   /video/relay/{room}/stream/{peerId}
    let reqRoom = state!.currentRoom
    let reqPeerId = state!.currentPeerId
    if (!reqPeerId && streamAddress) {
      const parts = streamAddress.split('/')
      const streamIdx = parts.indexOf('stream')
      if (streamIdx > 1 && streamIdx < parts.length - 1) {
        reqRoom = parts[streamIdx - 1]
        reqPeerId = parts[streamIdx + 1]
      }
    }
    if (reqPeerId && reqRoom) {
      connection!.client!.emit(
        `/video/relay/${reqRoom}/request-keyframe/${reqPeerId}`,
      )
    }
  }

  if (videoMode === 'direct') {
    // Direct address mode: subscribe directly to the provided address
    if (directAddress && state.currentAddress !== directAddress) {
      setupStreamSubscription(directAddress)
    }
  } else {
    // Room mode: discover peer then subscribe to their stream address
    const targetPeerId = peerIdInput || broadcasterOf(state)

    if (targetPeerId && targetPeerId !== state.currentPeerId) {
      state.currentPeerId = targetPeerId
      const streamAddress = `/video/relay/${room}/stream/${targetPeerId}`
      setupStreamSubscription(streamAddress)
    }
  }

  // Update FPS counter
  const now = Date.now()
  if (now - state.fpsCounter.lastReset >= 1000) {
    state.fpsCounter.fps = state.fpsCounter.frames
    state.fpsCounter.frames = 0
    state.fpsCounter.lastReset = now
    if (state.fpsCounter.fps === 0) {
      state.receiving = false
    }
  }

  // Update texture only when a new frame was decoded
  if (state.frameDirty) {
    const renderer = getThreeShaderRenderer()
    renderer.updateTexture(state.texture, state.canvas)
    state.frameDirty = false
  }

  // Create video element from canvas captureStream for MediaPipe compatibility
  if (!state.videoElement && state.canvas.width > 2) {
    try {
      const stream = state.canvas.captureStream(30)
      const video = document.createElement('video')
      video.srcObject = stream
      video.muted = true
      video.playsInline = true
      video.autoplay = true
      video.play().catch(() => {})
      state.videoElement = video
    } catch {
      // captureStream not supported
    }
  }

  outputs.set('texture', state.texture)
  outputs.set('video', state.videoElement)
  outputs.set('_display', state.canvas)
  outputs.set('width', state.canvas.width)
  outputs.set('height', state.canvas.height)
  outputs.set('fps', state.fpsCounter.fps)
  outputs.set('receiving', state.receiving)
  outputs.set('peers', Array.from(state.peers.entries()).map(([id, data]) => ({ id, ...(data as object) })))

  return outputs
}

// ============================================================================
// CLASP Video Send Node Executor
// ============================================================================

/** Each with the H.264 level its size needs (3.0, 3.1, 4.0): Chrome refuses a picture larger than the level allows. */
const QUALITY_PRESETS: Record<string, { width: number; height: number; bitrate: number; framerate: number; codec: string }> = {
  low: { width: 640, height: 480, bitrate: 400_000, framerate: 24, codec: 'avc1.42001e' },
  medium: { width: 1280, height: 720, bitrate: 1_200_000, framerate: 30, codec: 'avc1.42001f' },
  high: { width: 1920, height: 1080, bitrate: 3_000_000, framerate: 30, codec: 'avc1.420028' },
}
/** After the encoder fails, Auto Start waits this long (milliseconds): each start is a new client on the relay. */
const RETRY_AFTER = 5000
const ENCODER_FAILED = "This browser couldn't encode the video. Try a lower Quality."

/** A stream in a room: whose room, and who sends it. */
const ROOM_STREAM = /^\/video\/relay\/([^/]+)\/stream\/([^/]+)$/
/** A session's id. An address with one was made by this node, which used to keep it as if it were typed. */
const SESSION_ID = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i

/**
 * Where a sender streams, and the name it goes by in which room. Receivers go by the name, to its
 * stream and to ask it for a key frame, so a room's address that was typed names the sender too. One
 * this node made for another room is made again.
 */
function sendingTo(room: string, session: string, typed: string): { address: string; room: string; peer: string } {
  const [, typedRoom, peer] = ROOM_STREAM.exec(typed) ?? []
  if (!typed || (SESSION_ID.test(peer) && typedRoom !== String(room))) {
    return { address: `/video/relay/${room}/stream/${session}`, room, peer: session }
  }
  return peer ? { address: typed, room: typedRoom, peer } : { address: typed, room, peer: session }
}

interface VideoSendNodeState {
  encoder: VideoEncoder | null
  encoderConfigured: boolean
  seqGenerator: (() => number) | null
  captureCanvas: HTMLCanvasElement | null
  captureCtx: CanvasRenderingContext2D | null
  /** Where a texture with no picture of its own (a render target's) is read back to. */
  scratch: HTMLCanvasElement | null
  broadcasting: boolean
  connectionId: string
  room: string
  quality: string
  streamAddress: string
  /** Dedicated CLASP client for sending — separate session so relay echoes to receivers on the shared connection */
  sendClient: Clasp | null
  presenceInterval: ReturnType<typeof setInterval> | null
  /** Where its presence was announced, taken back when it stops. */
  presenceAddress: string
  lastKeyFrameTime: number
  lastEncodeTime: number
  /** When the encoder failed, until it makes something again. */
  failedAt: number | null
  codecDescription: Uint8Array | null
  stats: { framesSent: number; bytesSent: number; lastStatReset: number; fps: number; bitrate: number }
}

export const videoSendState = new Map<string, VideoSendNodeState>()

export const claspVideoSendExecutor: NodeExecutorFn = async (ctx: ExecutionContext) => {
  const connectionId = (ctx.inputs.get('connectionId') as string) ?? (ctx.controls.get('connectionId') as string) ?? ''
  const roomInput = (ctx.inputs.get('room') as string) ?? (ctx.controls.get('room') as string) ?? 'default'
  const qualityPreset = (ctx.controls.get('quality') as string) ?? 'medium'
  const enabled = (ctx.controls.get('enabled') as boolean) ?? true
  const autoStart = (ctx.controls.get('autoStart') as boolean) ?? false
  const streamAddressControl = (ctx.controls.get('streamAddress') as string) ?? ''
  const startTrigger = ctx.inputs.get('start') as boolean
  const stopTrigger = ctx.inputs.get('stop') as boolean
  const textureInput = ctx.inputs.get('texture') as THREE.Texture | null | undefined
  const videoInput = ctx.inputs.get('video') as HTMLVideoElement | null | undefined

  const outputs = new Map<string, unknown>()

  if (!connectionId || !enabled) {
    outputs.set('broadcasting', false)
    outputs.set('fps', 0)
    outputs.set('bitrate', 0)
    outputs.set('error', !connectionId ? 'No connection selected' : null)
    return outputs
  }

  if (typeof VideoEncoder === 'undefined') {
    outputs.set('broadcasting', false)
    outputs.set('fps', 0)
    outputs.set('bitrate', 0)
    outputs.set('error', 'WebCodecs (VideoEncoder) not available in this browser')
    return outputs
  }

  const connection = await getOrConnectConnection(connectionId, ctx.nodeId)

  if (!connection || connection.status !== 'connected' || !connection.client) {
    outputs.set('broadcasting', false)
    outputs.set('fps', 0)
    outputs.set('bitrate', 0)
    outputs.set('error', 'Not connected')
    return outputs
  }

  // Initialize state
  let state = videoSendState.get(ctx.nodeId)
  if (!state) {
    state = {
      encoder: null,
      encoderConfigured: false,
      seqGenerator: null,
      captureCanvas: null,
      captureCtx: null,
      scratch: null,
      broadcasting: false,
      connectionId: '',
      room: '',
      quality: '',
      streamAddress: '',
      sendClient: null,
      presenceInterval: null,
      presenceAddress: '',
      lastKeyFrameTime: 0,
      lastEncodeTime: 0,
      failedAt: null,
      codecDescription: null,
      stats: { framesSent: 0, bytesSent: 0, lastStatReset: Date.now(), fps: 0, bitrate: 0 },
    }
    videoSendState.set(ctx.nodeId, state)
  }

  const nodeId = ctx.nodeId
  const preset = QUALITY_PRESETS[qualityPreset] || QUALITY_PRESETS.medium

  // Handle stop trigger
  if (stopTrigger && state.broadcasting) {
    stopVideoSend(nodeId, connection)
    state.broadcasting = false
  }

  // Detect if the send client disconnected — reset and restart
  if (state.broadcasting && state.sendClient && !state.sendClient.connected) {
    stopVideoSend(nodeId, connection)
    state.streamAddress = ''
  }

  // Handle start trigger or autoStart
  const waiting = state.failedAt !== null && Date.now() - state.failedAt < RETRY_AFTER
  const shouldStart = (startTrigger || (autoStart && !state.broadcasting && !waiting)) && (textureInput || videoInput)

  if (shouldStart && !state.broadcasting && !state.encoder) {
    // Create a dedicated CLASP client for sending — the relay won't echo stream()
    // data back to the same session, so we need a separate session for the sender
    if (!state.sendClient || !state.sendClient.connected) {
      try {
        const connConfig = connection.config || { url: 'wss://relay.clasp.to', name: 'latch-send', token: '' }
        const builder = new ClaspBuilder(connConfig.url).name(`${connConfig.name || 'latch'}-send`).reconnect(false)
        if (connConfig.token) builder.token(connConfig.token)
        const client = await builder.connect()
        if (videoSendState.get(nodeId) !== state) {
          // Stopped (or removed) while connecting: what Stop tore down no longer holds this client.
          try { client.close() } catch { /* ignore */ }
          return outputs
        }
        state.sendClient = client
      } catch (e) {
        console.error('[CLASP Video Send] Failed to create send client:', e)
        outputs.set('broadcasting', false)
        outputs.set('fps', 0)
        outputs.set('bitrate', 0)
        outputs.set('error', `Send client connection failed: ${(e as Error).message}`)
        return outputs
      }
    }

    // By the SEND client's session, unless an address was typed
    const { address, room, peer } = sendingTo(roomInput, state.sendClient.session ?? ctx.nodeId, streamAddressControl)

    state.seqGenerator = createSequenceGenerator()
    state.connectionId = connectionId
    state.room = roomInput
    state.quality = qualityPreset
    state.streamAddress = address
    state.codecDescription = null

    // Create encoder
    state.encoder = new VideoEncoder({
      output: (chunk: EncodedVideoChunk, metadata?: EncodedVideoChunkMetadata) => {
        try {
          const s = videoSendState.get(nodeId)
          if (!s || !s.broadcasting || !s.sendClient?.connected) return

          // Capture codec description
          if (metadata?.decoderConfig?.description) {
            const desc = metadata.decoderConfig.description
            s.codecDescription = (desc instanceof ArrayBuffer)
              ? new Uint8Array(desc)
              : new Uint8Array((desc as unknown as ArrayBuffer))
          }

          const data = new Uint8Array(chunk.byteLength)
          chunk.copyTo(data)

          s.failedAt = null
          s.stats.bytesSent += data.byteLength
          s.stats.framesSent++

          const chunks = chunkFrame(data, chunk.type, chunk.timestamp, 16000, s.seqGenerator!)
          const address = s.streamAddress

          if (chunk.type === 'key' && s.codecDescription && chunks.length > 0) {
            chunks[0].description = s.codecDescription
          }

          chunks.forEach((c) => {
            s.sendClient!.stream(address, c as unknown as Value)
          })
        } catch (e) {
          console.warn('[CLASP Video Send] Output callback error:', e)
        }
      },
      error: (e: DOMException) => {
        console.error('[CLASP Video Send] Encoder error:', e)
        stopVideoSend(nodeId)
        const s = videoSendState.get(nodeId)
        if (s) s.failedAt = Date.now()
      },
    })

    // Configure encoder
    const encoderConfig: VideoEncoderConfig = {
      codec: preset.codec,
      width: preset.width,
      height: preset.height,
      bitrate: preset.bitrate,
      framerate: preset.framerate,
      latencyMode: 'realtime',
      hardwareAcceleration: 'prefer-hardware',
      avc: { format: 'annexb' },
    }

    try {
      const support = await VideoEncoder.isConfigSupported(encoderConfig)
      // Stopped meanwhile: Stop closed this encoder and the send client already.
      if (videoSendState.get(nodeId) !== state) return outputs
      if (!support.supported) {
        encoderConfig.hardwareAcceleration = 'prefer-software'
      }
      state.encoder.configure(encoderConfig)
      state.encoderConfigured = true
    } catch (e) {
      if (state.encoder && state.encoder.state !== 'closed') {
        try { state.encoder.close() } catch { /* ignore */ }
      }
      state.encoder = null
      outputs.set('broadcasting', false)
      outputs.set('fps', 0)
      outputs.set('bitrate', 0)
      outputs.set('error', `Encoder config failed: ${(e as Error).message}`)
      return outputs
    }

    state.broadcasting = true
    state.lastKeyFrameTime = 0

    // Presence announcements, on the send client, under the name its stream goes by
    state.presenceAddress = `/video/relay/${room}/presence/${peer}`
    const announcePresence = () => {
      const s = videoSendState.get(nodeId)
      if (s?.sendClient?.connected) {
        s.sendClient.set(s.presenceAddress, {
          isBroadcaster: true,
          quality: qualityPreset,
        } as unknown as Value)
      }
    }
    announcePresence()
    state.presenceInterval = setInterval(announcePresence, 5000)

    // Listen for keyframe requests on the send client
    const keyframePattern = `/video/relay/${room}/request-keyframe/${peer}`
    state.sendClient.on(keyframePattern, () => {
      const s = videoSendState.get(nodeId)
      if (s) s.lastKeyFrameTime = 0
    })
  }

  // Encode frame if broadcasting
  if (state.broadcasting && state.encoder && state.encoderConfigured && state.encoder.state !== 'closed') {
    const now = Date.now()
    const frameInterval = 1000 / preset.framerate

    if (now - state.lastEncodeTime >= frameInterval && state.encoder.encodeQueueSize < 5) {
      const forceKeyFrame = now - state.lastKeyFrameTime > 3000
      if (forceKeyFrame) {
        state.lastKeyFrameTime = now
      }

      try {
        // Ensure capture canvas exists at encoder dimensions
        if (!state.captureCanvas) {
          state.captureCanvas = document.createElement('canvas')
          state.captureCanvas.width = preset.width
          state.captureCanvas.height = preset.height
          state.captureCtx = state.captureCanvas.getContext('2d')
        }
        if (state.captureCanvas.width !== preset.width) state.captureCanvas.width = preset.width
        if (state.captureCanvas.height !== preset.height) state.captureCanvas.height = preset.height

        let hasContent = false

        if (videoInput && videoInput.readyState >= 2 && videoInput.videoWidth > 0) {
          // Draw video scaled to encoder dimensions
          state.captureCtx!.drawImage(videoInput, 0, 0, preset.width, preset.height)
          hasContent = true
        } else if (textureInput) {
          // A texture's own image when it's a picture (a canvas, video or image texture); a
          // render target's (a shader's output) is only its size, so it's read back instead.
          const src = drawableOf(textureInput, state)
          if (src) {
            state.captureCtx!.drawImage(src, 0, 0, preset.width, preset.height)
            hasContent = true
          }
        }

        if (hasContent) {
          const frame = new VideoFrame(state.captureCanvas, { timestamp: performance.now() * 1000 })
          state.encoder.encode(frame, { keyFrame: forceKeyFrame })
          frame.close()
          state.lastEncodeTime = now
        }
      } catch (e) {
        console.error('[CLASP Video Send] Frame encode error:', e)
      }
    }
  }

  // Update stats
  const now = Date.now()
  if (now - state.stats.lastStatReset >= 1000) {
    state.stats.fps = state.stats.framesSent
    state.stats.bitrate = state.stats.bytesSent * 8
    state.stats.framesSent = 0
    state.stats.bytesSent = 0
    state.stats.lastStatReset = now
  }

  outputs.set('broadcasting', state.broadcasting)
  outputs.set('fps', state.stats.fps)
  outputs.set('bitrate', state.stats.bitrate)
  outputs.set('address', state.streamAddress || '')
  outputs.set('error', state.failedAt === null ? null : ENCODER_FAILED)

  return outputs
}

function stopVideoSend(nodeId: string, _connection?: ClaspConnection): void {
  const state = videoSendState.get(nodeId)
  if (!state) return

  state.broadcasting = false

  if (state.encoder && state.encoder.state !== 'closed') {
    try { state.encoder.close() } catch { /* ignore */ }
  }
  state.encoder = null
  state.encoderConfigured = false

  if (state.presenceInterval) {
    clearInterval(state.presenceInterval)
    state.presenceInterval = null
  }

  // Close dedicated send client (also cleans up keyframe listener), its presence taken back first:
  // the relay keeps it, and a receiver would go on trying a sender that's gone.
  if (state.sendClient) {
    try {
      if (state.presenceAddress && state.sendClient.connected) state.sendClient.set(state.presenceAddress, null)
    } catch { /* ignore */ }
    try { state.sendClient.close() } catch { /* ignore */ }
    state.sendClient = null
  }
  state.presenceAddress = ''

  state.seqGenerator = null
  state.codecDescription = null
  state.captureCanvas = null
  state.captureCtx = null
  state.scratch = null
}


// ============================================================================
// Video Node Disposal
// ============================================================================

/**
 * Tear down a <video> backed by a canvas captureStream: stop its MediaStream
 * tracks, pause it, and clear srcObject. Disposing the texture alone leaves the
 * captured tracks running — a leak on every video-receive node remove/stop.
 * Null- and error-safe. (AUDIT §F.)
 */
export function stopVideoElement(video: HTMLVideoElement | null): void {
  if (!video) return
  try {
    const stream = video.srcObject as MediaStream | null
    stream?.getTracks().forEach((track) => track.stop())
    video.pause()
    video.srcObject = null
  } catch { /* ignore */ }
}

export function disposeClaspVideoReceiveNode(nodeId: string): void {
  const state = videoReceiveState.get(nodeId)
  if (!state) return

  if (state.presenceUnsub) state.presenceUnsub()
  if (state.streamUnsub) state.streamUnsub()
  if (state.decoder && state.decoder.state !== 'closed') {
    try { state.decoder.close() } catch { /* ignore */ }
  }
  // Stop the captureStream tracks + tear down the <video> (texture.dispose alone leaks them).
  stopVideoElement(state.videoElement)
  state.videoElement = null
  state.assembler.clear()
  state.texture.dispose()
  videoReceiveState.delete(nodeId)
}

export function disposeClaspVideoSendNode(nodeId: string): void {
  stopVideoSend(nodeId)
  videoSendState.delete(nodeId)
}

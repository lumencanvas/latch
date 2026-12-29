/**
 * Cameras for the recorders (tests/unit/vectors/): `navigator.mediaDevices.getUserMedia` and the
 * `<video>` a stream plays in, which happy-dom doesn't have. A story says what camera the machine
 * has (`{ camera: [w, h] }`, or `null` for none, the default) or how asking for it fails
 * (`{ cameraFail: [name, message] }`: a refused permission). Each ask is logged with what it
 * asked and how it went (`camOpen`), and each track stopped (`camClose`), so the native replay
 * answers the same and checks the node let go.
 *
 * A stream is a handle, `camera#<n>`, n counting the story's streams. A `<video>` playing one is the
 * handle `video#<n>`, with the camera's size as `videoWidth`/`videoHeight` and `readyState` 4
 * (`HAVE_ENOUGH_DATA`) once it has a stream; its `play()` resolves at once. What it shows is the
 * camera's business: fakeGfx logs each upload of it into a texture (`gfxVideo`) and fakeCanvas each
 * draw of it, and a read of a canvas it was drawn on is noise, as any drawn canvas's is.
 *
 * Its `currentTime` is the camera's newest frame: cameras deliver 30 a second on the recorders'
 * clock (`setCameraClock`, the frame's time), or as many as a story says (`{ camFps: n }`), so it
 * stands still between two of them.
 *
 * A `<video>` given a `src` plays a file (Video Player's): it's opened then, numbered with the
 * streams (`video#<n>`) and logged with the properties set before (`videoOpen`), and loads before
 * the next frame as the story says what the URL is (`{ videoFile: [url, [seconds, w, h]] }`, or
 * `null` for one that fails; `videoLoaded`, `videoFailed`), its `readyState` then 4. It plays on
 * as a story says time passes (`{ videoPlayed: seconds }`, at its rate; looping, or ending
 * paused), each playing file's time and pause logged after (`videoTick`). Its `play()`,
 * `pause()`, `currentTime` and properties written are logged as they're called (`videoCall`,
 * `videoSet`), and an empty `src` closes it (`videoClose`).
 */
import type { NetCall, NetEvent } from './vectorFormat'
import { capturedCanvas } from './fakeRecorder'

const HANDLE = Symbol.for('latch.handle')

/** Frames a camera delivers a second, unless a story says. */
export const CAMERA_FPS = 30
let cameraFps = CAMERA_FPS
let cameraClock = 0

/** The recorders' clock for the cameras, in seconds: the frame's time. */
export function setCameraClock(t: number): void {
  cameraClock = t
}

/** When a camera's newest frame was taken, in seconds: what a `<video>` playing it says it's at. */
export function cameraTime(): number {
  return Math.floor(cameraClock * cameraFps) / cameraFps
}

/** What a node asked for, as the fake logs it: the ideal size and the device, which `exact` says how it was asked for. */
interface Ask {
  w: unknown
  h: unknown
  device: unknown
  exact: boolean
}

const streams = new WeakMap<object, FakeStream>()

class FakeStream {
  active = true
  constructor(
    readonly n: number,
    public width: number,
    public height: number,
    private readonly log: (c: NetCall) => void,
  ) {
    ;(this as unknown as { [k: symbol]: string })[HANDLE] = `camera#${n}`
    streams.set(this, this)
  }
  getTracks(): Array<{ stop(): void }> {
    return [
      {
        stop: () => {
          if (!this.active) return
          this.active = false
          this.log(['camClose', this.n])
        },
      },
    ]
  }
}

/**
 * A shared screen's stream (`getDisplayMedia`): the handle `display#<n>`, its video track saying
 * what was shared (`getSettings().displaySurface`) and its `ended` listeners, and an audio track
 * when its sound is shared. Stopping it logs `['displayClose', n]` once; its own Stop sharing
 * (`end`) ends every track, so stopping it after logs nothing.
 */
class FakeDisplayStream extends FakeStream {
  private readonly listeners: Array<() => void> = []
  private readonly tracks: Array<{ kind: string; stop(): void; getSettings?(): { displaySurface: string }; addEventListener?(type: string, fn: () => void): void }>
  constructor(n: number, width: number, height: number, surface: string, audio: boolean, log: (c: NetCall) => void) {
    super(n, width, height, log)
    ;(this as unknown as { [k: symbol]: string })[HANDLE] = `display#${n}`
    const stop = () => {
      if (!this.active) return
      this.active = false
      log(['displayClose', n])
    }
    this.tracks = [
      {
        kind: 'video',
        stop,
        getSettings: () => ({ displaySurface: surface }),
        addEventListener: (type: string, fn: () => void) => {
          if (type === 'ended') this.listeners.push(fn)
        },
      },
      ...(audio ? [{ kind: 'audio', stop }] : []),
    ]
  }
  override getTracks(): Array<{ stop(): void }> {
    return this.tracks
  }
  getVideoTracks(): unknown[] {
    return this.tracks.filter((t) => t.kind === 'video')
  }
  getAudioTracks(): unknown[] {
    return this.tracks.filter((t) => t.kind === 'audio')
  }
  /** Its own Stop sharing: the tracks end (`ended` on the video track's listeners). */
  end(): void {
    if (!this.active) return
    this.active = false
    for (const fn of this.listeners) fn()
  }
}

/**
 * A canvas's stream (`canvas.captureStream(fps)`: CLASP Video Receive's, for a `<video>` of what it
 * decodes): the handle `canvas-stream#<n>`, numbered with the cameras', its size the canvas's when
 * captured. Stopping its track logs `['canvasCaptureStop', n]` once.
 */
class FakeCanvasStream extends FakeStream {
  private readonly stopLog: (c: NetCall) => void
  constructor(n: number, width: number, height: number, log: (c: NetCall) => void) {
    super(n, width, height, log)
    ;(this as unknown as { [k: symbol]: string })[HANDLE] = `canvas-stream#${n}`
    this.stopLog = log
  }
  override getTracks(): Array<{ stop(): void }> {
    return [
      {
        stop: () => {
          if (!this.active) return
          this.active = false
          this.stopLog(['canvasCaptureStop', this.n])
        },
      },
    ]
  }
}

/** The stream a `<video>` plays, if it's one of the fake's. */
const videoStream = new WeakMap<HTMLVideoElement, FakeStream>()

/** A file a `<video>` plays, as the fake plays it. */
interface FileVideo {
  n: number
  url: string
  paused: boolean
  time: number
  /** NaN until it loads. */
  duration: number
  ready: number
  w: number
  h: number
  open: boolean
}
const videoFile = new WeakMap<HTMLVideoElement, FileVideo>()

/** A media element's properties as written (happy-dom's don't hold them), with the defaults. */
interface MediaProps {
  loop: boolean
  playbackRate: number
  volume: number
  muted: boolean
}
const mediaProps = new WeakMap<HTMLVideoElement, MediaProps>()
const propsOf = (v: HTMLVideoElement): MediaProps => {
  let p = mediaProps.get(v)
  if (!p) mediaProps.set(v, (p = { loop: false, playbackRate: 1, volume: 1, muted: false }))
  return p
}

/** The cameras of the case: a file's `<video>` is numbered with their streams and logged there. */
let active: FakeCameras | null = null
const activate = (cameras: FakeCameras): void => {
  active = cameras
}

/** Whether `v` is a `<video>` playing a fake camera's stream or a file of the story's. */
export function isFakeVideo(v: unknown): v is HTMLVideoElement {
  return typeof v === 'object' && v !== null && (videoStream.has(v as HTMLVideoElement) || !!videoFile.get(v as HTMLVideoElement)?.open)
}

/** A `<video>`'s size as the camera or the file gives it (0 × 0 with neither, or a file loading). */
export function fakeVideoSize(v: HTMLVideoElement): [number, number] {
  const s = videoStream.get(v)
  if (s) return [s.width, s.height]
  const f = videoFile.get(v)
  return f?.open ? [f.w, f.h] : [0, 0]
}

const ideal = (v: unknown): unknown => (typeof v === 'object' && v !== null && 'ideal' in v ? (v as { ideal: unknown }).ideal : v)

function askOf(constraints: MediaStreamConstraints | undefined): Ask {
  const video = (typeof constraints?.video === 'object' ? constraints.video : {}) as Record<string, unknown>
  const d = video.deviceId as { ideal?: unknown; exact?: unknown } | undefined
  const exact = typeof d === 'object' && d !== null && 'exact' in d
  const device = d === undefined ? null : exact ? d.exact : ideal(d)
  return { w: ideal(video.width) ?? null, h: ideal(video.height) ?? null, device: device ?? null, exact }
}

export class FakeCameras {
  /** The machine's camera: its size, or none. */
  private size: [number, number] | null = null
  /** What sharing the screen gives (size, surface, sound), or a refusal; how the next ask fails. */
  private display: [number, number, string, boolean] | null = null
  private displayFail: [string, string] | null = null
  private displays: FakeDisplayStream[] = []
  private streams: FakeStream[] = []
  private fail: [string, string] | null = null
  private n = 0

  constructor(
    private readonly log: (c: NetCall) => void,
    /** What a story's `<video>` is, as made (`videoMade`): its handle alone doesn't say its size. */
    private readonly made: (e: NetEvent) => void = () => {},
  ) {
    activate(this)
  }

  /** A story's own `<video>`s (`{ $video: [w, h] }`), one per size. */
  private videos = new Map<string, HTMLVideoElement>()
  /** What each URL plays as (`videoFile`): its length and size, or null for one that fails. */
  private files = new Map<string, [number, number, number] | null>()
  /** The files opened, in order; and those opened since the last frame, loading. */
  private opened: FileVideo[] = []
  private loading: FileVideo[] = []

  /** A `<video>` given `url` as its `src`: opened, to load before the next frame. */
  openFile(el: HTMLVideoElement, url: string): void {
    const v: FileVideo = { n: ++this.n, url, paused: true, time: 0, duration: NaN, ready: 0, w: 0, h: 0, open: true }
    videoFile.set(el, v)
    ;(el as unknown as { [k: symbol]: string })[HANDLE] = `video#${v.n}`
    this.log(['videoOpen', v.n, url, { ...propsOf(el) }])
    this.opened.push(v)
    this.loading.push(v)
    this.elements.set(v, el)
  }

  /**
   * A canvas's stream (fakeRecorder's `captureStream`) given to a `<video>`: numbered with the
   * cameras' and logged then (`canvasCapture`), at the canvas's size then; its tracks' stop logged.
   */
  captureCanvas(stream: MediaStream, canvas: HTMLCanvasElement, fps: unknown): FakeStream {
    const n = ++this.n
    this.log(['canvasCapture', n, fps, canvas.width, canvas.height])
    const s = new FakeCanvasStream(n, canvas.width, canvas.height, this.log)
    // happy-dom's MediaStream has no getTracks(), which a browser's has (a node stops a capture's
    // tracks through it): its video track, whose stop is logged.
    const tracks = stream.getVideoTracks()
    for (const t of tracks) {
      const stop = t.stop.bind(t)
      t.stop = () => {
        stop()
        s.getTracks()[0].stop()
      }
    }
    if (typeof (stream as { getTracks?: unknown }).getTracks !== 'function') Object.assign(stream, { getTracks: () => [...tracks] })
    return s
  }

  /** A file's `<video>` called or written (`videoCall`, `videoSet`). */
  noteFile(call: NetCall): void {
    this.log(call)
  }

  /** Its `src` emptied (or set again): closed. */
  closeFile(el: HTMLVideoElement): void {
    const v = videoFile.get(el)
    if (!v?.open) return
    v.open = false
    delete (el as unknown as { [k: symbol]: string })[HANDLE]
    this.log(['videoClose', v.n])
  }

  /** Before a frame: the files opened in the last one loaded (a frame ready) or failed. */
  landFiles(): void {
    for (const v of this.loading.splice(0)) {
      if (!v.open) continue
      const f = this.files.get(v.url)
      if (f) {
        ;[v.duration, v.w, v.h] = f
        v.ready = 4
        this.made({ videoLoaded: [v.n, ...f] })
      } else this.made({ videoFailed: v.n })
    }
  }

  /** `seconds` of playing: each loaded file playing moves on at its rate, looping or ending paused. */
  private played(seconds: number, propsFor: (v: FileVideo) => MediaProps): void {
    for (const v of this.opened) {
      if (!v.open || v.ready < 1 || v.paused) continue
      const p = propsFor(v)
      let t = v.time + seconds * p.playbackRate
      if (t >= v.duration) {
        if (p.loop && v.duration > 0) t %= v.duration
        else {
          t = v.duration
          v.paused = true
        }
      }
      v.time = t
      this.made({ videoTick: [v.n, v.time, v.paused] })
    }
  }

  /** The element each file plays in, for its properties. */
  private elements = new Map<FileVideo, HTMLVideoElement>()

  reset(): void {
    activate(this)
    this.files.clear()
    this.opened = []
    this.loading = []
    this.elements.clear()
    this.size = null
    this.fail = null
    this.display = null
    this.displayFail = null
    this.displays = []
    this.streams = []
    this.n = 0
    this.videos.clear()
    cameraClock = 0
    cameraFps = CAMERA_FPS
  }

  /** A `<video>` playing a w × h camera, as an upstream Webcam's output: made unlogged, once a story. */
  video(w: number, h: number): HTMLVideoElement {
    let v = this.videos.get(`${w}x${h}`)
    if (!v) {
      v = document.createElement('video')
      const n = ++this.n
      v.srcObject = new FakeStream(n, w, h, this.log) as unknown as MediaStream
      this.videos.set(`${w}x${h}`, v)
      this.made({ videoMade: [n, w, h] })
    }
    return v
  }

  /** A story's `<video>`'s number (`video#<n>`). */
  numberOf(v: HTMLVideoElement): number {
    return videoStream.get(v)!.n
  }

  /** A camera script event (not logged: each ask's outcome is). False for any other event. */
  script(e: NetEvent): boolean {
    if ('camera' in e) this.size = e.camera
    else if ('cameraFail' in e) this.fail = e.cameraFail
    else if ('camFps' in e) cameraFps = e.camFps
    else if ('cameraTurned' in e) {
      for (const s of this.streams.filter((s) => s.active)) {
        ;[s.width, s.height] = e.cameraTurned
        this.made({ videoMade: [s.n, s.width, s.height] })
      }
    }
    else if ('display' in e) this.display = e.display
    else if ('displayFail' in e) this.displayFail = e.displayFail
    else if ('videoFile' in e) this.files.set(e.videoFile[0], e.videoFile[1])
    else if ('videoPlayed' in e) this.played(e.videoPlayed, (v) => propsOf(this.elements.get(v)!))
    else if ('displayEnded' in e) {
      // Logged as each live share ends, before what its `ended` listeners do.
      for (const d of this.displays.splice(0).filter((d) => d.active)) {
        this.made({ displayEnd: d.n })
        d.end()
      }
    }
    else return false
    return true
  }

  /** `navigator.mediaDevices` while the fake is installed. */
  readonly mediaDevices = {
    getUserMedia: async (constraints?: MediaStreamConstraints): Promise<MediaStream> => {
      const ask = askOf(constraints)
      const refusal = this.fail ?? (this.size ? null : ['NotFoundError', 'Requested device not found'])
      if (refusal) {
        this.log(['camOpen', ask, { error: refusal }])
        throw new DOMException(refusal[1], refusal[0])
      }
      const [w, h] = this.size!
      const n = ++this.n
      this.log(['camOpen', ask, { ok: [n, w, h] }])
      const stream = new FakeStream(n, w, h, this.log)
      this.streams.push(stream)
      return stream as unknown as MediaStream
    },
    /**
     * Sharing the screen: what the story picked (`{ display }`), numbered with the cameras, or a
     * refusal (`NotAllowedError`, as when the person cancels the picker), or the failure the story
     * set for this ask (`{ displayFail }`). Each ask is logged with how it went (`displayOpen`).
     */
    getDisplayMedia: async (): Promise<MediaStream> => {
      const refusal = this.displayFail ?? (this.display ? null : ['NotAllowedError', 'Permission denied'])
      this.displayFail = null
      if (refusal) {
        this.log(['displayOpen', { error: refusal }])
        throw new DOMException(refusal[1], refusal[0])
      }
      const [w, h, surface, audio] = this.display!
      const n = ++this.n
      this.log(['displayOpen', { ok: [n, w, h, surface, audio] }])
      const stream = new FakeDisplayStream(n, w, h, surface, audio, this.log)
      this.displays.push(stream)
      return stream as unknown as MediaStream
    },
  }
}

/**
 * Give happy-dom's `<video>` what a stream playing in one has: `srcObject` (a fake stream makes the
 * element the handle `video#<n>`), a `play()` that resolves, the camera's size (and width and
 * height attributes of 0) and `readyState`.
 * Returns the undo.
 */
export function installFakeVideo(): () => void {
  const proto = HTMLVideoElement.prototype
  const keys = ['srcObject', 'play', 'videoWidth', 'videoHeight', 'width', 'height', 'readyState', 'currentTime', 'src', 'pause', 'paused', 'duration', 'load', 'loop', 'playbackRate', 'volume', 'muted'] as const
  const saved = keys.map((k) => [k, Object.getOwnPropertyDescriptor(proto, k) ?? Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, k)] as const)
  const sources = new WeakMap<HTMLVideoElement, unknown>()
  Object.defineProperty(proto, 'srcObject', {
    configurable: true,
    get(this: HTMLVideoElement) {
      return sources.get(this) ?? null
    },
    set(this: HTMLVideoElement, v: unknown) {
      sources.set(this, v)
      let s = typeof v === 'object' && v !== null ? streams.get(v) : undefined
      const captured = s ? null : capturedCanvas(v)
      if (captured && active) {
        s = active.captureCanvas(v as MediaStream, captured.canvas, captured.fps)
        streams.set(v as object, s)
      }
      if (s) {
        videoStream.set(this, s)
        ;(this as unknown as { [k: symbol]: string })[HANDLE] = `video#${s.n}`
      } else {
        videoStream.delete(this)
        delete (this as unknown as { [k: symbol]: string })[HANDLE]
      }
    },
  })
  // A file's `<video>` plays at once (its `play()` before it loads too, as a browser's).
  Object.defineProperty(proto, 'play', {
    configurable: true,
    writable: true,
    value(this: HTMLVideoElement) {
      const f = videoFile.get(this)
      if (f?.open) {
        f.paused = false
        active?.noteFile(['videoCall', f.n, 'play'])
      }
      return Promise.resolve()
    },
  })
  Object.defineProperty(proto, 'videoWidth', { configurable: true, get(this: HTMLVideoElement) { return fakeVideoSize(this)[0] } })
  Object.defineProperty(proto, 'videoHeight', { configurable: true, get(this: HTMLVideoElement) { return fakeVideoSize(this)[1] } })
  // A camera's `<video>` has no width or height attribute, which the properties reflect: 0 (a
  // node takes its picture's size from videoWidth × videoHeight). Any other keeps happy-dom's own.
  for (const side of ['width', 'height'] as const) {
    const own = saved.find(([k]) => k === side)?.[1]
    Object.defineProperty(proto, side, {
      configurable: true,
      get(this: HTMLVideoElement) {
        return videoStream.has(this) ? 0 : (own?.get?.call(this) as number | undefined)
      },
      set(this: HTMLVideoElement, v: number) {
        own?.set?.call(this, v)
      },
    })
  }
  Object.defineProperty(proto, 'readyState', {
    configurable: true,
    get(this: HTMLVideoElement) {
      const f = videoFile.get(this)
      return videoStream.has(this) ? 4 : f?.open ? f.ready : 0
    },
  })
  // A camera's newest frame; any other video (a file playing) keeps happy-dom's own.
  const time = saved.find(([k]) => k === 'currentTime')?.[1]
  Object.defineProperty(proto, 'currentTime', {
    configurable: true,
    get(this: HTMLVideoElement) {
      const f = videoFile.get(this)
      if (f?.open) return f.time
      return videoStream.has(this) ? cameraTime() : (time?.get?.call(this) as number | undefined) ?? 0
    },
    set(this: HTMLVideoElement, v: number) {
      const f = videoFile.get(this)
      if (f?.open) {
        f.time = Number(v)
        active?.noteFile(['videoSet', f.n, 'currentTime', f.time])
      } else if (!videoStream.has(this)) time?.set?.call(this, v)
    },
  })
  // A file: set opens it (while a fake's cameras are about), emptied closes it.
  const urls = new WeakMap<HTMLVideoElement, string>()
  Object.defineProperty(proto, 'src', {
    configurable: true,
    get(this: HTMLVideoElement) {
      return urls.get(this) ?? ''
    },
    set(this: HTMLVideoElement, url: string) {
      urls.set(this, String(url))
      active?.closeFile(this)
      if (url && active) active.openFile(this, String(url))
    },
  })
  Object.defineProperty(proto, 'load', { configurable: true, writable: true, value() {} })
  Object.defineProperty(proto, 'pause', {
    configurable: true,
    writable: true,
    value(this: HTMLVideoElement) {
      const f = videoFile.get(this)
      if (f?.open) {
        f.paused = true
        active?.noteFile(['videoCall', f.n, 'pause'])
      }
    },
  })
  Object.defineProperty(proto, 'paused', {
    configurable: true,
    get(this: HTMLVideoElement) {
      const f = videoFile.get(this)
      return f?.open ? f.paused : true
    },
  })
  Object.defineProperty(proto, 'duration', {
    configurable: true,
    get(this: HTMLVideoElement) {
      const f = videoFile.get(this)
      return f?.open ? f.duration : NaN
    },
  })
  for (const key of ['loop', 'playbackRate', 'volume', 'muted'] as const) {
    Object.defineProperty(proto, key, {
      configurable: true,
      get(this: HTMLVideoElement) {
        return propsOf(this)[key]
      },
      // As the element holds it: a boolean attribute or a double.
      set(this: HTMLVideoElement, v: unknown) {
        const held = key === 'loop' || key === 'muted' ? Boolean(v) : Number(v)
        ;(propsOf(this) as unknown as Record<string, unknown>)[key] = held
        const f = videoFile.get(this)
        if (f?.open) active?.noteFile(['videoSet', f.n, key, held])
      },
    })
  }
  return () => {
    for (const [k, d] of saved) {
      if (d) Object.defineProperty(proto, k, d)
      else delete (proto as unknown as Record<string, unknown>)[k]
    }
  }
}

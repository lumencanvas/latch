/**
 * Everything the Rust nodes see through a `<video>`: cameras and video files. The elements are the
 * page's own, held here while a node has them open.
 */
import { Tickets } from './tickets'

/** The camera's `<video>`, or how asking failed (`[name, message]`, a `DOMException`'s). */
type Opened = { video: HTMLVideoElement } | { error: [string, string] }

interface VideoProps {
  loop: boolean
  playbackRate: number
  volume: number
  muted: boolean
}

function letGo(video: HTMLVideoElement): void {
  const stream = video.srcObject as MediaStream | null
  for (const track of stream?.getTracks() ?? []) track.stop()
  video.srcObject = null
}

export class VideoHost {
  private readonly cameras = new Tickets<Opened>((o) => 'video' in o && this.close(o.video))
  /** Open here: an element only a node's number names could be collected while it plays. */
  private readonly live = new Set<HTMLVideoElement>()

  cameraOpen(width: unknown, height: unknown, device: string | null, exact: boolean): number {
    const video: MediaTrackConstraints = { width: { ideal: width as number }, height: { ideal: height as number } }
    if (device !== null) video.deviceId = exact ? { exact: device } : { ideal: device }
    return this.cameras.start(this.play(video))
  }

  private async play(constraints: MediaTrackConstraints): Promise<Opened> {
    const video = document.createElement('video')
    try {
      video.srcObject = await navigator.mediaDevices.getUserMedia({ video: constraints })
      video.muted = true
      video.playsInline = true
      await video.play()
      this.live.add(video)
      return { video }
    } catch (e) {
      letGo(video)
      console.error('[Camera] Could not start:', e)
      return { error: e instanceof Error ? [e.name, e.message] : ['Error', String(e)] }
    }
  }

  cameraTake(ticket: number): Opened | undefined {
    return this.cameras.take(ticket)
  }

  cameraDrop(ticket: number): void {
    this.cameras.drop(ticket)
  }

  /** A camera's stream stopped. */
  close(video: HTMLVideoElement): void {
    this.live.delete(video)
    letGo(video)
  }

  /** What's drawn on a canvas, played (for what takes only a `<video>`). Null where the browser can't. */
  canvasPlayed(canvas: HTMLCanvasElement, fps: number): HTMLVideoElement | null {
    let stream: MediaStream
    try {
      stream = canvas.captureStream(fps)
    } catch {
      return null
    }
    const video = document.createElement('video')
    video.srcObject = stream
    video.muted = true
    video.playsInline = true
    video.autoplay = true
    video.play().catch(() => {})
    this.live.add(video)
    return video
  }

  // Video files.

  fileOpen(url: string, props: VideoProps): HTMLVideoElement {
    const video = document.createElement('video')
    video.crossOrigin = 'anonymous'
    Object.assign(video, props)
    video.playsInline = true
    video.src = url
    this.live.add(video)
    return video
  }

  fileClose(video: HTMLVideoElement): void {
    this.live.delete(video)
    video.src = ''
  }

  filePlay(video: HTMLVideoElement): void {
    // Autoplay may be blocked by the browser.
    video.play().catch(() => {})
  }

  filePause(video: HTMLVideoElement): void {
    video.pause()
  }

  /** A property as the element holds it, or `currentTime` (a seek). */
  fileSet(video: HTMLVideoElement, what: keyof VideoProps | 'currentTime', value: unknown): void {
    Object.assign(video, { [what]: value })
  }
}

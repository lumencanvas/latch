/** The screen a Rust Screen Capture node shares: the app's, which its buttons start and end. */
import { screenShareState } from '@/services/capture/screenShare'

export class ScreenHost {
  held(node: string): { video: HTMLVideoElement; surface: string; audio: boolean } | null {
    const share = screenShareState.get(node)
    if (!share) return null
    const { video, stream } = share
    const settings = stream.getVideoTracks()[0]?.getSettings?.() as { displaySurface?: string } | undefined
    return { video, surface: settings?.displaySurface ?? '', audio: stream.getAudioTracks().length > 0 }
  }
}
